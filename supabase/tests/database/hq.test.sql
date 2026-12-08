-- Startup HQ database tests: row-level security, ownership across records, task status sync, soft-delete cascade,
-- history, overview/search privacy and account deletion.
begin;
create extension if not exists pgtap with schema extensions;
select plan(48);

insert into auth.users (id, email, aud, role) values
  ('55555555-5555-5555-5555-555555555555', 'ha@test.dev', 'authenticated', 'authenticated'),
  ('66666666-6666-6666-6666-666666666666', 'hb@test.dev', 'authenticated', 'authenticated');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"55555555-5555-5555-5555-555555555555","role":"authenticated"}', true);

insert into public.hq_startups (id, name) values
  ('a0000000-0000-0000-0000-000000000001', 'Alpha'),
  ('a0000000-0000-0000-0000-000000000002', 'Beta');
select results_eq($$ select stage, status, version from public.hq_startups where name = 'Alpha' $$,
  $$ values ('idea', 'not_started', 1) $$, 'a new startup is an idea, not started');
select throws_ok($$ insert into public.hq_startups (name, website) values ('Bad', 'javascript:alert(1)') $$, '23514', null, 'only http(s) links');
select throws_ok($$ insert into public.hq_startups (name, github_links) values ('Bad', '{https://x.dev,ftp://y}') $$, '23514', null, 'every repository link must be http(s)');

insert into public.hq_projects (id, startup_id, name) values
  ('b0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Alpha MVP'),
  ('b0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000002', 'Beta MVP');
select throws_ok($$ insert into public.hq_milestones (startup_id, project_id, title) values ('a0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002', 'x') $$,
  '42501', null, 'a milestone cannot point at another startup''s project');
select throws_ok($$ update public.hq_projects set startup_id = 'a0000000-0000-0000-0000-000000000002' where id = 'b0000000-0000-0000-0000-000000000001' $$,
  '23514', null, 'records do not move between startups');

-- Conversations take the customer's startup and keep "last spoke" up to date.
insert into public.hq_customers (id, startup_id, name, next_follow_up_on) values
  ('c0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Asha', '2026-12-01');
insert into public.hq_interactions (id, customer_id, startup_id, summary, happened_at) values
  ('c1000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002', 'Wants a demo', '2026-12-05T10:00:00Z');
select is((select startup_id from public.hq_interactions where id = 'c1000000-0000-0000-0000-000000000001'),
  'a0000000-0000-0000-0000-000000000001'::uuid, 'a conversation belongs to its customer''s startup whatever was sent');
select is((select last_interaction_at from public.hq_customers where id = 'c0000000-0000-0000-0000-000000000001'),
  '2026-12-05T10:00:00Z'::timestamptz, 'last conversation time is kept on the customer');

select is((select version from public.hq_customers where id = 'c0000000-0000-0000-0000-000000000001'), 1,
  'logging a conversation keeps the customer''s version, so an open form can still be saved');

-- Tasks: status and the done tick stay in step, whichever side changes.
insert into public.planner_entries (id, kind, title, project_id) values
  ('d0000000-0000-0000-0000-000000000001', 'task', 'Build login', 'b0000000-0000-0000-0000-000000000001');
select results_eq($$ select startup_id, work_status from public.planner_entries where id = 'd0000000-0000-0000-0000-000000000001' $$,
  $$ values ('a0000000-0000-0000-0000-000000000001'::uuid, 'todo') $$, 'a project task joins the startup as To do');
update public.planner_entries set completed_at = now() where id = 'd0000000-0000-0000-0000-000000000001';
select is((select work_status from public.planner_entries where id = 'd0000000-0000-0000-0000-000000000001'), 'completed', 'ticking done (an older app) marks it Completed');
update public.planner_entries set completed_at = null where id = 'd0000000-0000-0000-0000-000000000001';
select is((select work_status from public.planner_entries where id = 'd0000000-0000-0000-0000-000000000001'), 'todo', 'unticking reopens it');
update public.planner_entries set work_status = 'cancelled' where id = 'd0000000-0000-0000-0000-000000000001';
select ok((select completed_at is not null from public.planner_entries where id = 'd0000000-0000-0000-0000-000000000001'), 'cancelled closes the task');
update public.planner_entries set work_status = 'blocked' where id = 'd0000000-0000-0000-0000-000000000001';
select ok((select completed_at is null from public.planner_entries where id = 'd0000000-0000-0000-0000-000000000001'), 'an open status reopens it');
update public.planner_entries set startup_id = 'a0000000-0000-0000-0000-000000000002' where id = 'd0000000-0000-0000-0000-000000000001';
select is((select project_id from public.planner_entries where id = 'd0000000-0000-0000-0000-000000000001'), null, 'moving a task to another startup drops the old project');
update public.planner_entries set startup_id = 'a0000000-0000-0000-0000-000000000001' where id = 'd0000000-0000-0000-0000-000000000001';
insert into public.planner_entries (id, kind, title, parent_id) values
  ('d0000000-0000-0000-0000-000000000003', 'task', 'Password reset', 'd0000000-0000-0000-0000-000000000001');
