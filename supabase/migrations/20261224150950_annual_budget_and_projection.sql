-- Annual budget, one line per expected expense, compared with the operations of the household.
create table public.household_budget_lines(
 id uuid primary key default gen_random_uuid(),
 household_id uuid not null references public.households(id) on delete cascade,
 year smallint not null check(year between 2000 and 2100),
 category_id uuid not null references public.categories(id) on delete cascade,
 subcategory_id uuid references public.subcategories(id) on delete set null,
 label text not null check(char_length(btrim(label)) between 1 and 80),
 amount_cents bigint not null check(amount_cents between 0 and 100000000000),
 cadence text not null check(cadence in('weekly','monthly','once')),
 start_month smallint not null default 1 check(start_month between 1 and 12),
 end_month smallint not null default 12 check(end_month between 1 and 12),
 target_cents bigint check(target_cents between 0 and 100000000000),
 origin text not null default 'estimate' check(origin in('given','estimate','todo')),
 note text not null default '' check(char_length(note)<=300),
 created_at timestamptz not null default now(),
 check(end_month>=start_month),
 check(cadence<>'once' or end_month=start_month)
);
create index household_budget_lines_scope_idx on public.household_budget_lines(household_id,year);
create index household_budget_lines_category_idx on public.household_budget_lines(category_id);
create index household_budget_lines_subcategory_idx on public.household_budget_lines(subcategory_id);

-- Assumptions of the long-term projection: one set per household, computed in the browser.
create table public.household_projections(
 household_id uuid primary key references public.households(id) on delete cascade,
 parameters jsonb not null check(jsonb_typeof(parameters)='object' and pg_column_size(parameters)<16384),
 updated_at timestamptz not null default now()
);

create function public.check_budget_line_scope() returns trigger language plpgsql set search_path='' as $$
begin
 if not exists(select 1 from public.categories c where c.id=new.category_id and c.household_id=new.household_id and c.kind='expense')
  or new.subcategory_id is not null and not exists(select 1 from public.subcategories s where s.id=new.subcategory_id and s.category_id=new.category_id) then
  raise exception 'Choisissez une catégorie de dépense de ce foyer.' using errcode='23514';end if;
 return new;
end;
$$;
revoke all on function public.check_budget_line_scope() from public,anon;
create trigger check_budget_line_scope before insert or update on public.household_budget_lines for each row execute function public.check_budget_line_scope();
create trigger prevent_household_reassignment before update on public.household_budget_lines for each row execute function public.prevent_household_reassignment();
create trigger prevent_household_reassignment before update on public.household_projections for each row execute function public.prevent_household_reassignment();

alter table public.household_budget_lines enable row level security;
alter table public.household_projections enable row level security;
revoke all on public.household_budget_lines,public.household_projections from anon,public;
grant select,insert,update,delete on public.household_budget_lines,public.household_projections to authenticated;
create policy budget_lines_members on public.household_budget_lines for all to authenticated
 using(exists(select 1 from public.household_members m where m.household_id=household_budget_lines.household_id and m.user_id=(select auth.uid())))
 with check(exists(select 1 from public.household_members m where m.household_id=household_budget_lines.household_id and m.user_id=(select auth.uid())));
create policy projections_members on public.household_projections for all to authenticated
 using(exists(select 1 from public.household_members m where m.household_id=household_projections.household_id and m.user_id=(select auth.uid())))
 with check(exists(select 1 from public.household_members m where m.household_id=household_projections.household_id and m.user_id=(select auth.uid())));
create policy mfa_required on public.household_budget_lines as restrictive for all to authenticated using((select public.session_meets_mfa())) with check((select public.session_meets_mfa()));
create policy mfa_required on public.household_projections as restrictive for all to authenticated using((select public.session_meets_mfa())) with check((select public.session_meets_mfa()));
alter publication supabase_realtime add table public.household_budget_lines,public.household_projections;
