-- household_sharing.sql expects three users, two of them already owning a household.
insert into auth.users(id,email) values('a1000000-0000-4000-8000-000000000001','one@example.invalid'),('a1000000-0000-4000-8000-000000000002','two@example.invalid'),('a1000000-0000-4000-8000-000000000003','three@example.invalid');
insert into public.households(owner_id,name) values('a1000000-0000-4000-8000-000000000001','Un'),('a1000000-0000-4000-8000-000000000002','Deux');
