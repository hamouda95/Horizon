-- Disposable fixture: fictional data, always rolled back.
do $test$
declare h uuid;cat uuid;inc uuid;rejected boolean;
begin
 begin
  insert into auth.users(id,email) values('fa000000-0000-4000-8000-000000000001','forecast-owner@example.invalid'),('fa000000-0000-4000-8000-000000000002','forecast-other@example.invalid');
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','fa000000-0000-4000-8000-000000000001',true);
  h:=public.configure_household_with_accounts(null,'Forecast fixture','["Salaire"]','["Logement"]','[{"name":"Moi","relationship":"self","isPrimary":true}]','[]'::jsonb,null);
  select id into cat from public.categories where household_id=h and kind='expense';select id into inc from public.categories where household_id=h and kind='income';
  insert into public.household_forecast_items(household_id,kind,label,category_id,amount_cents,start_month,match_key) values(h,'expense','Loyer',cat,90000,'2027-01-01','k1');
  rejected:=false;begin insert into public.household_forecast_items(household_id,kind,label,category_id,amount_cents,start_month) values(h,'expense','X',inc,1,'2027-01-01');exception when check_violation then rejected:=true;end;if not rejected then raise exception 'Category of the wrong kind accepted';end if;
  rejected:=false;begin insert into public.household_forecast_items(household_id,kind,label,amount_cents,start_month,match_key) values(h,'expense','Copie',1,'2027-01-01','k1');exception when unique_violation then rejected:=true;end;if not rejected then raise exception 'Same detection stored twice';end if;
  rejected:=false;begin insert into public.household_forecast_items(household_id,kind,label,amount_cents,start_month,end_month) values(h,'income','X',1,'2027-03-01','2027-01-01');exception when check_violation then rejected:=true;end;if not rejected then raise exception 'End before start accepted';end if;
  insert into public.household_forecast_items(household_id,kind,label,amount_cents,start_month,person_id,between_members) select h,'expense','Part du loyer',45000,'2027-01-01',p.id,true from public.household_people p where p.household_id=h;
  rejected:=false;begin insert into public.household_forecast_items(household_id,kind,label,amount_cents,start_month,person_id) values(h,'expense','X',1,'2027-01-01',gen_random_uuid());exception when check_violation then rejected:=true;end;if not rejected then raise exception 'Unknown person accepted';end if;
  perform set_config('request.jwt.claim.sub','fa000000-0000-4000-8000-000000000002',true);
  if exists(select 1 from public.household_forecast_items) then raise exception 'Forecast visible to an outsider';end if;
  rejected:=false;begin insert into public.household_forecast_items(household_id,kind,label,amount_cents,start_month) values(h,'income','X',1,'2027-01-01');exception when insufficient_privilege then rejected:=true;end;if not rejected then raise exception 'Outsider wrote a forecast';end if;
  raise exception 'Fixture rollback' using errcode='ZT001';
 exception when sqlstate 'ZT001' then null;
 end;
end;
$test$;
