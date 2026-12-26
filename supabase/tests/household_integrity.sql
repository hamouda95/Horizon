-- Fusions, départ d'un membre, prêt remplacé, corrections de nature et volume d'import. Données fictives, toujours annulées.
do $test$
declare o constant uuid:='fd000000-0000-4000-8000-000000000001'; m constant uuid:='fd000000-0000-4000-8000-000000000002';
 h uuid;a uuid;b uuid;bank uuid;bank2 uuid;c1 uuid;c2 uuid;inc uuid;s1 uuid;s2 uuid;loan uuid;manual uuid;real_id uuid;x jsonb;started timestamptz;n integer;rejected boolean;
begin
 begin
  insert into auth.users(id,email) values(o,'integrity-owner@example.invalid'),(m,'integrity-member@example.invalid');
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',o::text,true);
  h:=public.configure_household_with_accounts(null,'Integrity fixture','["Salaire"]','["Courses","Alimentation"]','[{"name":"Moi","relationship":"self","isPrimary":true}]',jsonb_build_array(
   jsonb_build_object('name','Source','account_type','cash','balance_cents',10000,'balance_date',(current_date-5)::text),
   jsonb_build_object('name','Cible','account_type','cash','balance_cents',0,'balance_date',(current_date-9)::text),
   jsonb_build_object('name','Banque','account_type','checking','balance_cents',0,'balance_date',(current_date-9)::text),
   jsonb_build_object('name','Livret','account_type','savings','balance_cents',0,'balance_date',(current_date-9)::text)),null);
  select id into a from public.bank_accounts where household_id=h and name like 'Source%';select id into b from public.bank_accounts where household_id=h and name like 'Cible%';
  select id into bank from public.bank_accounts where household_id=h and account_type='checking';select id into bank2 from public.bank_accounts where household_id=h and account_type='savings';
  select id into c1 from public.categories where household_id=h and name='Courses';select id into c2 from public.categories where household_id=h and name='Alimentation';select id into inc from public.categories where household_id=h and kind='income';

  -- Un long historique avec des virements internes s'importe vite, et chaque paire est reconnue.
  for n in 0..5 loop
   select jsonb_agg(jsonb_build_object('fingerprint','l'||n||'-'||g,'transaction_date',current_date-400-(g%200),'label',case when g%20=0 then 'Virement interne '||n||' '||g else 'COMMERCE '||n||' '||g end,'amount_cents',case when g%20=0 then (case when n%2=0 then -1 else 1 end)*(1000*(n/2)+g) else -g end,'currency','EUR','category_id',case when g%20=0 and n%2=1 then inc else c1 end,'flow_type','standard','source_metadata',case when g%20=0 then jsonb_build_object('category_hint','Mouvements internes') else '{}'::jsonb end)) into x from generate_series(1,500) g;
   started:=clock_timestamp();
   if (public.import_bank_transactions(case when n%2=0 then bank else bank2 end,x)->>'imported')::int<>500 then raise exception 'Lot incomplet';end if;
   if clock_timestamp()-started>interval '5 seconds' then raise exception 'Import avec virements trop lent : %',clock_timestamp()-started;end if;
  end loop;
  if (select count(*) from public.entries where household_id=h and flow_type='transfer')<>150 then raise exception 'Virements internes mal appariés : %',(select count(*) from public.entries where household_id=h and flow_type='transfer');end if;
  delete from public.entries where household_id=h;delete from public.bank_transactions where household_id=h;

  -- Fusionner deux comptes garde les saisies manuelles et le solde.
  insert into public.entries(household_id,category_id,kind,label,amount_cents,entry_date,frequency,income_allocation,flow_type,account_id) values(h,c1,'expense','Marché',3000,current_date-1,'monthly','calendar','standard',a);
  perform public.merge_import_accounts(a,b);
  if (select account_id from public.entries where household_id=h and label='Marché')<>b then raise exception 'Saisie détachée';end if;
  if (select effective_balance_cents from public.financial_accounts where id=b)<>7000 then raise exception 'Solde faussé par la fusion';end if;

  -- Un membre fusionne une catégorie dont la règle a été apprise par un autre.
  insert into public.subcategories(household_id,category_id,kind,name) values(h,c1,'expense','Marchés') returning id into s1;
  insert into public.subcategories(household_id,category_id,kind,name) values(h,c2,'expense','Marché') returning id into s2;
  update public.entries set subcategory_id=s1 where household_id=h and label='Marché';
  insert into public.household_merchant_rules(household_id,merchant_key,merchant_label,kind,category_id,subcategory_id,created_by) values(h,'marche','marche','expense',c1,s1,o);
  reset role;insert into public.household_members(household_id,user_id,role) values(h,m,'member');set local role authenticated;
  perform set_config('request.jwt.claim.sub',m::text,true);
  if public.merge_categories(h,c1,c2,jsonb_build_object(s1,s2))<>1 then raise exception 'Opérations non déplacées';end if;
  if not exists(select 1 from public.entries where household_id=h and category_id=c2 and subcategory_id=s2) or not exists(select 1 from public.household_merchant_rules where household_id=h and category_id=c2 and subcategory_id=s2) or (select active from public.categories where id=c1) then raise exception 'Fusion incomplète';end if;
  rejected:=false;begin perform public.merge_categories(h,c2,inc);exception when others then rejected:=true;end;if not rejected then raise exception 'Fusion entre types acceptée';end if;

  -- Le membre peut partir, pas le propriétaire ; il ne garde aucun droit.
  perform public.leave_household(h);
  if exists(select 1 from public.entries where household_id=h) then raise exception 'Accès conservé après départ';end if;
  perform set_config('request.jwt.claim.sub',o::text,true);
  rejected:=false;begin perform public.leave_household(h);exception when others then rejected:=true;end;if not rejected then raise exception 'Propriétaire parti';end if;

  -- Un prêt soldé à la main accepte la vraie opération à la place de la saisie.
  insert into public.household_loans(household_id,borrower,opening_principal_cents,opened_on) values(h,'Ami fictif',10000,current_date-30) returning id into loan;
  insert into public.entries(household_id,category_id,kind,label,amount_cents,entry_date,frequency,income_allocation,flow_type,loan_id,payment_method) values(h,inc,'income','Remboursement saisi',10000,current_date-2,'monthly','calendar','loan',loan,'transfer') returning id into manual;
  perform public.import_bank_transactions(bank,jsonb_build_array(jsonb_build_object('fingerprint','pret','transaction_date',current_date-1,'label','VIR AMI FICTIF','amount_cents',10000,'currency','EUR','category_id',inc,'flow_type','review')));
  select id into real_id from public.entries where household_id=h and label='VIR AMI FICTIF';
  perform public.replace_loan_entry(h,manual,real_id,loan,'transfer');
  set constraints all immediate;set constraints all deferred;
  if exists(select 1 from public.entries where id=manual) or (select loan_id from public.entries where id=real_id)<>loan then raise exception 'Saisie non remplacée';end if;

  -- Une nature corrigée par le foyer est respectée, même après un nouvel import.
  perform public.import_bank_transactions(bank,jsonb_build_array(jsonb_build_object('fingerprint','i1','transaction_date',current_date-3,'label','Virement interne vers livret','amount_cents',-5000,'currency','EUR','category_id',c2,'flow_type','standard','source_metadata',jsonb_build_object('category_hint','Mouvements internes'))));
  perform public.import_bank_transactions(bank2,jsonb_build_array(jsonb_build_object('fingerprint','i2','transaction_date',current_date-3,'label','Virement interne depuis compte','amount_cents',5000,'currency','EUR','category_id',inc,'flow_type','standard','source_metadata',jsonb_build_object('category_hint','Mouvements internes'))));
  if (select flow_type from public.entries where household_id=h and label like 'Virement interne vers%')<>'transfer' then raise exception 'Virement interne non reconnu';end if;
  update public.entries set flow_type='savings' where household_id=h and label like 'Virement interne%';
  perform public.import_bank_transactions(bank,jsonb_build_array(jsonb_build_object('fingerprint','i3','transaction_date',current_date,'label','PAIN','amount_cents',-100,'currency','EUR','category_id',c2,'flow_type','standard')));
  if exists(select 1 from public.entries where household_id=h and label like 'Virement interne%' and flow_type<>'savings') then raise exception 'Correction de nature annulée';end if;

  -- 500 lignes de plus sur un compte déjà rempli : bien en dessous de la limite de 8 secondes du serveur.
  for n in 0..5 loop
   select jsonb_agg(jsonb_build_object('fingerprint','v'||n||'-'||g,'external_id','V'||n||'-'||g,'transaction_date',current_date-(g%300),'label','COMMERCE FICTIF NUMERO '||n||' '||g,'amount_cents',-g,'currency','EUR','category_id',c2,'flow_type','standard')) into x from generate_series(1,500) g;
   started:=clock_timestamp();
   if (public.import_bank_transactions(bank,x)->>'imported')::int<>500 then raise exception 'Lot incomplet';end if;
  end loop;
  if clock_timestamp()-started>interval '5 seconds' then raise exception 'Import trop lent : %',clock_timestamp()-started;end if;
  raise notice 'dernier lot : %',clock_timestamp()-started;
  raise exception 'Fixture rollback' using errcode='ZT001';
 exception when sqlstate 'ZT001' then null;
 end;
end;
$test$;
