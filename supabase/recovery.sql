-- Getting back in without email. Run after grading.sql. Safe to run again.
-- Only a fingerprint of each code is kept, so nobody can read a working code here. Only the "members" function can touch this.
create table if not exists public.resets (
  hash text primary key, user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('recovery','link')), expires_at timestamptz, created_at timestamptz not null default now()
);
create index if not exists resets_user on public.resets (user_id);
alter table public.resets enable row level security;
revoke all on public.resets from anon, authenticated;
grant select, insert, update, delete on public.resets to service_role;
-- A new password signs every other phone out.
create or replace function public.end_sessions(p_user uuid) returns void language sql security definer set search_path = '' as $$ delete from auth.sessions where user_id = p_user $$;
revoke all on function public.end_sessions(uuid) from public, anon, authenticated;
grant execute on function public.end_sessions(uuid) to service_role;
