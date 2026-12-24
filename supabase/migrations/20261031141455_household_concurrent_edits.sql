-- Restored from the production migration history: this file was applied but had never been committed.
alter table public.entries add column row_version bigint not null default 0;
alter table public.bank_accounts add column row_version bigint not null default 0;
create function public.advance_row_version() returns trigger language plpgsql security invoker set search_path='' as $$
begin new.row_version:=old.row_version+1;return new;end;
$$;
revoke all on function public.advance_row_version() from public,anon;
create trigger entries_advance_version before update on public.entries for each row execute function public.advance_row_version();
create trigger bank_accounts_advance_version before update on public.bank_accounts for each row execute function public.advance_row_version();
create or replace view public.financial_accounts with(security_invoker=true) as
 select a.id,a.household_id,a.owner_user_id,a.provider,a.external_account_id,a.provider_item_id,a.name,a.account_type,a.currency,a.balance_cents,a.balance_as_of,a.status,a.created_at,a.updated_at,a.source_name,a.owner_person_id,case when a.balance_cents is null then null else a.balance_cents+coalesce((select sum(case when e.kind='income' then e.amount_cents else -e.amount_cents end)
 from public.entries e left join public.bank_transactions t on t.id=e.bank_transaction_id
 where e.household_id=a.household_id and coalesce(t.bank_account_id,e.account_id)=a.id
 and e.entry_date>(a.balance_as_of at time zone 'Europe/Paris')::date and e.entry_date<=(current_timestamp at time zone 'Europe/Paris')::date),0) end::bigint as effective_balance_cents,a.valuation_details,a.row_version
 from public.bank_accounts a;
do $$begin if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='household_members') then alter publication supabase_realtime add table public.household_members;end if;end;$$;
create or replace function public.is_internal_bank_transfer(p_label text,p_metadata jsonb)
returns boolean language sql immutable security invoker set search_path='' as $$
 select regexp_replace(lower(normalize(coalesce(p_label,'')||' '||coalesce(p_metadata->>'category_hint','')||' '||coalesce(p_metadata->>'parent_category_hint',''),NFD)),U&'[\0300-\036f]','','g')
 ~ '(virement avec fortuneo|versement initial|mouvements? internes?|comptes? a comptes?|transferts? internes?|virement (depuis|vers) (boursobank|boursorama|livret|epargne|compte courant))';
$$;
