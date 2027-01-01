-- The Esergo Grade. Run after market.sql. Safe to run again.
-- 1. The owner answers fixed questions; the rules below turn the answers into a grade, always the same way.
-- 2. Other members grade the photos blind: no owner, no price, no earlier grade.
-- 3. Two blind looks that agree confirm it. The record gets a number that anyone can check, and is never rewritten by its owner.
create table if not exists public.grades (
  id uuid primary key default gen_random_uuid(),
  no text not null unique,
  user_id uuid references public.members(user_id) on delete set null,
  coin_id uuid references public.coins(id) on delete set null,
  coin_key text, name text not null, country text, year integer,
  answers jsonb not null, first_grade text not null, problems text[] not null default '{}',
  grade text not null, looks integer not null default 0, status text not null default 'draft' check (status in ('draft','open','confirmed','split')),
  created_at timestamptz not null default now(), closed_at timestamptz
);
create index if not exists grades_user on public.grades (user_id);
create index if not exists grades_coin on public.grades (coin_id);
create index if not exists grades_key on public.grades (coin_key);
create index if not exists grades_open on public.grades (status, created_at);
create table if not exists public.grade_looks (
  grade_id uuid not null references public.grades(id) on delete cascade, grader uuid references public.members(user_id) on delete set null,
  grade text, problems text[] not null default '{}', created_at timestamptz not null default now(), id bigint generated always as identity primary key, unique (grade_id, grader)
);
create index if not exists grade_looks_grader on public.grade_looks (grader);
alter table public.listings add column if not exists grade_id uuid references public.grades(id) on delete set null;
create index if not exists listings_grade on public.listings (grade_id);
alter table public.deals add column if not exists graded text check (graded in ('better','same','worse'));
alter table public.grades enable row level security; alter table public.grade_looks enable row level security;
revoke all on public.grades, public.grade_looks from anon, authenticated;
grant select on public.grades to authenticated;
grant select, insert, update, delete on public.grades, public.grade_looks to service_role;
drop policy if exists "my grades" on public.grades; create policy "my grades" on public.grades for select to authenticated using (user_id = (select auth.uid()));

-- Photos of graded coins are public, under a name that says nothing about the owner. They can be added once, never replaced.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('graded', 'graded', true, 2097152, array['image/jpeg'])
  on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists "add graded photos" on storage.objects; create policy "add graded photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'graded' and name ~ '^[0-9a-f-]{36}/(front|back)\.jpg$' and exists (select 1 from public.grades g where g.id::text = (storage.foldername(objects.name))[1] and g.user_id = (select auth.uid()) and g.status = 'draft'));

create or replace function private.step(g text) returns integer language sql immutable set search_path = '' as $$ select array_position(array['g','vg','f','vf','xf','au','unc'], g) $$;
create or replace function private.clean_problems(p text[]) returns text[] language sql immutable set search_path = '' as $$
  select coalesce(array_agg(distinct x order by x), '{}') from unnest(p) x where x in ('cleaned','scratched','rim','holed','corroded','bent','altered') $$;
/* The published rule. Detail left on each side: 1 outline only, 2 main shapes, 3 about half, 4 most, 5 nearly all, 6 all.
   The weaker side counts. Full detail is uncirculated only with no friction and full mint shine; otherwise about uncirculated;
   with clear friction or no shine left it stops at extremely fine. */
create or replace function public.grade_rule(a jsonb) returns text language plpgsql immutable set search_path = '' as $$
declare d integer; f text := a->>'friction'; s text := a->>'shine';
begin
  d := least((a->>'front')::integer, (a->>'back')::integer);
  if d is null or d not between 1 and 6 or (a->>'front')::integer not between 1 and 6 or (a->>'back')::integer not between 1 and 6 or coalesce(f, '') not in ('none','slight','clear') or coalesce(s, '') not in ('full','part','none') then raise exception 'Answer every question first.'; end if;
  if d < 6 then return (array['g','vg','f','vf','xf'])[d]; end if;
  if f = 'clear' or s = 'none' then return 'xf'; end if;
  return case when f = 'none' and s = 'full' then 'unc' else 'au' end;
