-- Members, invitations, limits and the market. Run after schema.sql. Safe to run again.
-- Everything that changes the market goes through the functions below, never straight into a table.
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated, service_role;

-- ---------- members ----------
create table if not exists public.members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  name text not null check (name ~ '^[[:alnum:]][[:alnum:] ._-]{1,28}[[:alnum:].]$'),
  role text not null default 'tester' check (role in ('owner','tester')),
  trader boolean not null default false,
  blocked boolean not null default false,
  scan_limit integer not null default 25,
  joined_at timestamptz not null default now()
);
create unique index if not exists members_name on public.members (lower(name));
create table if not exists public.invites (
  code text primary key, created_at timestamptz not null default now(),
  used_by uuid references auth.users(id) on delete set null, used_at timestamptz
);
create table if not exists public.usage (
  user_id uuid not null references auth.users(id) on delete cascade, month date not null,
  scans integer not null default 0, lookups integer not null default 0, primary key (user_id, month)
);
create table if not exists public.app_usage (month date primary key, numista integer not null default 0);
-- The project's first account is the owner.
insert into public.members (user_id, name, role, scan_limit)
  select id, 'Esergo', 'owner', 100000 from auth.users where not exists (select 1 from public.members) order by created_at limit 1;

create or replace function private.is_member() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.members where user_id = (select auth.uid()) and not blocked) $$;
create or replace function private.is_owner() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.members where user_id = (select auth.uid()) and role = 'owner') $$;
create or replace function private.need_member() returns uuid language plpgsql stable security definer set search_path = '' as $$
  begin if not private.is_member() then raise exception 'Only members can do this.'; end if; return auth.uid(); end $$;
create or replace function private.need_owner() returns void language plpgsql stable security definer set search_path = '' as $$
  begin if not private.is_owner() then raise exception 'Only the owner can do this.'; end if; end $$;

-- Counting against a limit happens in one step, so two scans at once can't slip past it. A negative number gives back.
create or replace function public.use_quota(p_user uuid, p_kind text, p_n integer) returns boolean language plpgsql security definer set search_path = '' as $$
declare m date := date_trunc('month', now())::date; cap integer; ok boolean;
begin
  select case when p_kind = 'scans' then scan_limit when role = 'owner' then 100000 else 60 end into cap from public.members where user_id = p_user and not blocked;
  if cap is null or p_kind not in ('scans','lookups') then return false; end if;
  insert into public.usage (user_id, month) values (p_user, m) on conflict do nothing;
  if p_kind = 'scans' then update public.usage set scans = greatest(0, scans + p_n) where user_id = p_user and month = m and scans + p_n <= cap returning true into ok;
  else update public.usage set lookups = greatest(0, lookups + p_n) where user_id = p_user and month = m and lookups + p_n <= cap returning true into ok; end if;
  return coalesce(ok, false);
end $$;
create or replace function public.use_numista() returns boolean language plpgsql security definer set search_path = '' as $$
declare m date := date_trunc('month', now())::date; ok boolean;
begin
  insert into public.app_usage (month) values (m) on conflict do nothing;
  update public.app_usage set numista = numista + 1 where month = m and numista < 1950 returning true into ok;
  return coalesce(ok, false);
end $$;
create or replace function public.set_profile(p_name text, p_trader boolean) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.need_member();
  if exists (select 1 from public.members where lower(name) = lower(trim(p_name)) and user_id <> auth.uid()) then raise exception 'That name is taken.'; end if;
  update public.members set name = trim(p_name), trader = p_trader where user_id = auth.uid();
exception when check_violation then raise exception 'Use 3 to 30 letters or numbers.';
end $$;
create or replace function public.make_invite() returns text language plpgsql security definer set search_path = '' as $$
declare a text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; c text := ''; b bytea := extensions.gen_random_bytes(10);
begin
  perform private.need_owner();
  if (select count(*) from public.members where role = 'tester') + (select count(*) from public.invites where used_by is null and used_at is null) >= 20 then raise exception 'All 20 test places are taken or invited.'; end if;
  for i in 0..9 loop c := c || substr(a, get_byte(b, i) % length(a) + 1, 1); end loop;
  insert into public.invites (code) values (c); return c;
