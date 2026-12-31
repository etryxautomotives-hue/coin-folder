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

-- The valuation agent's records. Only real figures: face value at issue, and prices from the day a coin was added.
create table if not exists public.coin_values (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  coin_id uuid not null references public.coins(id) on delete cascade,
  day date not null,
  kind text not null check (kind in ('issue','price')),
  eur numeric,
  unique (coin_id, day, kind)
);
create index if not exists coin_values_user on public.coin_values (user_id, kind);
create table if not exists public.collection_values (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  total numeric not null,
  pieces integer not null,
  kinds integer not null,
  primary key (user_id, day)
);
alter table public.coin_values enable row level security;
alter table public.collection_values enable row level security;
drop policy if exists "read own values" on public.coin_values;
create policy "read own values" on public.coin_values for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "read own totals" on public.collection_values;
create policy "read own totals" on public.collection_values for select to authenticated using ((select auth.uid()) = user_id);
revoke all on public.coin_values, public.collection_values from anon, authenticated;
grant select on public.coin_values, public.collection_values to authenticated;
grant select, insert, update, delete on public.coin_values, public.collection_values to service_role;
create or replace view public.coin_values_latest with (security_invoker = true) as
  select distinct on (coin_id) coin_id, user_id, day, eur from public.coin_values where kind = 'price' order by coin_id, day desc;
revoke all on public.coin_values_latest from anon, authenticated;
grant select on public.coin_values_latest to service_role;
grant select, update on public.coins to service_role;

-- A private key so only the nightly schedule can start the agent for everything.
create table if not exists public.agent_key (id integer primary key check (id = 1), token text not null);
insert into public.agent_key values (1, gen_random_uuid()::text || gen_random_uuid()::text) on conflict (id) do nothing;
alter table public.agent_key enable row level security;
revoke all on public.agent_key from anon, authenticated;
grant select on public.agent_key to service_role;

-- Every night at 03:17 UTC. Change the address if you install this for your own project.
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.schedule('esergo-valuer', '17 3 * * *', $$
  select net.http_post(
    url := 'https://rorpcofovdvjzxugkdnj.supabase.co/functions/v1/valuer',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-agent-key', (select token from public.agent_key where id = 1)),
    body := '{}'::jsonb, timeout_milliseconds := 120000)
$$);
