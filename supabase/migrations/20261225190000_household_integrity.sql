-- Intégrité du foyer : fusions en une seule transaction, comptes et règles accessibles aux bons membres, corrections de
-- nature respectées, départ d'un membre.

CREATE OR REPLACE FUNCTION public.merge_import_accounts(p_source_id uuid, p_target_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 s public.bank_accounts%rowtype; t public.bank_accounts%rowtype;
 pair record; source_entry uuid; target_entry uuid; moved integer; duplicates integer:=0;
begin
 if not public.session_meets_mfa() then raise exception 'Double authentification requise.' using errcode='42501';end if;
 if auth.uid() is null or p_source_id=p_target_id then raise exception 'Choose two different accounts' using errcode='22023'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(auth.uid()::text,0));
 perform 1 from public.bank_accounts where id in(p_source_id,p_target_id) order by id for update;
 select * into s from public.bank_accounts where id=p_source_id;
 select * into t from public.bank_accounts where id=p_target_id;
 if s.id is null or t.id is null or s.owner_user_id<>auth.uid() or t.owner_user_id<>auth.uid()
  or s.household_id<>t.household_id or s.provider<>'import' or t.provider<>'import'
  or not exists(select 1 from public.household_members m where m.household_id=s.household_id and m.user_id=auth.uid()) then
  raise exception 'Only your manual accounts in the same household can be merged' using errcode='42501';
 end if;
 if s.currency<>t.currency or s.account_type<>t.account_type then
  raise exception 'Correct the account types first; currencies and types must match' using errcode='23514';
 end if;
 for pair in select a.id source_id,b.id target_id from public.bank_transactions a join public.bank_transactions b on b.bank_account_id=t.id and b.fingerprint=a.fingerprint where a.bank_account_id=s.id loop
  select id into source_entry from public.entries where bank_transaction_id=pair.source_id;
  select id into target_entry from public.entries where bank_transaction_id=pair.target_id;
  if source_entry is not null and target_entry is not null then
   if exists(select 1 from public.household_obligation_settlements where entry_id=source_entry) then
    if exists(select 1 from public.household_obligation_settlements where entry_id=target_entry) then
     raise exception 'Both duplicate operations settle bills. Unlink one before merging.' using errcode='23514';
    end if;
    if not exists(select 1 from public.entries where id=target_entry and kind='expense' and flow_type='standard' and entry_date<=(current_timestamp at time zone 'Europe/Paris')::date) then
     raise exception 'Correct the destination expense before preserving its bill link' using errcode='23514';
    end if;
    update public.household_obligation_settlements set entry_id=target_entry where entry_id=source_entry;
   end if;
   delete from public.entries where id=source_entry;
  elsif source_entry is not null then
   update public.entries set bank_transaction_id=pair.target_id where id=source_entry;
  end if;
  delete from public.bank_transactions where id=pair.source_id;
  duplicates:=duplicates+1;
 end loop;
 -- Deux comptes peuvent porter la même référence : elle reste à l'opération du compte conservé.
 update public.bank_transactions x set external_id=null where x.bank_account_id=s.id and x.external_id is not null and exists(select 1 from public.bank_transactions y where y.bank_account_id=t.id and y.external_id=x.external_id);
 update public.bank_transactions set bank_account_id=t.id where bank_account_id=s.id;
 get diagnostics moved=row_count;
 if s.balance_cents is not null and (t.balance_as_of is null or s.balance_as_of>t.balance_as_of) then
  update public.bank_accounts set balance_cents=s.balance_cents,balance_as_of=s.balance_as_of where id=t.id;
 end if;
 -- Les saisies manuelles suivent le compte : sans cela, sa suppression les détacherait et le solde les oublierait.
 update public.entries set account_id=t.id where account_id=s.id;
 delete from public.bank_accounts where id=s.id;
 return jsonb_build_object('moved',moved,'duplicates',duplicates,'account_id',t.id);
end;
$function$;

-- Une règle appartient au foyer : tout membre peut la modifier, quel que soit celui qui l'a apprise.
alter policy household_merchant_rules_members_update on public.household_merchant_rules
 with check(exists(select 1 from public.household_members m where m.household_id=household_merchant_rules.household_id and m.user_id=(select auth.uid())));

