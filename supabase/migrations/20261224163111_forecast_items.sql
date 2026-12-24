-- Fixed income and spending expected in the coming months. Regular operations are detected in the browser;
-- only what the household confirms, corrects, adds or ignores is stored here.
create table public.household_forecast_items(
 id uuid primary key default gen_random_uuid(),
 household_id uuid not null references public.households(id) on delete cascade,
 kind text not null check(kind in('income','expense')),
 label text not null check(char_length(btrim(label)) between 1 and 80),
 category_id uuid references public.categories(id) on delete set null,
 amount_cents bigint not null check(amount_cents between 1 and 100000000000),
 cadence text not null default 'monthly' check(cadence in('monthly','yearly')),
 start_month date not null check(extract(day from start_month)=1),
 end_month date check(extract(day from end_month)=1),
 match_key text check(char_length(match_key) between 1 and 200),
 -- Holder of the money, for personal views; transfers between members never count for the household.
 person_id uuid references public.household_people(id) on delete set null,
 between_members boolean not null default false,
 status text not null default 'active' check(status in('active','ignored')),
 created_at timestamptz not null default now(),
 check(end_month is null or end_month>=start_month)
);
create unique index household_forecast_items_match_idx on public.household_forecast_items(household_id,match_key) where match_key is not null;
create index household_forecast_items_household_idx on public.household_forecast_items(household_id);
create index household_forecast_items_category_idx on public.household_forecast_items(category_id);
create index household_forecast_items_person_idx on public.household_forecast_items(person_id);

create function public.check_forecast_item_scope() returns trigger language plpgsql set search_path='' as $$
begin
 if new.category_id is not null and not exists(select 1 from public.categories c where c.id=new.category_id and c.household_id=new.household_id and c.kind=new.kind) then
  raise exception 'Choisissez une catégorie de ce foyer.' using errcode='23514';end if;
 if new.person_id is not null and not exists(select 1 from public.household_people p where p.id=new.person_id and p.household_id=new.household_id) then
  raise exception 'Choisissez une personne de ce foyer.' using errcode='23514';end if;
 return new;
end;
$$;
revoke all on function public.check_forecast_item_scope() from public,anon;
create trigger check_forecast_item_scope before insert or update on public.household_forecast_items for each row execute function public.check_forecast_item_scope();
create trigger prevent_household_reassignment before update on public.household_forecast_items for each row execute function public.prevent_household_reassignment();

alter table public.household_forecast_items enable row level security;
revoke all on public.household_forecast_items from anon,public;
grant select,insert,update,delete on public.household_forecast_items to authenticated;
create policy forecast_items_members on public.household_forecast_items for all to authenticated
 using(exists(select 1 from public.household_members m where m.household_id=household_forecast_items.household_id and m.user_id=(select auth.uid())))
 with check(exists(select 1 from public.household_members m where m.household_id=household_forecast_items.household_id and m.user_id=(select auth.uid())));
create policy mfa_required on public.household_forecast_items as restrictive for all to authenticated using((select public.session_meets_mfa())) with check((select public.session_meets_mfa()));
alter publication supabase_realtime add table public.household_forecast_items;
