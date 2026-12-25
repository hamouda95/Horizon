-- Mémoire des corrections : une règle peut valoir seulement autour d'un montant (un même payeur verse un salaire et
-- rembourse de petits frais) et retenir le mois auquel compter un salaire versé en fin de mois.
alter table public.household_merchant_rules
 add column amount_cents bigint check(amount_cents between 1 and 100000000000),
 add column income_allocation text check(income_allocation in('calendar','next_month')),
 add constraint household_merchant_rules_allocation_kind check(income_allocation is null or kind='income');
comment on column public.household_merchant_rules.amount_cents is 'Montant de référence : la règle vaut à 25 % près. Vide : tous les montants.';
comment on column public.household_merchant_rules.income_allocation is 'Mois du budget des revenus reçus à partir du 16. Vide : non précisé.';

-- Une règle générale et plusieurs règles par montant peuvent coexister pour un même payeur.
alter table public.household_merchant_rules drop constraint household_merchant_rules_household_id_merchant_key_kind_key;
alter table public.household_merchant_rules add constraint household_merchant_rules_scope_key
 unique nulls not distinct (household_id,merchant_key,kind,amount_cents);

-- Seul changement par rapport à la version précédente : l'import accepte income_allocation (absent = mois du versement).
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
 select household,p_bank_account_id,t.external_id,t.fingerprint,t.transaction_date,t.value_date,btrim(t.label),t.amount_cents,upper(t.currency),coalesce(t.source_metadata,'{}'::jsonb)
 from jsonb_to_recordset(p_transactions) t(external_id text,fingerprint text,transaction_date date,value_date date,label text,amount_cents bigint,currency text,source_metadata jsonb)
 on conflict do nothing;
 -- Second statement sees both old rows and newly inserted rows. Preserve any existing correction.
 insert into public.entries(household_id,bank_transaction_id,category_id,kind,label,amount_cents,entry_date,frequency,income_allocation,expense_type,subcategory_id,person_id,flow_type)
 select distinct on(bt.id) household,bt.id,t.category_id,case when bt.amount_cents>0 then 'income' else 'expense' end,bt.label,abs(bt.amount_cents),bt.transaction_date,'monthly',
  case when bt.amount_cents>0 and t.flow_type='standard' and t.income_allocation='next_month' then 'next_month' else 'calendar' end,
  null,t.subcategory_id,t.person_id,coalesce(nullif(t.flow_type,''),case when bt.amount_cents>0 then 'review' else 'standard' end)
 from jsonb_to_recordset(p_transactions) t(external_id text,fingerprint text,transaction_date date,label text,amount_cents bigint,currency text,category_id uuid,subcategory_id uuid,person_id uuid,flow_type text,income_allocation text,source_metadata jsonb)
 join lateral (
  select b.* from public.bank_transactions b where b.bank_account_id=p_bank_account_id and (
   (b.canonical_key=public.bank_operation_identity(t.transaction_date,t.amount_cents,t.currency,t.label)
    and b.occurrence_index=coalesce((t.source_metadata->>'occurrence_index')::integer,substring(t.fingerprint from '\|occurrence:([0-9]+)$')::integer,1))
   or (t.external_id is not null and (b.external_id=t.external_id or coalesce(b.source_metadata->'deduplicated_references','[]'::jsonb)?t.external_id))
  ) order by exists(select 1 from public.entries e where e.bank_transaction_id=b.id) desc,b.created_at,b.id limit 1
 ) bt on true
 where not exists(select 1 from public.entries e where e.bank_transaction_id=bt.id)
 on conflict(bank_transaction_id) where bank_transaction_id is not null do nothing;
 get diagnostics imported=row_count;
 return jsonb_build_object('imported',imported,'duplicates',greatest(requested-imported,0));
end;
$$;