end $$;
create or replace function public.list_invites() returns table (code text, name text) language plpgsql stable security definer set search_path = '' as $$
begin perform private.need_owner(); return query select i.code, m.name from public.invites i left join public.members m on m.user_id = i.used_by where i.used_at is null or m.name is not null order by i.created_at; end $$;
-- Used only by the "members" function, right after it has created the account.
create or replace function public.claim_invite(p_code text, p_user uuid, p_name text) returns boolean language plpgsql security definer set search_path = '' as $$
declare ok text;
begin
  update public.invites set used_by = p_user, used_at = now() where code = p_code and used_at is null returning code into ok;
  if ok is null then return false; end if;
  insert into public.members (user_id, name) values (p_user, trim(p_name)); return true;
end $$;

-- ---------- coins: two small additions ----------
create or replace function public.coin_key(n integer, country text, denomination text, y integer) returns text language sql immutable set search_path = '' as $$
  select case when n > 0 then 'n' || n else 'c' || trim(both '-' from regexp_replace(lower(coalesce(country, '') || '-' || coalesce(denomination, '')), '[^a-z0-9]+', '-', 'g')) end || '-' || coalesce(y::text, 'x') $$;
alter table public.coins add column if not exists coin_key text generated always as (public.coin_key(numista_type_id, country, denomination, year)) stored;
alter table public.coins add column if not exists sold_at timestamptz;
alter table public.coins drop constraint if exists coins_value_source_check;
alter table public.coins add constraint coins_value_source_check check (value_source in ('numista','face','manual','estimate','metal','market'));
drop policy if exists "own coins" on public.coins;
create policy "own coins" on public.coins for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id and (select private.is_member()));
drop policy if exists "own coin photos" on storage.objects;
create policy "own coin photos" on storage.objects for all to authenticated
  using (bucket_id = 'coins' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'coins' and (storage.foldername(name))[1] = (select auth.uid())::text and (select private.is_member()));

create table if not exists public.metal_days (metal text not null check (metal in ('gold','silver')), day date not null, eur_g numeric not null check (eur_g > 0), primary key (metal, day));

-- ---------- the market ----------
create table if not exists public.market_coins (
  key text primary key, name text not null, country text, denomination text, year integer, metal text, numista_type_id integer, created_at timestamptz not null default now()
);
create table if not exists public.listings (
  id uuid primary key, seller uuid not null references public.members(user_id) on delete cascade, coin_id uuid references public.coins(id) on delete set null,
  coin_key text not null references public.market_coins(key), grade text, price_eur numeric(10,2) not null check (price_eur between 0.10 and 100000),
  note text not null default '' check (length(note) <= 500), ships text not null default 'post' check (ships in ('post','meet','both')),
  front_path text not null, back_path text not null, status text not null default 'active' check (status in ('active','reserved','sold','withdrawn','hidden')), created_at timestamptz not null default now()
);
create index if not exists listings_open on public.listings (status, created_at desc);
create index if not exists listings_key on public.listings (coin_key);
create index if not exists listings_seller on public.listings (seller);
create index if not exists listings_coin on public.listings (coin_id);
create table if not exists public.offers (
  id uuid primary key default gen_random_uuid(), listing_id uuid not null references public.listings(id) on delete cascade, buyer uuid not null references public.members(user_id) on delete cascade,
  eur numeric(10,2) not null check (eur between 0.10 and 100000), status text not null default 'open' check (status in ('open','accepted','declined','withdrawn','expired')), created_at timestamptz not null default now()
);
create unique index if not exists offers_one on public.offers (listing_id, buyer) where status = 'open';
create index if not exists offers_buyer on public.offers (buyer);
create table if not exists public.deals (
  id uuid primary key default gen_random_uuid(), listing_id uuid not null references public.listings(id) on delete cascade, buyer uuid not null references public.members(user_id) on delete cascade, seller uuid not null references public.members(user_id) on delete cascade,
  eur numeric(10,2) not null, status text not null default 'agreed' check (status in ('agreed','paid','sent','done','cancelled')), created_at timestamptz not null default now(), changed_at timestamptz not null default now(), check (buyer <> seller)
);
create unique index if not exists deals_one on public.deals (listing_id) where status <> 'cancelled';
create index if not exists deals_buyer on public.deals (buyer);
create index if not exists deals_seller on public.deals (seller);
create table if not exists public.messages (
  id bigint generated always as identity primary key, deal_id uuid not null references public.deals(id) on delete cascade, sender uuid not null references public.members(user_id) on delete cascade,
  text text not null check (length(text) between 1 and 1000), created_at timestamptz not null default now()
);
create index if not exists messages_deal on public.messages (deal_id, id);
create index if not exists messages_sender on public.messages (sender);
-- One line per finished sale. No names: only what was paid, when and in which condition.
create table if not exists public.sales (id bigint generated always as identity primary key, coin_key text not null references public.market_coins(key), day date not null default current_date, eur numeric(10,2) not null, grade text);
create index if not exists sales_key on public.sales (coin_key, id);
create table if not exists public.reports (
  id bigint generated always as identity primary key, listing_id uuid not null references public.listings(id) on delete cascade, reporter uuid references public.members(user_id) on delete set null,
  reason text not null check (length(reason) between 3 and 500), created_at timestamptz not null default now(), closed_at timestamptz
);
create index if not exists reports_listing on public.reports (listing_id);
create index if not exists reports_reporter on public.reports (reporter);
create table if not exists public.watches (user_id uuid not null default auth.uid() references public.members(user_id) on delete cascade, coin_key text not null references public.market_coins(key) on delete cascade, primary key (user_id, coin_key));
create index if not exists watches_key on public.watches (coin_key);

