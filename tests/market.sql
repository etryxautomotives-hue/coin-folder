-- Database rules of the market, on a local Postgres (stub, schema.sql, market.sql first). Any line that isn't "ok" is a failure.
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
\pset format unaligned
create function public.t_fails(q text, want text) returns text language plpgsql as $$ begin execute q; return 'NOT REFUSED: ' || q; exception when others then return case when sqlerrm like '%' || want || '%' then 'ok' else 'WRONG REASON for ' || q || ': ' || sqlerrm end; end $$;
create function public.t_ok(b boolean, what text) returns text language sql as $$ select case when b then 'ok' else 'FAILED: ' || what end $$;
grant execute on function public.t_fails, public.t_ok to authenticated, anon;
\set A '''00000000-0000-0000-0000-000000000001'''
\set B '''00000000-0000-0000-0000-000000000002'''
\set C '''00000000-0000-0000-0000-000000000003'''
\set X '''00000000-0000-0000-0000-000000000004'''
\set L '''10000000-0000-0000-0000-000000000001'''
select t_ok((select role from public.members where user_id = :A) = 'owner', 'first account owns it');
set role authenticated; set t.uid = :A;
select public.make_invite() as c1 \gset
select public.make_invite() as c2 \gset
reset role;
select t_ok(public.claim_invite(:'c1', :B, 'Bea') and public.claim_invite(:'c2', :C, 'Carl'), 'invites work');
select t_ok(not public.claim_invite(:'c1', :X, 'Xan'), 'an invite works once');
select t_ok(public.use_quota(:B, 'scans', 25) and not public.use_quota(:B, 'scans', 1) and public.use_quota(:B, 'scans', -1) and public.use_quota(:B, 'scans', 1), 'scan limit');
select t_ok(not public.use_quota(:X, 'scans', 1), 'no scans for outsiders');
set role authenticated;
-- an account without an invitation
set t.uid = :X;
select t_fails('select public.market_buy(''10000000-0000-0000-0000-000000000001'', 1)', 'Only members');
select t_fails('insert into public.coins (title) values (''x'')', 'row-level security');
select t_fails('select public.make_invite()', 'Only the owner'); select t_fails('select * from public.admin_reports()', 'Only the owner');
select t_ok((select count(*) from public.members) = 0 and (select count(*) from public.market_board('')) = 0, 'outsiders see nothing');
-- Bea sells
set t.uid = :B;
select t_fails('select public.use_quota(''00000000-0000-0000-0000-000000000002'', ''scans'', -25)', 'permission denied'); select t_fails('select public.claim_invite(''a'', null, ''b'')', 'permission denied');
select t_fails('update public.members set role = ''owner''', 'permission denied'); select t_fails('select scan_limit from public.members', 'permission denied'); select t_fails('select * from public.invites', 'permission denied'); select t_fails('select public.make_invite()', 'Only the owner');
insert into public.coins (id, title, country, denomination, year, grade, quantity, numista_type_id) values ('20000000-0000-0000-0000-000000000001', '100 Lire', 'Italy', '100 Lire', 1979, 'vf', 1, 77);
select t_fails('insert into public.coins (user_id, title) values (''00000000-0000-0000-0000-000000000001'', ''x'')', 'row-level security');
select t_fails('select public.market_list(''10000000-0000-0000-0000-000000000001'', ''20000000-0000-0000-0000-000000000001'', 4, '''', ''post'')', 'Both photos');
insert into storage.objects (bucket_id, name) values ('market', '00000000-0000-0000-0000-000000000002/10000000-0000-0000-0000-000000000001-front.jpg'), ('market', '00000000-0000-0000-0000-000000000002/10000000-0000-0000-0000-000000000001-back.jpg');
select t_fails('insert into storage.objects (bucket_id, name) values (''market'', ''00000000-0000-0000-0000-000000000001/x.jpg'')', 'row-level security');
select public.market_list(:L, '20000000-0000-0000-0000-000000000001', 4, 'Nice', 'post') \g /dev/null
select t_fails('select public.market_list(''10000000-0000-0000-0000-000000000002'', ''20000000-0000-0000-0000-000000000001'', 4, '''', ''post'')', 'already for sale');
select t_fails('insert into public.sales (coin_key, eur) values (''n77-1979'', 9999)', 'permission denied'); select t_fails('update public.listings set price_eur = 1', 'permission denied');
select t_fails('select public.market_buy(''10000000-0000-0000-0000-000000000001'', 4)', 'your own coin');
-- Carl offers and buys
set t.uid = :C;
select t_ok((select count(*) from public.listings) = 1 and (select ask from public.market_board('lire ital')) = 4 and (select count(*) from public.market_board('franc')) = 0, 'Carl finds it');
select t_ok((select count(*) from public.coins) = 0, 'Carl can''t see Bea''s collection');
select t_fails('select public.market_list(''10000000-0000-0000-0000-000000000003'', ''20000000-0000-0000-0000-000000000001'', 4, '''', ''post'')', 'isn''t in your collection');
select t_fails('select public.market_change(''10000000-0000-0000-0000-000000000001'', 1)', 'can''t be changed'); select t_fails('select public.market_offer(''10000000-0000-0000-0000-000000000001'', 4)', 'less than the asking');
select public.market_offer(:L, 2) \g /dev/null
select public.market_offer(:L, 3) \g /dev/null
select t_ok((select count(*) = 1 and max(eur) = 3 from public.offers), 'a new offer replaces the old one');
select id as o from public.offers \gset
select t_fails(format('select public.market_answer(%L, true)', :'o'), 'no longer open');
select t_fails('select public.market_buy(''10000000-0000-0000-0000-000000000001'', 2)', 'price just changed');
set t.uid = :A; select t_ok((select count(*) from public.offers) = 0, 'others can''t see offers');
set t.uid = :B; select t_ok((public.me()->>'todo')::int = 1, 'Bea has something to answer');
select public.market_answer(:'o', true) as d \gset
set t.uid = :A; select t_ok((select count(*) from public.deals) = 0 and (select count(*) from public.messages) = 0, 'deals are private');
select t_fails('select public.market_buy(''10000000-0000-0000-0000-000000000001'', 4)', 'just sold'); select t_fails(format('select public.market_say(%L, ''hi'')', :'d'), 'isn''t your deal'); select t_fails(format('select public.market_step(%L, ''done'')', :'d'), 'isn''t possible');
set t.uid = :B; select t_fails(format('select public.market_step(%L, ''paid'')', :'d'), 'isn''t possible'); select t_fails(format('select public.market_step(%L, ''done'')', :'d'), 'isn''t possible');
set t.uid = :C; select public.market_say(:'d', 'Hello') \g /dev/null
select public.market_step(:'d', 'paid') \g /dev/null
select t_fails(format('select public.market_step(%L, ''cancelled'')', :'d'), 'isn''t possible');
set t.uid = :B; select t_ok((select text from public.messages) = 'Hello', 'Bea reads it'); select public.market_step(:'d', 'sent') \g /dev/null
select t_ok((select count(*) from public.sales) = 0, 'no price before the coin has arrived');
set t.uid = :C; select public.market_step(:'d', 'done') \g /dev/null
select t_ok((select price = 3 and sales = 1 and before is null and ask is null from public.market_board('')), 'the sale sets the price');
select t_fails(format('select public.market_step(%L, ''done'')', :'d'), 'isn''t possible'); select t_ok((select count(*) from public.listings) = 1, 'the buyer keeps seeing what he bought');
set t.uid = :B; select t_ok((select sold_at is not null from public.coins), 'the coin left Bea''s collection');
-- reports
set t.uid = :C; select public.market_report(:L, 'Looks fake') \g /dev/null
select t_fails('select public.market_report(''10000000-0000-0000-0000-000000000001'', ''again'')', 'already reported'); select t_fails('select public.admin_act(1, ''block'')', 'Only the owner'); select t_fails('select * from public.reports', 'permission denied');
set t.uid = :A; select public.admin_act((select id from public.admin_reports()), 'block') \g /dev/null
set t.uid = :B; select t_fails('select public.market_say(''10000000-0000-0000-0000-000000000001'', ''x'')', 'Only members'); select t_ok((select count(*) from public.coins) = 1, 'a blocked member still has the collection');
reset role; set role anon; select t_fails('select * from public.market_board('''')', 'permission denied'); select t_fails('select * from public.members', 'permission denied'); select t_fails('select public.me()', 'permission denied');
reset role;
select t_fails(format('insert into public.invites (code) select %L', :'c1'), 'duplicate'); select public.market_tidy() \g /dev/null
delete from auth.users where id = :B; select t_ok((select count(*) from public.sales) = 1 and (select count(*) from public.coins) = 0, 'a deleted account leaves only the anonymous price');
