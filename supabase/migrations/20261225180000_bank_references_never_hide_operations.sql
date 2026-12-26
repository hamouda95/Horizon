-- Une référence de banque peut se répéter d'une opération à l'autre (« NCB », numéros qui recommencent à 1). Elle ne
-- prouve plus un doublon que si le montant est le même et la date voisine ; sinon l'opération est gardée.
-- Un libellé trop long est coupé au lieu de faire refuser tout le lot. Chaque recherche passe par un index, une ligne à
-- la fois : réunies en une seule requête, elles pouvaient dépasser la limite du serveur (8 secondes) sur un long relevé.
create index bank_transactions_known_references_idx on public.bank_transactions(bank_account_id,amount_cents) where source_metadata?'deduplicated_references';

create or replace function public.prevent_repeated_user_bank_import()
returns trigger language plpgsql security invoker set search_path='' as $$
declare owner_id uuid; identity text; accounts uuid[]; repeated boolean;
begin
 select a.owner_user_id into owner_id from public.bank_accounts a where a.id=new.bank_account_id and a.household_id=new.household_id;
 if owner_id is null then raise exception 'Bank account not accessible' using errcode='42501';end if;
 if owner_id is distinct from auth.uid() and current_user not in('postgres','service_role') and not exists(select 1 from public.households h where h.id=new.household_id and h.owner_id=auth.uid()) then raise exception 'Account owner permission required' using errcode='42501';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(owner_id::text,0));
 identity:=public.bank_operation_identity(new.transaction_date,new.amount_cents,new.currency,new.label);
 new.occurrence_index:=coalesce((new.source_metadata->>'occurrence_index')::integer,substring(new.fingerprint from '\|occurrence:([0-9]+)$')::integer,1);
 if coalesce(new.source_metadata->'duplicate_override','false'::jsonb)='true'::jsonb then accounts:=array[new.bank_account_id];
 else select array_agg(a.id) into accounts from public.bank_accounts a where a.owner_user_id=owner_id;end if;
 repeated:=exists(select 1 from public.bank_transactions t where t.bank_account_id=any(accounts) and t.canonical_key=identity and t.occurrence_index=new.occurrence_index);
 if not repeated and new.external_id is not null then
  repeated:=exists(select 1 from public.bank_transactions t where t.bank_account_id=new.bank_account_id and t.external_id=new.external_id and t.amount_cents=new.amount_cents and abs(t.transaction_date-new.transaction_date)<=10)
   or exists(select 1 from public.bank_transactions t where t.bank_account_id=new.bank_account_id and t.amount_cents=new.amount_cents and t.source_metadata?'deduplicated_references' and t.source_metadata->'deduplicated_references'?new.external_id and abs(t.transaction_date-new.transaction_date)<=10);
 end if;
 if repeated then
 -- Enrich only the exact operation on this account. Cross-account matches
 -- remain deduplicated but must never receive this account's balance metadata.
 update public.bank_transactions t set
   value_date=coalesce(t.value_date,new.value_date),
   source_metadata=jsonb_strip_nulls(new.source_metadata)||jsonb_strip_nulls(t.source_metadata)
 where t.bank_account_id=new.bank_account_id and t.canonical_key=identity
   and t.occurrence_index=new.occurrence_index
   and (t.value_date is null and new.value_date is not null
     or t.source_metadata is distinct from (jsonb_strip_nulls(new.source_metadata)||jsonb_strip_nulls(t.source_metadata)));
 return null;
 end if;
 -- The reference already belongs to another operation: keep this one, without a reference that would be refused.
 if new.external_id is not null and exists(select 1 from public.bank_transactions t where t.bank_account_id=new.bank_account_id and t.external_id=new.external_id) then new.external_id:=null;end if;
 return new;
end;
$$;