select results_eq($$ select startup_id, work_status from public.planner_entries where id = 'd0000000-0000-0000-0000-000000000003' $$,
  $$ values ('a0000000-0000-0000-0000-000000000001'::uuid, 'todo') $$, 'a subtask joins its parent''s startup');
insert into public.hq_finance (id, startup_id, amount) values ('f0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002', 10);
select is((select kind from public.hq_finance where id = 'f0000000-0000-0000-0000-000000000001'), 'expense', 'money with no type is an expense');
insert into public.planner_entries (id, kind, title) values ('d0000000-0000-0000-0000-000000000002', 'task', 'Buy milk');
select is((select work_status from public.planner_entries where id = 'd0000000-0000-0000-0000-000000000002'), null, 'personal tasks are untouched');

-- Captures can be linked once per target.
insert into public.items (id, type, title, body) values ('e0000000-0000-0000-0000-000000000001', 'note', 'Pricing research', 'competitors charge per seat');
select lives_ok($$ insert into public.hq_links (item_id, startup_id, category) values ('e0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'competitor_research') $$, 'link a note to a startup');
select throws_ok($$ insert into public.hq_links (item_id, startup_id) values ('e0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001') $$, '23505', null, 'not twice');
select lives_ok($$ insert into public.hq_links (item_id, customer_id) values ('e0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001') $$, 'link to a customer, startup filled in');
select throws_ok($$ insert into public.hq_links (item_id, startup_id, customer_id, project_id) values ('e0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001') $$, '23514', null, 'one narrower target at most');

-- History, overview, search.
update public.hq_startups set stage = 'validation', status = 'active' where id = 'a0000000-0000-0000-0000-000000000001';
select ok(exists (select 1 from public.hq_activity where action = 'status' and summary like 'Alpha (stage: idea → validation, status: not started → active)'), 'stage and status changes are logged');
select is((public.hq_overview('2026-12-09') -> 'startups' ->> 'active')::int, 1, 'overview counts active startups');
select ok(public.hq_overview('2026-12-09') -> 'attention' @> '[{"entity":"customer","reason":"Follow-up overdue"}]'::jsonb, 'overdue follow-up needs attention');
select is((public.hq_overview('2026-12-09', 'Asia/Kolkata', 'a0000000-0000-0000-0000-000000000002') -> 'customers' ->> 'total')::int, 0, 'one startup''s overview counts only its own records');
insert into public.hq_experiments (id, startup_id, title, status) values ('f1000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002', 'Cold email', 'failed');
update public.hq_projects set status = 'blocked' where id = 'b0000000-0000-0000-0000-000000000002';
select ok(public.hq_overview('2026-12-09') -> 'attention' @> '[{"entity":"experiment","reason":"Failed: needs a decision"},{"entity":"project","reason":"Blocked project"}]'::jsonb,
  'a failed experiment and a blocked project need attention');
insert into public.hq_decisions (startup_id, experiment_id, title) values ('a0000000-0000-0000-0000-000000000002', 'f1000000-0000-0000-0000-000000000001', 'Try calls instead');
select ok(not (public.hq_overview('2026-12-09') -> 'attention' @> '[{"reason":"Failed: needs a decision"}]'::jsonb), 'a decision settles the failed experiment');
select ok(exists (select 1 from public.hq_search('demo') where entity = 'interaction'), 'search finds a conversation');
select ok(exists (select 1 from public.hq_search('per seat') where entity = 'document'), 'search finds a linked note');
select is((select count(*)::int from public.hq_search('%')), 0, 'a wildcard is searched literally');

-- Another person sees nothing and cannot reach in.
select set_config('request.jwt.claims', '{"sub":"66666666-6666-6666-6666-666666666666","role":"authenticated"}', true);
select is((select count(*)::int from public.hq_startups) + (select count(*)::int from public.hq_customers) + (select count(*)::int from public.hq_activity) + (select count(*)::int from public.hq_links), 0, 'other user sees no rows');
select is((public.hq_overview('2026-12-09') -> 'startups' ->> 'total')::int, 0, 'other user''s overview is empty');
select is((select count(*)::int from public.hq_search('Alpha')), 0, 'other user finds nothing');
select is((public.hq_overview('2026-12-09', 'Asia/Kolkata', 'a0000000-0000-0000-0000-000000000001') -> 'startups' ->> 'total')::int, 0, 'asking for another user''s startup gives nothing');
select throws_ok($$ insert into public.hq_projects (startup_id, name) values ('a0000000-0000-0000-0000-000000000001', 'sneaky') $$, '42501', null, 'cannot add to another user''s startup');
select throws_ok($$ insert into public.hq_interactions (customer_id, summary) values ('c0000000-0000-0000-0000-000000000001', 'sneaky') $$, '42501', null, 'cannot log against another user''s customer');
select throws_ok($$ insert into public.planner_entries (kind, title, startup_id) values ('task', 'sneaky', 'a0000000-0000-0000-0000-000000000001') $$, '42501', null, 'cannot attach a task to another user''s startup');
select throws_ok($$ insert into public.hq_activity (startup_id, entity, entity_id, action, summary) values ('a0000000-0000-0000-0000-000000000001', 'startup', 'a0000000-0000-0000-0000-000000000001', 'comment', 'sneaky') $$, '42501', null, 'cannot comment on another user''s startup');
insert into public.hq_startups (id, name) values ('a0000000-0000-0000-0000-0000000000b1', 'Mine');
select throws_ok($$ insert into public.hq_links (item_id, startup_id) values ('e0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-0000000000b1') $$, '42501', null, 'cannot link another user''s note');

-- Delete takes everything to the bin; restore brings back only what went with it.
select set_config('request.jwt.claims', '{"sub":"55555555-5555-5555-5555-555555555555","role":"authenticated"}', true);
update public.hq_projects set deleted_at = '2026-12-01T00:00:00Z' where id = 'b0000000-0000-0000-0000-000000000001';
update public.hq_startups set deleted_at = now() where id = 'a0000000-0000-0000-0000-000000000001';
select is((select count(*)::int from public.hq_customers where startup_id = 'a0000000-0000-0000-0000-000000000001' and deleted_at is null)
        + (select count(*)::int from public.hq_interactions where startup_id = 'a0000000-0000-0000-0000-000000000001' and deleted_at is null)
        + (select count(*)::int from public.planner_entries where startup_id = 'a0000000-0000-0000-0000-000000000001' and deleted_at is null), 0,
  'deleting a startup bins its records and tasks');
select is((select count(*)::int from public.hq_activity where startup_id = 'a0000000-0000-0000-0000-000000000001' and action = 'deleted' and entity <> 'project'), 1,
  'history says the startup was deleted, not every record in it');
select throws_ok($$ insert into public.hq_projects (startup_id, name) values ('a0000000-0000-0000-0000-000000000001', 'late') $$, '42501', null,
  'nothing new goes into a binned startup');
select throws_ok($$ insert into public.hq_interactions (customer_id, summary) values ('c0000000-0000-0000-0000-000000000001', 'late') $$, '42501', null,
  'nor under a binned customer');
insert into public.planner_entries (id, kind, title, startup_id) values ('d0000000-0000-0000-0000-000000000004', 'task', 'Written offline', 'a0000000-0000-0000-0000-000000000001');
select results_eq($$ select startup_id, work_status, deleted_at from public.planner_entries where id = 'd0000000-0000-0000-0000-000000000004' $$,
  $$ values (null::uuid, null::text, null::timestamptz) $$, 'a task written offline for it is kept as an ordinary task');
update public.hq_startups set deleted_at = null where id = 'a0000000-0000-0000-0000-000000000001';
select ok((select deleted_at is null from public.hq_customers where id = 'c0000000-0000-0000-0000-000000000001')
      and (select deleted_at is null from public.planner_entries where id = 'd0000000-0000-0000-0000-000000000001'), 'restore brings them back');
select ok((select deleted_at is not null from public.hq_projects where id = 'b0000000-0000-0000-0000-000000000001'), 'but not what was already deleted');

-- Deleting the whole account removes everything without tripping the checks.
reset role;
-- (Supabase Auth deletes accounts under its own role; tests/api/hq.test.ts covers that path end to end.)
select lives_ok($$ delete from auth.users where id = '55555555-5555-5555-5555-555555555555' $$, 'account deletion succeeds with a full workspace');
select is((select count(*)::int from public.hq_startups where user_id = '55555555-5555-5555-5555-555555555555')
        + (select count(*)::int from public.hq_activity where user_id = '55555555-5555-5555-5555-555555555555')
        + (select count(*)::int from public.hq_links where user_id = '55555555-5555-5555-5555-555555555555')
        + (select count(*)::int from public.planner_entries where user_id = '55555555-5555-5555-5555-555555555555'), 0, 'nothing is left behind');

select * from finish();
rollback;