exception when invalid_text_representation then raise exception 'Answer every question first.';
end $$;

create or replace function public.grade_start(p_coin uuid, p_answers jsonb, p_problems text[]) returns jsonb language plpgsql security definer set search_path = '' as $$
declare me uuid := private.need_member(); c public.coins; g text := public.grade_rule(p_answers); a text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; n text := ''; b bytea := extensions.gen_random_bytes(8); i uuid;
begin
  select * into c from public.coins where id = p_coin and user_id = me and sold_at is null;
  if c.id is null then raise exception 'That coin isn''t in your collection.'; end if;
  if (select count(*) from public.grades where user_id = me and created_at > now() - interval '1 day') >= 40 then raise exception 'You can grade 40 coins a day.'; end if;
  if exists (select 1 from public.listings where coin_id = p_coin and status in ('active','reserved')) then raise exception 'Take the coin off the market before you grade it again.'; end if;
  for k in 0..7 loop n := n || substr(a, get_byte(b, k) % length(a) + 1, 1); end loop; n := left(n, 4) || '-' || right(n, 4);
  insert into public.grades (no, user_id, coin_id, coin_key, name, country, year, answers, first_grade, problems, grade)
    values (n, me, p_coin, c.coin_key, left(coalesce(nullif(case when c.details ? 'obverse' then c.denomination else c.title end, ''), nullif(c.denomination, ''), 'Coin'), 120), left(c.country, 80), c.year,
      jsonb_build_object('front', p_answers->'front', 'back', p_answers->'back', 'friction', p_answers->'friction', 'shine', p_answers->'shine', 'magnifier', coalesce((p_answers->>'magnifier') = 'true', false)), g, private.clean_problems(p_problems), g) returning id into i;
  return jsonb_build_object('id', i, 'no', n, 'grade', g);
