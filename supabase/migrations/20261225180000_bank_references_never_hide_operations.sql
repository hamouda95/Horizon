-- Une référence de banque peut se répéter d'une opération à l'autre (« NCB », numéros qui recommencent à 1). Elle ne
-- prouve plus un doublon que si le montant est le même et la date voisine ; sinon l'opération est gardée.
-- Un libellé trop long est coupé au lieu de faire refuser tout le lot, et un long relevé s'importe vite.
create or replace function public.prevent_repeated_user_bank_import()
returns trigger language plpgsql security invoker set search_path='' as $$
declare owner_id uuid; identity text;
begin
 select a.owner_user_id into owner_id from public.bank_accounts a where a.id=new.bank_account_id and a.household_id=new.household_id;
 if owner_id is null then raise exception 'Bank account not accessible' using errcode='42501';end if;
 if owner_id is distinct from auth.uid() and current_user not in('postgres','service_role') and not exists(select 1 from public.households h where h.id=new.household_id and h.owner_id=auth.uid()) then raise exception 'Account owner permission required' using errcode='42501';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(owner_id::text,0));
 identity:=public.bank_operation_identity(new.transaction_date,new.amount_cents,new.currency,new.label);
 new.occurrence_index:=coalesce((new.source_metadata->>'occurrence_index')::integer,substring(new.fingerprint from '\|occurrence:([0-9]+)$')::integer,1);
 if exists(select 1 from public.bank_transactions t join public.bank_accounts a on a.id=t.bank_account_id
  where a.owner_user_id=owner_id and (
   (t.canonical_key=identity and t.occurrence_index=new.occurrence_index)
   or (new.external_id is not null and t.bank_account_id=new.bank_account_id and t.amount_cents=new.amount_cents and abs(t.transaction_date-new.transaction_date)<=10 and (t.external_id=new.external_id or coalesce(t.source_metadata->'deduplicated_references','[]'::jsonb)?new.external_id))
  ) and (t.bank_account_id=new.bank_account_id or coalesce(new.source_metadata->'duplicate_override','false'::jsonb)<>'true'::jsonb)
 ) then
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
declare household uuid; requested integer; imported integer;
begin
 if jsonb_typeof(p_transactions) is distinct from 'array' then raise exception 'Transactions must be an array' using errcode='22023';end if;
 requested:=jsonb_array_length(p_transactions);
 if requested>500 then raise exception 'Maximum 500 transactions per batch' using errcode='22023';end if;
 select a.household_id into household from public.bank_accounts a where a.id=p_bank_account_id;
 if household is null then raise exception 'Bank account not found' using errcode='42501';end if;
 insert into public.bank_transactions(household_id,bank_account_id,external_id,fingerprint,transaction_date,value_date,label,amount_cents,currency,source_metadata)
 select household,p_bank_account_id,t.external_id,t.fingerprint,t.transaction_date,t.value_date,btrim(left(btrim(t.label),240)),t.amount_cents,upper(t.currency),coalesce(t.source_metadata,'{}'::jsonb)
 from jsonb_to_recordset(p_transactions) t(external_id text,fingerprint text,transaction_date date,value_date date,label text,amount_cents bigint,currency text,source_metadata jsonb)
 on conflict do nothing;
 -- Second statement sees both old rows and newly inserted rows. Preserve any existing correction.
 insert into public.entries(household_id,bank_transaction_id,category_id,kind,label,amount_cents,entry_date,frequency,income_allocation,expense_type,subcategory_id,person_id,flow_type)
 select distinct on(bt.id) household,bt.id,t.category_id,case when bt.amount_cents>0 then 'income' else 'expense' end,coalesce(nullif(btrim(left(t.entry_label,100)),''),btrim(left(bt.label,100))),abs(bt.amount_cents),bt.transaction_date,'monthly',
  case when bt.amount_cents>0 and t.flow_type='standard' and t.income_allocation='next_month' then 'next_month' else 'calendar' end,
  null,t.subcategory_id,t.person_id,coalesce(nullif(t.flow_type,''),case when bt.amount_cents>0 then 'review' else 'standard' end)
 -- L'identité est calculée une seule fois par ligne (offset 0) : recalculée à chaque comparaison, elle empêchait l'usage
 -- de l'index et faisait échouer l'import d'un long relevé.
 from (
  select x.*,public.bank_operation_identity(x.transaction_date,x.amount_cents,x.currency,btrim(left(btrim(x.label),240))) as identity,
   coalesce((x.source_metadata->>'occurrence_index')::integer,substring(x.fingerprint from '\|occurrence:([0-9]+)$')::integer,1) as occurrence
  from jsonb_to_recordset(p_transactions) x(external_id text,fingerprint text,transaction_date date,label text,entry_label text,amount_cents bigint,currency text,category_id uuid,subcategory_id uuid,person_id uuid,flow_type text,income_allocation text,source_metadata jsonb)
  offset 0
 ) t
 join lateral (
  select c.id,c.amount_cents,c.transaction_date,c.label from (
   select b.id,b.amount_cents,b.transaction_date,b.label,b.created_at from public.bank_transactions b
    where b.bank_account_id=p_bank_account_id and b.canonical_key=t.identity and b.occurrence_index=t.occurrence
   union all
   select b.id,b.amount_cents,b.transaction_date,b.label,b.created_at from public.bank_transactions b
    where t.external_id is not null and b.bank_account_id=p_bank_account_id and b.amount_cents=t.amount_cents
     and b.transaction_date between t.transaction_date-10 and t.transaction_date+10
     and (b.external_id=t.external_id or coalesce(b.source_metadata->'deduplicated_references','[]'::jsonb)?t.external_id)
  ) c order by exists(select 1 from public.entries e where e.bank_transaction_id=c.id) desc,c.created_at,c.id limit 1
 ) bt on true
 where not exists(select 1 from public.entries e where e.bank_transaction_id=bt.id)
 on conflict(bank_transaction_id) where bank_transaction_id is not null do nothing;
 get diagnostics imported=row_count;
 return jsonb_build_object('imported',imported,'duplicates',greatest(requested-imported,0));
end;
$$;
