-- Disposable fixture: fictional data, always rolled back.
do $test$
declare h uuid;acc uuid;cat uuid;cat2 uuid;inc uuid;manual uuid;bank uuid;bill uuid;line uuid;rejected boolean;tx uuid;
begin
 begin
  insert into auth.users(id,email) values('f9000000-0000-4000-8000-000000000001','truth-owner@example.invalid'),('f9000000-0000-4000-8000-000000000002','truth-other@example.invalid');
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','f9000000-0000-4000-8000-000000000001',true);
  h:=public.configure_household_with_accounts(null,'Truth fixture','["Salaire"]','["Courses","Logement"]','[{"name":"Moi","relationship":"self","isPrimary":true}]',jsonb_build_array(jsonb_build_object('name','Checking','account_type','checking','balance_cents',100000,'balance_date',(current_date-9)::text)),null);
  select id into acc from public.bank_accounts where household_id=h;
  select id into cat from public.categories where household_id=h and name='Courses';select id into cat2 from public.categories where household_id=h and name='Logement';select id into inc from public.categories where household_id=h and kind='income';
  perform public.import_bank_transactions(acc,jsonb_build_array(jsonb_build_object('fingerprint','t1','transaction_date',current_date-2,'label','LOYER FICTIF','amount_cents',-70250,'currency','EUR','category_id',cat,'flow_type','standard')));
  select id,bank_transaction_id into bank,tx from public.entries where household_id=h and bank_transaction_id is not null;
  -- Bank facts are locked, the classification stays free.
  rejected:=false;begin update public.entries set amount_cents=70000 where id=bank;exception when check_violation then rejected:=true;end;if not rejected then raise exception 'Bank amount changed';end if;
  rejected:=false;begin update public.entries set entry_date=current_date where id=bank;exception when check_violation then rejected:=true;end;if not rejected then raise exception 'Bank date changed';end if;
  rejected:=false;begin update public.bank_transactions set amount_cents=-1 where id=tx;exception when insufficient_privilege then rejected:=true;end;if not rejected then raise exception 'Statement line changed';end if;
  update public.entries set label='Loyer',flow_type='review' where id=bank;update public.entries set flow_type='standard' where id=bank;
  -- Confirming a manual entry is atomic and moves its bill.
  insert into public.entries(household_id,category_id,kind,label,amount_cents,entry_date,account_id) values(h,cat2,'expense','Loyer saisi',70200,current_date-3,acc) returning id into manual;
  insert into public.household_obligations(household_id,category_id,title,amount_cents,frequency,due_day) values(h,cat2,'Loyer',70200,'monthly',1) returning id into bill;
  insert into public.household_obligation_settlements(household_id,obligation_id,entry_id,settled_month) values(h,bill,manual,date_trunc('month',current_date)::date);
  perform set_config('request.jwt.claim.sub','f9000000-0000-4000-8000-000000000002',true);
  rejected:=false;begin perform public.confirm_manual_entry(h,manual,bank);exception when insufficient_privilege then rejected:=true;end;if not rejected then raise exception 'Outsider confirmed an entry';end if;
  perform set_config('request.jwt.claim.sub','f9000000-0000-4000-8000-000000000001',true);
  perform public.confirm_manual_entry(h,manual,bank);
  if exists(select 1 from public.entries where id=manual) or not exists(select 1 from public.entries where id=bank and category_id=cat2 and amount_cents=70250) then raise exception 'Manual entry not merged into the bank operation';end if;
  if not exists(select 1 from public.household_obligation_settlements where obligation_id=bill and entry_id=bank) then raise exception 'Bill lost during confirmation';end if;
  -- Annual budget: household scope and category kind.
  insert into public.household_budget_lines(household_id,year,category_id,label,amount_cents,cadence) values(h,2027,cat,'Courses',10000,'weekly') returning id into line;
  insert into public.household_projections(household_id,parameters) values(h,'{"horizon":20}');
  rejected:=false;begin insert into public.household_budget_lines(household_id,year,category_id,label,amount_cents,cadence) values(h,2027,inc,'X',1,'monthly');exception when check_violation then rejected:=true;end;if not rejected then raise exception 'Income category accepted';end if;
  rejected:=false;begin insert into public.household_budget_lines(household_id,year,category_id,label,amount_cents,cadence,start_month,end_month) values(h,2027,cat,'X',1,'once',1,3);exception when check_violation then rejected:=true;end;if not rejected then raise exception 'One-off line over several months accepted';end if;
  perform set_config('request.jwt.claim.sub','f9000000-0000-4000-8000-000000000002',true);
  if exists(select 1 from public.household_budget_lines) or exists(select 1 from public.household_projections) then raise exception 'Annual budget visible to an outsider';end if;
  rejected:=false;begin insert into public.household_budget_lines(household_id,year,category_id,label,amount_cents,cadence) values(h,2027,cat,'X',1,'monthly');exception when insufficient_privilege or check_violation then rejected:=true;end;if not rejected then raise exception 'Outsider wrote a budget line';end if;
  raise exception 'Fixture rollback' using errcode='ZT001';
 exception when sqlstate 'ZT001' then null;
 end;
end;
$test$;
