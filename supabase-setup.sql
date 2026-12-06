-- ACSAI Grade Tracker: database security setup
-- Run this once in Supabase: Dashboard > SQL Editor > New query > paste > Run.
-- It is safe to run again later. It never deletes your table; part 2 removes only
-- older duplicate rows, keeping the newest row for each account.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1) Lock the table: each signed-in student can only see and change their own row
-- ─────────────────────────────────────────────────────────────────────────────
alter table public.grades enable row level security;

-- Signed-out visitors (the public "anon" key) get no access at all
revoke all on table public.grades from anon;
revoke all on table public.grades from authenticated;
grant select, insert, update, delete on table public.grades to authenticated;

drop policy if exists "grades_select_own" on public.grades;
drop policy if exists "grades_insert_own" on public.grades;
drop policy if exists "grades_update_own" on public.grades;
drop policy if exists "grades_delete_own" on public.grades;

create policy "grades_select_own" on public.grades
  for select to authenticated
  using ( (select auth.uid()) = user_id );

create policy "grades_insert_own" on public.grades
  for insert to authenticated
  with check ( (select auth.uid()) = user_id );

create policy "grades_update_own" on public.grades
  for update to authenticated
  using ( (select auth.uid()) = user_id )
  with check ( (select auth.uid()) = user_id );

create policy "grades_delete_own" on public.grades
  for delete to authenticated
  using ( (select auth.uid()) = user_id );

-- ─────────────────────────────────────────────────────────────────────────────
-- 2) One row per account (an old app bug could create duplicates)
-- ─────────────────────────────────────────────────────────────────────────────
delete from public.grades g
using public.grades newer_row
where g.user_id = newer_row.user_id
  and (coalesce(g.updated_at, '-infinity'::timestamptz), g.ctid)
    < (coalesce(newer_row.updated_at, '-infinity'::timestamptz), newer_row.ctid);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'grades_user_id_key') then
    alter table public.grades add constraint grades_user_id_key unique (user_id);
  end if;
end $$;

-- Stop anyone from filling the database with huge junk rows (about 500 KB per account max)
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'grades_size_limit') then
    alter table public.grades add constraint grades_size_limit
      check (pg_column_size(grades_data) + pg_column_size(settings_data) < 500000);
  end if;
end $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3) Only @studenti.uniroma1.it emails can create an account
--    (the app checks this too, but anyone could skip the app and call the API
--     directly, so the real block has to live here)
--    After running this, turn it on: Dashboard > Authentication > Auth Hooks >
--    "Before User Created" > Postgres > choose public.hook_only_sapienza_emails
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.hook_only_sapienza_emails(event jsonb)
returns jsonb
language plpgsql
as $$
declare
  email_domain text;
begin
  email_domain := lower(split_part(event->'user'->>'email', '@', 2));
  if email_domain = 'studenti.uniroma1.it' then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object(
    'error', jsonb_build_object(
      'message', 'Use your @studenti.uniroma1.it email address.',
      'http_code', 400
    )
  );
end;
$$;

grant execute on function public.hook_only_sapienza_emails to supabase_auth_admin;
revoke execute on function public.hook_only_sapienza_emails from authenticated, anon, public;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4) Check: this should list exactly the 4 policies above
-- ─────────────────────────────────────────────────────────────────────────────
select policyname, cmd, roles from pg_policies where schemaname = 'public' and tablename = 'grades';