-- Un ancien membre ne garde aucun droit sur les comptes qu'il avait ajoutés.
alter policy bank_accounts_update_import_owner on public.bank_accounts
 using(provider='import' and owner_user_id=(select auth.uid()) and exists(select 1 from public.household_members m where m.household_id=bank_accounts.household_id and m.user_id=(select auth.uid())));
alter policy bank_accounts_delete_owner on public.bank_accounts
 using(exists(select 1 from public.household_members m where m.household_id=bank_accounts.household_id and m.user_id=(select auth.uid()))
  and (owner_user_id=(select auth.uid()) or exists(select 1 from public.households h where h.id=bank_accounts.household_id and h.owner_id=(select auth.uid()))));

-- Fusion d'une catégorie dans une autre : tout ou rien. p_subcategories associe d'anciennes sous-catégories à leurs
-- équivalentes ; les autres sont vidées.
create function public.merge_categories(p_household_id uuid,p_source_id uuid,p_target_id uuid,p_subcategories jsonb default '{}')
returns integer language plpgsql security invoker set search_path='' as $$
declare moved integer;
begin
 if p_source_id=p_target_id or not exists(select 1 from public.categories a join public.categories b on b.household_id=a.household_id and b.kind=a.kind where a.id=p_source_id and b.id=p_target_id and a.household_id=p_household_id) then
  raise exception 'Choisissez deux catégories différentes du même type.' using errcode='22023';
 end if;
 update public.entries e set category_id=p_target_id,subcategory_id=(p_subcategories->>e.subcategory_id::text)::uuid
  where e.household_id=p_household_id and e.category_id=p_source_id;
 get diagnostics moved=row_count;
 update public.household_merchant_rules r set category_id=p_target_id,subcategory_id=(p_subcategories->>r.subcategory_id::text)::uuid
  where r.household_id=p_household_id and r.category_id=p_source_id;
 update public.categories set active=false where household_id=p_household_id and id=p_source_id;
 return moved;
end;
$$;
create function public.merge_subcategories(p_household_id uuid,p_source_id uuid,p_target_id uuid)
returns integer language plpgsql security invoker set search_path='' as $$
declare moved integer; parent uuid;
begin
 select b.category_id into parent from public.subcategories a join public.subcategories b on b.household_id=a.household_id and b.kind=a.kind
  where a.id=p_source_id and b.id=p_target_id and a.id<>b.id and a.household_id=p_household_id;
 if parent is null then raise exception 'Choisissez deux sous-catégories différentes du même type.' using errcode='22023';end if;
 update public.entries set category_id=parent,subcategory_id=p_target_id where household_id=p_household_id and subcategory_id=p_source_id;
 get diagnostics moved=row_count;
 update public.household_merchant_rules set category_id=parent,subcategory_id=p_target_id where household_id=p_household_id and subcategory_id=p_source_id;
 update public.subcategories set active=false where household_id=p_household_id and id=p_source_id;
 return moved;
end;
$$;
-- Remplace la saisie manuelle d'un prêt par la vraie opération, sans dépasser un instant le montant prêté.
create function public.replace_loan_entry(p_household_id uuid,p_manual_id uuid,p_real_id uuid,p_loan_id uuid,p_payment_method text,p_category_id uuid default null)
returns void language plpgsql security invoker set search_path='' as $$
begin
 delete from public.entries where id=p_manual_id and household_id=p_household_id and bank_transaction_id is null and loan_id=p_loan_id;
 if not found then raise exception 'Saisie manuelle introuvable.' using errcode='P0001';end if;
 update public.entries set loan_id=p_loan_id,flow_type='loan',payment_method=p_payment_method,
  category_id=coalesce(p_category_id,category_id),subcategory_id=case when p_category_id is null then subcategory_id end
  where id=p_real_id and household_id=p_household_id;
 if not found then raise exception 'Opération introuvable ou accès refusé.' using errcode='P0001';end if;
