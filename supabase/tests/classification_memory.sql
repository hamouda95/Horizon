-- Données fictives, toujours annulées.
do $test$
declare h uuid;pay uuid;back uuid;acc uuid;rejected boolean;n integer;
begin
 begin
  insert into auth.users(id,email) values('fb000000-0000-4000-8000-000000000001','memory-owner@example.invalid');
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','fb000000-0000-4000-8000-000000000001',true);
  h:=public.configure_household_with_accounts(null,'Memory fixture','["Salaire","Remboursements"]','["Logement"]','[{"name":"Moi","relationship":"self","isPrimary":true}]','[]'::jsonb,null);
  select id into pay from public.categories where household_id=h and name='Salaire';select id into back from public.categories where household_id=h and name='Remboursements';
  -- Un salaire et un petit remboursement du même payeur ont chacun leur règle.
  insert into public.household_merchant_rules(household_id,merchant_key,merchant_label,kind,category_id,flow_type,income_allocation) values(h,'societe','societe','income',pay,'standard','next_month');
  insert into public.household_merchant_rules(household_id,merchant_key,merchant_label,kind,category_id,flow_type,amount_cents) values(h,'societe','societe','income',back,'refund',10800);
  -- La règle générale reste unique, et se remplace par « on conflict » même sans montant.
  insert into public.household_merchant_rules(household_id,merchant_key,merchant_label,kind,category_id,flow_type) values(h,'societe','societe','income',back,'standard')
   on conflict(household_id,merchant_key,kind,amount_cents) do update set category_id=excluded.category_id;
  select count(*) into n from public.household_merchant_rules where household_id=h;if n<>2 then raise exception 'Expected 2 rules, got %',n;end if;
  rejected:=false;begin insert into public.household_merchant_rules(household_id,merchant_key,merchant_label,kind,category_id,income_allocation) select h,'x y','x','expense',c.id,'next_month' from public.categories c where c.household_id=h and c.kind='expense';exception when check_violation then rejected:=true;end;if not rejected then raise exception 'Allocation accepted on an expense';end if;
  -- L'import applique le mois retenu, seulement à un revenu courant.
  insert into public.bank_accounts(household_id,owner_user_id,provider,external_account_id,name,source_name,account_type,currency,status) values(h,'fb000000-0000-4000-8000-000000000001','import','memory-1','Compte','Banque','checking','EUR','import') returning id into acc;
  perform public.import_bank_transactions(acc,jsonb_build_array(
   jsonb_build_object('fingerprint','m1','transaction_date','2026-11-30','label','VIR SOCIETE','amount_cents',250000,'currency','EUR','category_id',pay,'flow_type','standard','income_allocation','next_month'),
   jsonb_build_object('fingerprint','m2','transaction_date','2026-11-30','label','VIR SOCIETE FRAIS','amount_cents',10800,'currency','EUR','category_id',back,'flow_type','refund','income_allocation','next_month'),
   jsonb_build_object('fingerprint','m3','transaction_date','2026-11-30','label','VIR AUTRE','amount_cents',5000,'currency','EUR','category_id',pay,'flow_type','standard')));
  if (select string_agg(income_allocation,',' order by amount_cents) from public.entries where household_id=h)<>'calendar,calendar,next_month' then raise exception 'Wrong allocation after import';end if;
  -- Un libellé lisible s'affiche sans changer celui de la banque ; réimporter ne crée pas de doublon.
  for n in 1..2 loop
   perform public.import_bank_transactions(acc,jsonb_build_array(jsonb_build_object('fingerprint','m4','transaction_date','2026-12-01','label','VIR SEPA RECU','entry_label','VIR SEPA RECU SOCIETE','amount_cents',7000,'currency','EUR','category_id',pay,'flow_type','standard')));
  end loop;
  if (select string_agg(e.label||'/'||t.label,',') from public.entries e join public.bank_transactions t on t.id=e.bank_transaction_id where e.household_id=h and e.amount_cents=7000)<>'VIR SEPA RECU SOCIETE/VIR SEPA RECU' then raise exception 'Wrong readable label';end if;
  raise exception 'Fixture rollback' using errcode='ZT001';
 exception when sqlstate 'ZT001' then null;
 end;
end;
$test$;