do $$ declare t text; begin
  foreach t in array array['members','invites','usage','app_usage','metal_days','market_coins','listings','offers','deals','messages','sales','reports','watches'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;
end $$;
grant select (user_id, name, trader, joined_at) on public.members to authenticated;
grant select on public.metal_days, public.market_coins, public.listings, public.offers, public.deals, public.messages, public.sales to authenticated;
grant select, insert, delete on public.watches to authenticated;
drop policy if exists "members see members" on public.members; create policy "members see members" on public.members for select to authenticated using ((select private.is_member()));
drop policy if exists "members read" on public.metal_days; create policy "members read" on public.metal_days for select to authenticated using ((select private.is_member()));
drop policy if exists "members read" on public.market_coins; create policy "members read" on public.market_coins for select to authenticated using ((select private.is_member()));
drop policy if exists "members read" on public.sales; create policy "members read" on public.sales for select to authenticated using ((select private.is_member()));
drop policy if exists "open listings" on public.listings; create policy "open listings" on public.listings for select to authenticated using ((select private.is_member()) and (status in ('active','reserved') or seller = (select auth.uid())
  or exists (select 1 from public.deals d where d.listing_id = listings.id and d.buyer = (select auth.uid()))));
drop policy if exists "my offers" on public.offers; create policy "my offers" on public.offers for select to authenticated using (buyer = (select auth.uid()) or exists (select 1 from public.listings l where l.id = listing_id and l.seller = (select auth.uid())));
drop policy if exists "my deals" on public.deals; create policy "my deals" on public.deals for select to authenticated using ((select auth.uid()) in (buyer, seller));
drop policy if exists "my messages" on public.messages; create policy "my messages" on public.messages for select to authenticated using (exists (select 1 from public.deals d where d.id = deal_id and (select auth.uid()) in (d.buyer, d.seller)));
drop policy if exists "my watches" on public.watches; create policy "my watches" on public.watches for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()) and (select private.is_member()));

-- Photos of coins for sale: members can look, only the seller can add or remove.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('market', 'market', false, 2097152, array['image/jpeg'])
  on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists "members see market photos" on storage.objects; create policy "members see market photos" on storage.objects for select to authenticated using (bucket_id = 'market' and (select private.is_member()));
