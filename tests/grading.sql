-- The Esergo Grade, after tests/market.sql's helpers. Any line that isn't "ok" is a failure.
reset role; delete from auth.users where id <> :A;
insert into auth.users (id) values (:B), (:C), (:X), ('00000000-0000-0000-0000-000000000005'), ('00000000-0000-0000-0000-000000000006');
insert into public.members (user_id, name) values (:B, 'Bea2'), (:C, 'Carl2'), (:X, 'Dora'), ('00000000-0000-0000-0000-000000000005', 'Ed the 5th'), ('00000000-0000-0000-0000-000000000006', 'Finn');
set role authenticated; set t.uid = :B;
select t_ok(array(select public.grade_rule(a::jsonb) from unnest(array['{"front":4,"back":6,"friction":"none","shine":"full"}','{"front":6,"back":6,"friction":"none","shine":"full"}','{"front":6,"back":6,"friction":"slight","shine":"full"}','{"front":6,"back":6,"friction":"none","shine":"part"}','{"front":6,"back":6,"friction":"clear","shine":"full"}','{"front":1,"back":1,"friction":"clear","shine":"none"}']) a) = array['vf','unc','au','au','xf','g'], 'the published rule');
select t_fails('select public.grade_rule(''{"front":7,"back":6,"friction":"none","shine":"full"}'')', 'Answer every'); select t_fails('select public.grade_rule(''{"front":"x"}'')', 'Answer every');
insert into public.coins (id, title, country, denomination, year, numista_type_id) values ('30000000-0000-0000-0000-000000000001', '100 Lire', 'Italy', '100 Lire', 1979, 77);
select (public.grade_start('30000000-0000-0000-0000-000000000001', '{"front":4,"back":5,"friction":"clear","shine":"none"}', array['rim','<b>'])->>'id') as g \gset
select t_fails(format('select public.grade_open(%L)', :'g'), 'Both photos'); select t_fails('update public.grades set grade = ''unc''', 'permission denied'); select t_fails('insert into public.grade_looks (grade_id, grade) values (null, ''unc'')', 'permission denied'); select t_fails('select * from public.grade_looks', 'permission denied');
insert into storage.objects (bucket_id, name) values ('graded', :'g' || '/front.jpg'), ('graded', :'g' || '/back.jpg');
set t.uid = :C; select t_fails(format('insert into storage.objects (bucket_id, name) values (''graded'', %L)', :'g' || '/front.jpg'), 'row-level security');
select t_ok(public.grade_queue() is null, 'a draft is not shown');
set t.uid = :B; select public.grade_open(:'g') \g /dev/null
select t_fails(format('insert into storage.objects (bucket_id, name) values (''graded'', %L)', :'g' || '/front.jpg'), 'row-level security');
select t_ok(public.grade_queue() is null, 'nobody grades his own coin'); select t_fails(format('select public.grade_look(%L, ''unc'', null)', :'g'), 'own or want'); select t_ok((select grade = 'vf' from public.coins), 'the coin carries its grade'); select no from public.grades \gset
insert into storage.objects (bucket_id, name) values ('market', '00000000-0000-0000-0000-000000000002/10000000-0000-0000-0000-000000000009-front.jpg'), ('market', '00000000-0000-0000-0000-000000000002/10000000-0000-0000-0000-000000000009-back.jpg');
select public.market_list('10000000-0000-0000-0000-000000000009', '30000000-0000-0000-0000-000000000001', 9, '', 'post') \g /dev/null
set t.uid = :C; select t_ok(public.grade_queue()->>'name' = '100 Lire' and not public.grade_queue() ?| array['user_id','grade','first','price'], 'a blind look stays blind'); select t_ok((select count(*) from public.grades) = 0 and (select count(*) from public.listing_grades(array[:'g'::uuid])) = 1, 'records are read through the card only');
select public.grade_look(:'g', 'f', array['rim','cleaned']) \g /dev/null
select t_fails(format('select public.grade_look(%L, ''f'', null)', :'g'), 'already looked'); select t_ok(public.grade_card(:'no')->>'status' = 'open' and public.grade_card(:'no')->'spread' = 'null'::jsonb, 'one look is not enough, and is not shown');
set t.uid = :X; select public.market_offer('10000000-0000-0000-0000-000000000009', 5) \g /dev/null
select t_ok(public.grade_queue() is null, 'a possible buyer is not asked'); select t_fails(format('select public.grade_look(%L, ''g'', null)', :'g'), 'own or want');
set t.uid = '00000000-0000-0000-0000-000000000005'; select t_ok(public.grade_look(:'g', 'vf', array['cleaned'])->>'status' = 'confirmed', 'two looks within one step confirm');
select t_fails(format('select public.grade_look(%L, ''g'', null)', :'g'), 'no longer needs');
reset role; set role anon; set t.uid = ''; select t_ok(public.grade_card(lower(replace(:'no', '-', '')))->>'grade' = 'vf' and public.grade_card(:'no')->'problems' = '["cleaned", "rim"]' and not public.grade_card(:'no') ? 'user_id', 'anyone can check the number'); select t_ok(public.grade_card('AAAA-AAAA') is null, 'unknown number'); select t_fails('select public.grade_queue()', 'permission denied');
set role authenticated; set t.uid = :C; select public.market_buy('10000000-0000-0000-0000-000000000009', 9) as d \gset
select t_fails(format('select public.market_judge(%L, ''same'')', :'d'), 'once, after'); select public.market_step(:'d', 'done') \g /dev/null
select public.market_judge(:'d', 'worse') \g /dev/null
select t_fails(format('select public.market_judge(%L, ''same'')', :'d'), 'once, after'); insert into public.coins (id, title) values ('30000000-0000-0000-0000-000000000002', 'x'); select public.grade_follow(:'d', '30000000-0000-0000-0000-000000000002') \g /dev/null
select t_ok((select count(*) from public.grades) = 1 and (public.grade_record()->>'worse')::int = 1, 'the record follows the coin, and a bad verdict counts');
-- disagreement
set t.uid = :B; insert into public.coins (id, title, year) values ('30000000-0000-0000-0000-000000000003', 'Odd', 1900); select public.grade_start('30000000-0000-0000-0000-000000000003', '{"front":6,"back":6,"friction":"none","shine":"full"}', null)->>'id' as h \gset
insert into storage.objects (bucket_id, name) values ('graded', :'h' || '/front.jpg'), ('graded', :'h' || '/back.jpg'); select public.grade_open(:'h') \g /dev/null
set t.uid = :C; select public.grade_look(:'h', 'f', null) \g /dev/null
set t.uid = :X; select t_ok(public.grade_look(:'h', 'f', null)->>'status' = 'open', 'an owner who flatters needs more looks');
set t.uid = '00000000-0000-0000-0000-000000000005'; select public.grade_look(:'h', null, null) \g /dev/null
set t.uid = '00000000-0000-0000-0000-000000000006'; select t_ok(public.grade_look(:'h', 'vf', null) @> '{"status":"confirmed","grade":"f","first":"unc"}', 'the middle of the looks wins over the owner');
reset role;