end;
$$;
-- Un membre peut quitter un foyer qui n'est pas le sien ; ses opérations y restent.
create function public.leave_household(p_household_id uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not public.session_meets_mfa() then raise exception 'Double authentification requise.' using errcode='42501';end if;
 delete from public.household_members where household_id=p_household_id and user_id=auth.uid() and role='member';
 if not found then raise exception 'Le propriétaire ne peut pas quitter son foyer.' using errcode='P0001';end if;
end;
$$;
revoke all on function public.merge_categories(uuid,uuid,uuid,jsonb),public.merge_subcategories(uuid,uuid,uuid),public.replace_loan_entry(uuid,uuid,uuid,uuid,text,uuid),public.leave_household(uuid) from public,anon;
grant execute on function public.merge_categories(uuid,uuid,uuid,jsonb),public.merge_subcategories(uuid,uuid,uuid),public.replace_loan_entry(uuid,uuid,uuid,uuid,text,uuid),public.leave_household(uuid) to authenticated;

-- Le rapprochement automatique ne porte que sur les opérations qui arrivent. Une nature corrigée par le foyer (épargne,
-- par exemple) n'est plus remise à « virement interne ».
drop trigger reconcile_transfers_after_update on public.entries;
-- Seuls les jours et montants des opérations arrivées sont examinés : relire tout le foyer dépassait la limite du
-- serveur (8 secondes) sur un long historique.
create or replace function public.reconcile_new_bank_transfers(p_household_id uuid,p_entry_ids uuid[]) returns integer language plpgsql set search_path='' as $f$
declare changed integer;
begin
 if current_user not in('postgres','service_role') and (auth.uid() is null or not exists(select 1 from public.household_members m where m.household_id=p_household_id and m.user_id=auth.uid())) then raise exception 'Accès au foyer requis.' using errcode='42501';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_household_id::text,1));
 with keys as materialized(
  select distinct t.transaction_date,abs(t.amount_cents) amount,t.currency from public.entries e join public.bank_transactions t on t.id=e.bank_transaction_id
  where e.id=any(p_entry_ids) and public.is_internal_bank_transfer(t.label,t.source_metadata)
 ), tx as materialized(
  select t.id,t.transaction_date,t.amount_cents,t.currency,t.bank_account_id,t.label,t.source_metadata from keys k cross join lateral (values(k.amount),(-k.amount)) s(v)
  cross join lateral(select * from public.bank_transactions t where t.household_id=p_household_id and t.transaction_date=k.transaction_date and t.amount_cents=s.v and t.currency=k.currency offset 0) t
 ), legs as materialized(
  select e.id,t.transaction_date,t.amount_cents,t.currency,t.bank_account_id,a.owner_user_id from tx t join public.entries e on e.bank_transaction_id=t.id join public.bank_accounts a on a.id=t.bank_account_id
  where e.flow_type in('standard','review','savings','transfer') and public.is_internal_bank_transfer(t.label,t.source_metadata)
 ), candidates as(
  select d.id debit_id,c.id credit_id,count(*) over(partition by d.id) debit_matches,count(*) over(partition by c.id) credit_matches
  from legs d join legs c on c.transaction_date=d.transaction_date and c.amount_cents=-d.amount_cents and c.currency=d.currency and c.bank_account_id<>d.bank_account_id and c.owner_user_id=d.owner_user_id where d.amount_cents<0
 ), matched as(select debit_id,credit_id from candidates where debit_matches=1 and credit_matches=1 and (debit_id=any(p_entry_ids) or credit_id=any(p_entry_ids))), ids as(select debit_id id from matched union select credit_id from matched)
 update public.entries e set flow_type='transfer',income_allocation='calendar',expense_type=null where e.id in(select id from ids) and (e.flow_type<>'transfer' or e.income_allocation<>'calendar' or e.expense_type is not null);
 get diagnostics changed=row_count;return changed;
end;$f$;
revoke all on function public.reconcile_new_bank_transfers(uuid,uuid[]) from public,anon;
grant execute on function public.reconcile_new_bank_transfers(uuid,uuid[]) to authenticated,service_role;
CREATE OR REPLACE FUNCTION public.reconcile_imported_transfer_statement()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare home uuid;
begin
 if pg_catalog.pg_trigger_depth()>1 then return null;end if;
 for home in select distinct household_id from transfer_new_rows where bank_transaction_id is not null loop
  perform public.reconcile_new_bank_transfers(home,array(select id from transfer_new_rows where household_id=home));
 end loop;return null;
end;
$function$;

-- Le document reste au foyer quand la personne qui l'a déposé supprime son compte.
alter table public.household_documents alter column uploaded_by drop not null;
alter table public.household_documents drop constraint household_documents_uploaded_by_fkey;
alter table public.household_documents add constraint household_documents_uploaded_by_fkey foreign key(uploaded_by) references auth.users(id) on delete set null;

do $$begin if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='monthly_budgets') then alter publication supabase_realtime add table public.monthly_budgets;end if;end;$$;
