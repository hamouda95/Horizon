-- Minimal stand-in for the Supabase schemas, only to rebuild the database and run the SQL tests outside Supabase.
do $$begin if not exists(select 1 from pg_roles where rolname='anon') then create role anon; create role authenticated; create role service_role bypassrls; end if; end$$;
create schema auth; create schema storage; create schema extensions; create extension pgcrypto with schema extensions;
grant usage on schema auth,storage,extensions,public to anon,authenticated,service_role;
create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}',email_confirmed_at timestamptz default now(),created_at timestamptz default now());
create table auth.mfa_factors(id uuid default gen_random_uuid(),user_id uuid,status text);
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb||jsonb_build_object('email',(select email from auth.users where id=auth.uid()))$$;
alter function auth.jwt() security definer;
create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
create table storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text,owner uuid); alter table storage.objects enable row level security; grant all on storage.objects to authenticated;
create function storage.foldername(name text) returns text[] language sql as $$select string_to_array(name,'/')$$;
create publication supabase_realtime;
alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
alter default privileges in schema public grant execute on functions to anon,authenticated,service_role;
create function public.rls_auto_enable() returns event_trigger language plpgsql as $$begin end$$;