end $$;
create or replace function public.grade_open(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := private.need_member(); g public.grades;
begin
  select * into g from public.grades where id = p_id and user_id = me and status = 'draft';
  if g.id is null or (select count(*) from storage.objects where bucket_id = 'graded' and name in (p_id || '/front.jpg', p_id || '/back.jpg')) <> 2 then raise exception 'Both photos are needed.'; end if;
  update public.grades set status = 'open' where id = p_id;
  update public.coins set grade = g.grade, grade_notes = '', grade_confidence = null where id = g.coin_id and user_id = me;
end $$;

-- The next coin for a blind look. Says what the coin is, never whose it is, what it costs or what others thought.
create or replace function public.grade_queue() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare me uuid := private.need_member(); g public.grades;
begin
  select * into g from public.grades x where x.status = 'open' and x.user_id is distinct from me and not exists (select 1 from public.grade_looks l where l.grade_id = x.id and l.grader = me)
    and not exists (select 1 from public.listings li left join public.offers o on o.listing_id = li.id left join public.deals d on d.listing_id = li.id where li.grade_id = x.id and me in (o.buyer, d.buyer, d.seller))
    order by x.looks desc, x.created_at limit 1;
  return case when g.id is null then null else jsonb_build_object('id', g.id, 'name', g.name, 'country', g.country, 'year', g.year) end;
end $$;
/* Two looks close the record when they and the first grade lie within one step. If not, more looks come in, up to five.
   The middle value becomes the grade. Still no agreement after five: "split", and the record says so. No grade means: the photos don't show it. */
create or replace function public.grade_look(p_id uuid, p_grade text, p_problems text[]) returns jsonb language plpgsql security definer set search_path = '' as $$
declare me uuid := private.need_member(); g public.grades; v integer[]; n integer; m integer; near integer; st text; pr text[];
begin
  select * into g from public.grades where id = p_id for update;
  if g.id is null or g.status <> 'open' then raise exception 'This coin no longer needs a look.'; end if;
  if g.user_id = me or exists (select 1 from public.listings li left join public.offers o on o.listing_id = li.id left join public.deals d on d.listing_id = li.id where li.grade_id = p_id and me in (o.buyer, d.buyer, d.seller)) then raise exception 'You can''t grade a coin you own or want to buy.'; end if;
  if p_grade is not null and private.step(p_grade) is null then raise exception 'Pick a grade.'; end if;
  insert into public.grade_looks (grade_id, grader, grade, problems) values (p_id, me, p_grade, private.clean_problems(p_problems)) on conflict do nothing;
  if not found then raise exception 'You already looked at this coin.'; end if;
  select array_agg(private.step(l.grade) order by private.step(l.grade)) into v from public.grade_looks l where l.grade_id = p_id and l.grade is not null;
  n := coalesce(array_length(v, 1), 0); st := 'open'; m := private.step(g.first_grade);
  if n >= 2 then
    select array_agg(x order by x) into v from unnest(v || private.step(g.first_grade)) x;
    m := v[(array_length(v, 1) + 1) / 2]; -- with an even number the lower of the two middle values: never the kinder one
    select count(*) into near from unnest(v) x where abs(x - m) <= 1;
    if v[array_length(v, 1)] - v[1] <= 1 or (n >= 3 and near >= array_length(v, 1) - 1) then st := 'confirmed'; elsif n >= 5 then st := 'split'; end if;
  end if;
  select private.clean_problems(g.problems || coalesce((select array_agg(x) from (select x from public.grade_looks l, unnest(l.problems) x where l.grade_id = p_id group by x having count(*) >= 2) q), '{}')) into pr;
  update public.grades set looks = n, status = st, problems = case when st = 'open' then problems else pr end, grade = case when st = 'open' then grade else (array['g','vg','f','vf','xf','au','unc'])[m] end, closed_at = case when st = 'open' then null else now() end where id = p_id returning * into g;
  if st <> 'open' then
    update public.coins set grade = g.grade where id = g.coin_id and user_id = g.user_id;
    update public.listings set grade = g.grade where grade_id = p_id and status in ('active','reserved');
  end if;
  return jsonb_build_object('status', st, 'first', case when st = 'open' then null else g.first_grade end, 'grade', case when st = 'open' then null else g.grade end);
end $$;

-- The public record, for anyone who has the number. No names.
create or replace function public.grade_card(p_no text) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', g.id, 'no', g.no, 'name', g.name, 'country', g.country, 'year', g.year, 'grade', g.grade, 'first', g.first_grade, 'problems', g.problems, 'answers', g.answers, 'status', g.status, 'looks', g.looks, 'created_at', g.created_at, 'closed_at', g.closed_at,
    'spread', (select jsonb_agg(l.grade order by private.step(l.grade)) from public.grade_looks l where l.grade_id = g.id and l.grade is not null and g.status <> 'open'),
    'census', (select jsonb_build_object('graded', count(*), 'finer', count(*) filter (where private.step(o.grade) > private.step(g.grade))) from public.grades o where o.coin_key = g.coin_key and o.status = 'confirmed'),
    'newer', (select o.no from public.grades o where o.coin_id = g.coin_id and o.status <> 'draft' and o.created_at > g.created_at order by o.created_at desc limit 1))
  from public.grades g where g.no = upper(regexp_replace(left(p_no, 12), '^\s*([A-Za-z0-9]{4})-?([A-Za-z0-9]{4})\s*$', '\1-\2')) and g.status <> 'draft' $$;
-- How good the grades turn out to be, counted from buyers who had the coin in hand.
create or replace function public.grade_record() returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('confirmed', (select count(*) from public.grades where status = 'confirmed'), 'judged', count(*), 'same', count(*) filter (where d.graded = 'same'), 'better', count(*) filter (where d.graded = 'better'), 'worse', count(*) filter (where d.graded = 'worse'))
  from public.deals d join public.listings l on l.id = d.listing_id where d.graded is not null and l.grade_id is not null $$;