create or replace function public.import_bank_transactions(p_bank_account_id uuid,p_transactions jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare household uuid; requested integer; imported integer; item record; found_id uuid; found_ids uuid[]:='{}';
begin
 if jsonb_typeof(p_transactions) is distinct from 'array' then raise exception 'Transactions must be an array' using errcode='22023';end if;
 requested:=jsonb_array_length(p_transactions);
 if requested>500 then raise exception 'Maximum 500 transactions per batch' using errcode='22023';end if;
 -- Une référence sans chiffre (« NCB »), ou répétée dans le lot, n'identifie rien.
 select coalesce(jsonb_agg(case when r.item->>'external_id' is null or (r.item->>'external_id'~'[0-9]' and r.uses=1) then r.item else r.item-'external_id' end order by r.n),'[]'::jsonb) into p_transactions
 from(select x.item,x.n,count(*) over(partition by x.item->>'external_id') uses from jsonb_array_elements(p_transactions) with ordinality x(item,n)) r;
 select a.household_id into household from public.bank_accounts a where a.id=p_bank_account_id;
 if household is null then raise exception 'Bank account not found' using errcode='42501';end if;
 insert into public.bank_transactions(household_id,bank_account_id,external_id,fingerprint,transaction_date,value_date,label,amount_cents,currency,source_metadata)
 select household,p_bank_account_id,t.external_id,t.fingerprint,t.transaction_date,t.value_date,btrim(left(btrim(t.label),240)),t.amount_cents,upper(t.currency),coalesce(t.source_metadata,'{}'::jsonb)
 from jsonb_to_recordset(p_transactions) t(external_id text,fingerprint text,transaction_date date,value_date date,label text,amount_cents bigint,currency text,source_metadata jsonb)
 on conflict do nothing;
 -- L'opération bancaire de chaque ligne, déjà connue ou arrivée à l'instant.
 for item in
  select x.external_id,x.transaction_date,x.amount_cents,
   public.bank_operation_identity(x.transaction_date,x.amount_cents,x.currency,btrim(left(btrim(x.label),240))) identity,
   coalesce((x.source_metadata->>'occurrence_index')::integer,substring(x.fingerprint from '\|occurrence:([0-9]+)$')::integer,1) occurrence
  from jsonb_array_elements(p_transactions) with ordinality line(value,n)
  cross join lateral jsonb_to_record(line.value) x(external_id text,fingerprint text,transaction_date date,label text,amount_cents bigint,currency text,source_metadata jsonb)
  order by line.n
 loop
  select b.id into found_id from public.bank_transactions b where b.bank_account_id=p_bank_account_id and b.canonical_key=item.identity and b.occurrence_index=item.occurrence
   order by exists(select 1 from public.entries e where e.bank_transaction_id=b.id) desc,b.created_at,b.id limit 1;
  if found_id is null and item.external_id is not null then
   select b.id into found_id from public.bank_transactions b where b.bank_account_id=p_bank_account_id and b.external_id=item.external_id and b.amount_cents=item.amount_cents and abs(b.transaction_date-item.transaction_date)<=10;
   if found_id is null then
    select b.id into found_id from public.bank_transactions b where b.bank_account_id=p_bank_account_id and b.amount_cents=item.amount_cents and b.source_metadata?'deduplicated_references' and b.source_metadata->'deduplicated_references'?item.external_id and abs(b.transaction_date-item.transaction_date)<=10 order by b.created_at,b.id limit 1;
   end if;
  end if;
  found_ids:=found_ids||found_id;
 end loop;
 -- Une écriture par opération qui n'en a pas : une correction existante n'est jamais remplacée.
 insert into public.entries(household_id,bank_transaction_id,category_id,kind,label,amount_cents,entry_date,frequency,income_allocation,expense_type,subcategory_id,person_id,flow_type)
 select distinct on(bt.id) household,bt.id,t.category_id,case when bt.amount_cents>0 then 'income' else 'expense' end,coalesce(nullif(btrim(left(t.entry_label,100)),''),btrim(left(bt.label,100))),abs(bt.amount_cents),bt.transaction_date,'monthly',
  case when bt.amount_cents>0 and t.flow_type='standard' and t.income_allocation='next_month' then 'next_month' else 'calendar' end,
  null,t.subcategory_id,t.person_id,coalesce(nullif(t.flow_type,''),case when bt.amount_cents>0 then 'review' else 'standard' end)
 from unnest(found_ids) with ordinality f(id,n)
 join public.bank_transactions bt on bt.id=f.id
 cross join lateral jsonb_to_record(p_transactions->(f.n::integer-1)) t(entry_label text,category_id uuid,subcategory_id uuid,person_id uuid,flow_type text,income_allocation text)
 where not exists(select 1 from public.entries e where e.bank_transaction_id=bt.id)
 order by bt.id,f.n
 on conflict(bank_transaction_id) where bank_transaction_id is not null do nothing;
 get diagnostics imported=row_count;
 return jsonb_build_object('imported',imported,'duplicates',greatest(requested-imported,0));
end;
$$;