drop policy if exists "sellers add market photos" on storage.objects; create policy "sellers add market photos" on storage.objects for insert to authenticated with check (bucket_id = 'market' and (storage.foldername(name))[1] = (select auth.uid())::text and (select private.is_member()));

create or replace function public.market_list(p_id uuid, p_coin uuid, p_price numeric, p_note text, p_ships text) returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := private.need_member(); c public.coins; f text := me || '/' || p_id || '-front.jpg'; b text := me || '/' || p_id || '-back.jpg';
begin
  select * into c from public.coins where id = p_coin and user_id = me and sold_at is null for update;
  if c.id is null then raise exception 'That coin isn''t in your collection.'; end if;
  if p_price is null or p_price < 0.10 or p_price > 100000 then raise exception 'Ask between €0.10 and €100,000.'; end if;
  if (select count(*) from public.listings where coin_id = p_coin and status in ('active','reserved')) >= c.quantity then raise exception 'This coin is already for sale.'; end if;
  if (select count(*) from public.listings where seller = me and status = 'active') >= 100 then raise exception 'You can have 100 coins for sale at once.'; end if;
  if (select count(*) from storage.objects where bucket_id = 'market' and name in (f, b)) <> 2 then raise exception 'Both photos are needed.'; end if;
  insert into public.market_coins (key, name, country, denomination, year, metal, numista_type_id)
    values (c.coin_key, left(coalesce(nullif(case when c.details ? 'obverse' then c.denomination else c.title end, ''), 'Coin'), 120), left(c.country, 80), left(c.denomination, 80), c.year, case when c.details ? 'obverse' then null else left(c.metal, 80) end, c.numista_type_id) on conflict (key) do nothing;
  insert into public.listings (id, seller, coin_id, coin_key, grade, price_eur, note, ships, front_path, back_path) values (p_id, me, p_coin, c.coin_key, c.grade, round(p_price, 2), left(coalesce(p_note, ''), 500), p_ships, f, b);
end $$;
create or replace function public.market_change(p_id uuid, p_price numeric) returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := private.need_member(); -- no price takes it off the market
begin
  if p_price is null then update public.listings set status = 'withdrawn' where id = p_id and seller = me and status = 'active';
  else update public.listings set price_eur = round(p_price, 2) where id = p_id and seller = me and status = 'active'; end if;
  if not found then raise exception 'This coin can''t be changed any more.'; end if;
  if p_price is null then update public.offers set status = 'declined' where listing_id = p_id and status = 'open'; end if;
end $$;
create or replace function private.agree(p_listing uuid, p_buyer uuid, p_eur numeric) returns uuid language plpgsql security definer set search_path = '' as $$
declare s uuid; d uuid;
begin
  update public.listings set status = 'reserved' where id = p_listing and status = 'active' returning seller into s;
  if s is null then raise exception 'This coin was just sold or taken off the market.'; end if;
  insert into public.deals (listing_id, buyer, seller, eur) values (p_listing, p_buyer, s, p_eur) returning id into d;
  update public.offers set status = 'declined' where listing_id = p_listing and status = 'open'; return d;
end $$;
create or replace function public.market_buy(p_id uuid, p_price numeric) returns uuid language plpgsql security definer set search_path = '' as $$
declare me uuid := private.need_member(); l public.listings;
begin
  select * into l from public.listings where id = p_id for update;
  if l.id is null or l.status <> 'active' then raise exception 'This coin was just sold or taken off the market.'; end if;
  if l.seller = me then raise exception 'This is your own coin.'; end if;
  if l.price_eur <> p_price then raise exception 'The price just changed to €%. Look again before you buy.', l.price_eur; end if;
  if (select count(*) from public.deals where buyer = me and status = 'agreed') >= 5 then raise exception 'Pay for or cancel your open purchases first.'; end if;
  return private.agree(p_id, me, l.price_eur);