create or replace function public.market_judge(p_deal uuid, p_is text) returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := private.need_member();
begin
  update public.deals set graded = p_is where id = p_deal and buyer = me and status = 'done' and graded is null;
  if not found then raise exception 'You can judge a coin once, after you have received it.'; end if;
exception when check_violation then raise exception 'Choose one of the answers.';
end $$;
-- The record moves with the coin.
create or replace function public.grade_follow(p_deal uuid, p_coin uuid) returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := private.need_member(); g uuid;
begin
  select l.grade_id into g from public.deals d join public.listings l on l.id = d.listing_id where d.id = p_deal and d.buyer = me and d.status = 'done';
  if g is null or not exists (select 1 from public.coins where id = p_coin and user_id = me) then return; end if;
  update public.grades set user_id = me, coin_id = p_coin where id = g and user_id is distinct from me;
end $$;

-- Listing a coin: only a real record gives it an Esergo Grade, and only if the coin is still described the same way.
create or replace function public.market_list(p_id uuid, p_coin uuid, p_price numeric, p_note text, p_ships text) returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := private.need_member(); c public.coins; g public.grades; f text := me || '/' || p_id || '-front.jpg'; b text := me || '/' || p_id || '-back.jpg';
begin
  select * into c from public.coins where id = p_coin and user_id = me and sold_at is null for update;
  if c.id is null then raise exception 'That coin isn''t in your collection.'; end if;
  if p_price is null or p_price < 0.10 or p_price > 100000 then raise exception 'Ask between €0.10 and €100,000.'; end if;
  if (select count(*) from public.listings where coin_id = p_coin and status in ('active','reserved')) >= c.quantity then raise exception 'This coin is already for sale.'; end if;
  if (select count(*) from public.listings where seller = me and status = 'active') >= 100 then raise exception 'You can have 100 coins for sale at once.'; end if;
  if (select count(*) from storage.objects where bucket_id = 'market' and name in (f, b)) <> 2 then raise exception 'Both photos are needed.'; end if;
  select * into g from public.grades x where x.coin_id = p_coin and x.user_id = me and x.status <> 'draft' and x.coin_key = c.coin_key
    and not exists (select 1 from public.listings l where l.grade_id = x.id and l.status in ('active','reserved')) order by x.created_at desc limit 1;
  insert into public.market_coins (key, name, country, denomination, year, metal, numista_type_id)
    values (c.coin_key, left(coalesce(nullif(case when c.details ? 'obverse' then c.denomination else c.title end, ''), 'Coin'), 120), left(c.country, 80), left(c.denomination, 80), c.year, case when c.details ? 'obverse' then null else left(c.metal, 80) end, c.numista_type_id) on conflict (key) do nothing;
  insert into public.listings (id, seller, coin_id, coin_key, grade, grade_id, price_eur, note, ships, front_path, back_path) values (p_id, me, p_coin, c.coin_key, coalesce(g.grade, c.grade), g.id, round(p_price, 2), left(coalesce(p_note, ''), 500), p_ships, f, b);
end $$;
-- What others may know about the grade of a coin that is for sale.
create or replace function public.listing_grades(p_ids uuid[]) returns table (id uuid, no text, grade text, status text, problems text[]) language sql stable security definer set search_path = '' as $$
  select g.id, g.no, g.grade, g.status, g.problems from public.grades g where private.is_member() and g.id = any(p_ids[1:400]) and exists (select 1 from public.listings l where l.grade_id = g.id) $$;

do $$ declare f record; begin
  for f in select p.oid::regprocedure sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where (n.nspname = 'private' and p.proname in ('step','clean_problems')) or (n.nspname = 'public' and p.proname in
    ('grade_rule','grade_start','grade_open','grade_queue','grade_look','grade_card','grade_record','market_judge','grade_follow','market_list','listing_grades')) loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig); execute format('grant execute on function %s to authenticated, service_role', f.sig);
    if f.proname in ('grade_card','grade_record') then execute format('grant execute on function %s to anon', f.sig); end if;
  end loop;
end $$;
