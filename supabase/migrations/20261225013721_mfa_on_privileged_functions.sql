-- Les fonctions SECURITY DEFINER contournent les politiques RLS, donc aussi celle qui exige la double authentification.
-- Chacune vérifie déjà l'appartenance au foyer ; on ajoute en première instruction le même contrôle que les tables.
-- Sans facteur enregistré, session_meets_mfa() est vraie : rien ne change pour ces comptes.
do $$
declare target record; definition text; guarded text;
begin
 for target in
  select p.oid,p.proname from pg_proc p
  where p.pronamespace='public'::regnamespace and p.prosecdef and p.prolang=(select l.oid from pg_language l where l.lanname='plpgsql')
   and p.proname in('accept_household_invite','create_household_invite','delete_bank_data','list_household_members','merge_import_accounts',
    'remove_household_member','resolve_bank_duplicates','resolve_bank_shifted_duplicates','set_household_currency')
   and p.prosrc not ilike '%session_meets_mfa%'
 loop
  definition:=pg_get_functiondef(target.oid);
  -- Premier « begin » du corps : celui du bloc principal, après les déclarations.
  guarded:=regexp_replace(definition,'\mbegin\M',
   E'begin\n if not public.session_meets_mfa() then raise exception ''Double authentification requise.'' using errcode=''42501'';end if;','i');
  if guarded=definition then raise exception 'Contrôle non ajouté à %',target.proname;end if;
  execute guarded;
 end loop;
end;
$$;
