-- Paste into Supabase > SQL Editor and run once. Safe to run again.
create table if not exists public.coins (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  title text not null default '',
  country text,
  denomination text,
  currency text,
  year integer,
  year_text text,
  mint_mark text,
  metal text,
  weight_g numeric,
  diameter_mm numeric,
  mintage bigint,
  grade text check (grade in ('g','vg','f','vf','xf','au','unc')),
  grade_confidence numeric,
  grade_notes text,
  confidence numeric,
  prices jsonb not null default '{}'::jsonb,
  value_eur numeric,
  value_low numeric,
  value_high numeric,
  value_source text check (value_source in ('numista','face','manual')),
  numista_type_id integer,
  numista_issue_id integer,
  numista_url text,
  details jsonb not null default '{}'::jsonb,
  candidates jsonb not null default '[]'::jsonb,
  quantity integer not null default 1 check (quantity between 1 and 9999),
  notes text,
  front_path text,
  back_path text
);
create index if not exists coins_user_year on public.coins (user_id, year);

alter table public.coins enable row level security;
drop policy if exists "own coins" on public.coins;
create policy "own coins" on public.coins for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
revoke all on public.coins from anon;
grant select, insert, update, delete on public.coins to authenticated;

-- Saved Numista answers. Only the scan function can read or write these.
create table if not exists public.numista_cache (
  path text primary key,
  body jsonb not null,
  fetched_at timestamptz not null default now()
);
alter table public.numista_cache enable row level security;
revoke all on public.numista_cache from anon, authenticated;
grant select, insert, update, delete on public.numista_cache to service_role;

-- Private photo storage: each account only sees its own folder.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('coins', 'coins', false, 2097152, array['image/jpeg'])
on conflict (id) do update set public = false,
  file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists "own coin photos" on storage.objects;
create policy "own coin photos" on storage.objects for all to authenticated
  using (bucket_id = 'coins' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'coins' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Unlimited scanning: the phone queues coins here and your own PC reads them.
create table if not exists public.scan_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  kind text not null check (kind in ('identify','choose')),
  status text not null default 'waiting' check (status in ('waiting','working','done','failed')),
  input jsonb,
  result jsonb,
  error text
);
create index if not exists scan_jobs_queue on public.scan_jobs (user_id, status, created_at);
alter table public.scan_jobs enable row level security;
drop policy if exists "own jobs" on public.scan_jobs;
create policy "own jobs" on public.scan_jobs for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
revoke all on public.scan_jobs from anon;
grant select, insert, update, delete on public.scan_jobs to authenticated;

create table if not exists public.scan_pc (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  seen_at timestamptz not null default now()
);
alter table public.scan_pc enable row level security;
drop policy if exists "own pc" on public.scan_pc;
create policy "own pc" on public.scan_pc for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
revoke all on public.scan_pc from anon;
grant select, insert, update on public.scan_pc to authenticated;

-- Both use the database clock, so a wrong clock on the PC or phone doesn't matter.
create or replace function public.pc_ping() returns void language sql security invoker set search_path = '' as $$
  insert into public.scan_pc (user_id, seen_at) values ((select auth.uid()), now())
  on conflict (user_id) do update set seen_at = now();
  delete from public.scan_jobs where user_id = (select auth.uid()) and created_at < now() - interval '1 day';
$$;
create or replace function public.pc_online() returns boolean language sql stable security invoker set search_path = '' as $$
  select exists (select 1 from public.scan_pc where user_id = (select auth.uid()) and seen_at > now() - interval '45 seconds');
$$;
revoke all on function public.pc_ping(), public.pc_online() from public, anon;
grant execute on function public.pc_ping(), public.pc_online() to authenticated;
