-- The bank statement is the main source of truth, hand-entered operations come second.
-- Statement lines are already read-only for clients.
-- 1. An operation linked to the bank always carries the amount, date and direction of the statement.
create function public.check_entry_matches_bank() returns trigger language plpgsql set search_path='' as $$
begin
 if new.bank_transaction_id is not null and not exists(
  select 1 from public.bank_transactions t where t.id=new.bank_transaction_id
   and new.amount_cents=abs(t.amount_cents) and new.entry_date=t.transaction_date and (new.kind='income')=(t.amount_cents>0)
 ) then raise exception 'Le montant, la date et le sens d’une opération bancaire viennent du relevé et ne peuvent pas être modifiés.' using errcode='23514';end if;
 return new;
end;
$$;
revoke all on function public.check_entry_matches_bank() from public,anon;
create trigger check_entry_matches_bank before insert or update of bank_transaction_id,amount_cents,entry_date,kind on public.entries
 for each row execute function public.check_entry_matches_bank();

-- 2. Confirming a manual entry with its bank operation is one transaction: the classification moves to the
--    bank operation, the bill follows, the manual entry disappears. Nothing can be left half done.
create function public.confirm_manual_entry(p_household_id uuid,p_manual_id uuid,p_imported_id uuid)
returns uuid language plpgsql security invoker set search_path='' as $$
declare manual public.entries; imported public.entries; bill public.household_obligation_settlements;
begin
 perform 1 from public.entries where id in(p_manual_id,p_imported_id) and household_id=p_household_id order by id for update;
 select * into manual from public.entries where id=p_manual_id and household_id=p_household_id and bank_transaction_id is null;
 select * into imported from public.entries where id=p_imported_id and household_id=p_household_id and bank_transaction_id is not null;
 if manual.id is null or imported.id is null then raise exception 'Saisie ou opération bancaire introuvable.' using errcode='42501';end if;
 if manual.kind<>imported.kind then raise exception 'La saisie et l’opération bancaire vont dans des sens opposés.' using errcode='23514';end if;
 if manual.loan_id is not null or imported.loan_id is not null then raise exception 'Un prêt se rapproche depuis la page Prêts.' using errcode='23514';end if;
 select * into bill from public.household_obligation_settlements where household_id=p_household_id and entry_id=p_manual_id;
 update public.entries set category_id=manual.category_id,subcategory_id=manual.subcategory_id,person_id=manual.person_id,flow_type=manual.flow_type,
  expense_type=manual.expense_type,frequency=manual.frequency,income_allocation=manual.income_allocation,payment_method=coalesce(manual.payment_method,imported.payment_method)
 where id=p_imported_id;
 delete from public.entries where id=p_manual_id;
 if bill.id is not null and not exists(select 1 from public.household_obligation_settlements where entry_id=p_imported_id) then
  insert into public.household_obligation_settlements(household_id,obligation_id,settled_month,entry_id) values(p_household_id,bill.obligation_id,bill.settled_month,p_imported_id);
 end if;
 return p_imported_id;
end;
$$;
revoke all on function public.confirm_manual_entry(uuid,uuid,uuid) from public,anon;
grant execute on function public.confirm_manual_entry(uuid,uuid,uuid) to authenticated;

-- 3. Documents follow the same two-factor rule as every table.
drop policy if exists household_documents_mfa_required on storage.objects;
create policy household_documents_mfa_required on storage.objects as restrictive for all to authenticated
 using(bucket_id<>'household_documents' or (select public.session_meets_mfa()))
 with check(bucket_id<>'household_documents' or (select public.session_meets_mfa()));

create index if not exists category_budget_rules_category_idx on public.category_budget_rules(category_id,household_id,kind);