end $$;
create or replace function public.market_offer(p_id uuid, p_eur numeric) returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := private.need_member(); l public.listings;
begin
  select * into l from public.listings where id = p_id and status = 'active';
  if l.id is null then raise exception 'This coin was just sold or taken off the market.'; end if;
  if l.seller = me then raise exception 'This is your own coin.'; end if;
  if p_eur is null or p_eur < 0.10 or p_eur >= l.price_eur then raise exception 'Offer less than the asking price, or buy it.'; end if;
  insert into public.offers (listing_id, buyer, eur) values (p_id, me, round(p_eur, 2)) on conflict (listing_id, buyer) where status = 'open' do update set eur = excluded.eur, created_at = now();
end $$;
create or replace function public.market_answer(p_offer uuid, p_yes boolean) returns uuid language plpgsql security definer set search_path = '' as $$
declare me uuid := private.need_member(); o public.offers; s uuid; d uuid;
begin
  select * into o from public.offers where id = p_offer and status = 'open' for update;
  select seller into s from public.listings where id = o.listing_id;
  if o.id is null or (s <> me and not (o.buyer = me and not p_yes)) then raise exception 'This offer is no longer open.'; end if;
  if p_yes then update public.offers set status = 'accepted' where id = p_offer; d := private.agree(o.listing_id, o.buyer, o.eur); return d; end if;
  update public.offers set status = case when o.buyer = me then 'withdrawn' else 'declined' end where id = p_offer; return null;
end $$;
-- agreed -> paid (buyer) -> sent (seller) -> done (buyer). A sale counts as a price only when the buyer has the coin.
create or replace function public.market_step(p_deal uuid, p_to text) returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := private.need_member(); d public.deals; l public.listings;
begin
  select * into d from public.deals where id = p_deal and me in (buyer, seller) for update;
  if d.id is null or not ((p_to = 'paid' and me = d.buyer and d.status = 'agreed') or (p_to = 'sent' and me = d.seller and d.status in ('agreed','paid'))
    or (p_to = 'done' and me = d.buyer and d.status in ('agreed','paid','sent')) or (p_to = 'cancelled' and (d.status = 'agreed' or (me = d.seller and d.status = 'paid')))) then raise exception 'That step isn''t possible now.'; end if;
  update public.deals set status = p_to, changed_at = now() where id = p_deal;
  select * into l from public.listings where id = d.listing_id;
  if p_to = 'cancelled' then update public.listings set status = 'active' where id = l.id and status = 'reserved'; end if;
  if p_to = 'done' then
    update public.listings set status = 'sold' where id = l.id;
    insert into public.sales (coin_key, eur, grade) values (l.coin_key, d.eur, l.grade);
    update public.coins set quantity = greatest(1, quantity - 1), sold_at = case when quantity <= 1 then now() end where id = l.coin_id;
  end if;
end $$;
create or replace function public.market_say(p_deal uuid, p_text text) returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := private.need_member();
begin
  if not exists (select 1 from public.deals where id = p_deal and me in (buyer, seller)) then raise exception 'This isn''t your deal.'; end if;
  if (select count(*) from public.messages where sender = me and created_at > now() - interval '1 minute') >= 15 then raise exception 'Wait a moment before you write again.'; end if;
  insert into public.messages (deal_id, sender, text) values (p_deal, me, trim(p_text));
