-- Aucune fonction privilégiée appelable par un utilisateur ne doit ignorer la double authentification.
do $test$
declare missing text; rejected boolean:=false;
begin
 select string_agg(proname,', ') into missing from pg_proc
 where pronamespace='public'::regnamespace and prosecdef and has_function_privilege('authenticated',oid,'execute')
  and proname<>'session_meets_mfa' and prosrc not like '%session_meets_mfa()%';
 if missing is not null then raise exception 'Sans contrôle MFA : %',missing;end if;
 begin
  -- Compte fictif avec un facteur vérifié, mais une session ouverte par mot de passe seulement.
  insert into auth.users(id,email) values('fc000000-0000-4000-8000-000000000001','mfa-owner@example.invalid');
  insert into auth.mfa_factors(id,user_id,status) values(gen_random_uuid(),'fc000000-0000-4000-8000-000000000001','verified');
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','fc000000-0000-4000-8000-000000000001',true);
  perform set_config('request.jwt.claims','{"sub":"fc000000-0000-4000-8000-000000000001","aal":"aal1"}',true);
  begin perform public.delete_bank_data(gen_random_uuid(),null,'mine',null);exception when others then rejected:=sqlerrm like 'Double authentification%';end;
  if not rejected then raise exception 'Appel accepté sans double authentification';end if;
  raise exception 'Fixture rollback' using errcode='ZT001';
 exception when sqlstate 'ZT001' then null;
 end;
end;
$test$;