exception when check_violation then raise exception 'Write up to 1,000 characters.';
end $$;
create or replace function public.market_report(p_id uuid, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := private.need_member();
begin
  if exists (select 1 from public.reports where listing_id = p_id and reporter = me and closed_at is null) then raise exception 'You already reported this. We''ll look at it.'; end if;
  insert into public.reports (listing_id, reporter, reason) values (p_id, me, trim(p_reason));
exception when check_violation then raise exception 'Say in a few words what is wrong.';
end $$;
create or replace function public.admin_reports() returns table (id bigint, listing_id uuid, reason text, coin text, seller text, status text) language plpgsql stable security definer set search_path = '' as $$
begin perform private.need_owner(); return query select r.id, r.listing_id, r.reason, c.name, m.name, l.status from public.reports r join public.listings l on l.id = r.listing_id join public.market_coins c on c.key = l.coin_key join public.members m on m.user_id = l.seller where r.closed_at is null order by r.id; end $$;
create or replace function public.admin_act(p_report bigint, p_do text) returns void language plpgsql security definer set search_path = '' as $$
declare l uuid; s uuid;
begin
  perform private.need_owner();
  select li.id, li.seller into l, s from public.reports r join public.listings li on li.id = r.listing_id where r.id = p_report;
  if p_do in ('hide','block') then update public.listings set status = 'hidden' where id = l and status in ('active','reserved'); end if;
  if p_do = 'block' then
    update public.members set blocked = true where user_id = s and role <> 'owner';
    update public.listings set status = 'hidden' where seller = s and status = 'active' and s not in (select user_id from public.members where role = 'owner');
  end if;
  update public.reports set closed_at = now() where id = p_report;
end $$;

create or replace function public.me() returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('name', m.name, 'role', m.role, 'trader', m.trader, 'blocked', m.blocked, 'scan_limit', m.scan_limit, 'scans', coalesce(u.scans, 0),
    'todo', (select count(*) from public.offers o join public.listings l on l.id = o.listing_id where l.seller = m.user_id and o.status = 'open' and l.status = 'active')
          + (select count(*) from public.deals d where (d.seller = m.user_id and d.status in ('agreed','paid')) or (d.buyer = m.user_id and d.status in ('agreed','sent'))))
  from public.members m left join public.usage u on u.user_id = m.user_id and u.month = date_trunc('month', now())::date where m.user_id = auth.uid() $$;

-- What a coin sells for: the middle of its last five sales, and how that moved since the five before the newest one.
create or replace function private.middle(p_key text, p_skip integer) returns numeric language sql stable security definer set search_path = '' as $$
  select round((percentile_cont(0.5) within group (order by eur))::numeric, 2) from (select eur from public.sales where coin_key = p_key order by id desc offset p_skip limit 5) s $$;
create or replace function public.market_board(p_q text default '') returns table (key text, name text, country text, year integer, metal text, numista_type_id integer, price numeric, before numeric, sales bigint, ask numeric, offered bigint, watched boolean) language sql stable security definer set search_path = '' as $$
  select c.key, c.name, c.country, c.year, c.metal, c.numista_type_id, private.middle(c.key, 0), private.middle(c.key, 1), (select count(*) from public.sales s where s.coin_key = c.key), l.ask, coalesce(l.n, 0), exists (select 1 from public.watches w where w.coin_key = c.key and w.user_id = auth.uid())
  from public.market_coins c left join lateral (select min(price_eur) ask, count(*) n from public.listings where coin_key = c.key and status = 'active') l on true
  where private.is_member() and (coalesce(trim(p_q), '') = '' or not exists (select 1 from unnest(string_to_array(lower(trim(left(p_q, 80))), ' ')) w where position(w in lower(concat_ws(' ', c.name, c.country, c.denomination, c.year, c.metal))) = 0))
    and (l.n > 0 or exists (select 1 from public.sales s where s.coin_key = c.key) or coalesce(trim(p_q), '') <> '')
  order by 9 desc, l.n desc nulls last, c.name limit 200 $$;
-- Nightly: forgotten deals and offers open up again.
create or replace function public.market_tidy() returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.offers set status = 'expired' where status = 'open' and created_at < now() - interval '7 days';
  with old as (update public.deals set status = 'cancelled', changed_at = now() where status = 'agreed' and created_at < now() - interval '14 days' returning listing_id)
    update public.listings set status = 'active' where id in (select listing_id from old) and status = 'reserved';
end $$;

-- Who may call what.
do $$ declare f record; begin
  for f in select p.oid::regprocedure sig, n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' or (n.nspname = 'public' and p.proname in
    ('use_quota','use_numista','me','set_profile','make_invite','list_invites','claim_invite','market_list','market_change','market_buy','market_offer','market_answer','market_step','market_say','market_report','admin_reports','admin_act','market_board','market_tidy')) loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.nspname = 'private' and f.proname not in ('agree') or f.nspname = 'public' and f.proname not in ('use_quota','use_numista','claim_invite','market_tidy') then execute format('grant execute on function %s to authenticated', f.sig); end if;
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;
