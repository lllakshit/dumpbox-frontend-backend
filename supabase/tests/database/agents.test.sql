-- Agents + graph database tests: owner-only rows, engine-only tables, owner derived from the parent,
-- [[mention]] links rebuilt on save, link clean-up and graph_data().
begin;
create extension if not exists pgtap with schema extensions;
select plan(31);

insert into auth.users (id, email, aud, role) values
  ('77777777-7777-7777-7777-777777777777', 'aa@test.dev', 'authenticated', 'authenticated'),
  ('88888888-8888-8888-8888-888888888888', 'ab@test.dev', 'authenticated', 'authenticated');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"77777777-7777-7777-7777-777777777777","role":"authenticated"}', true);

-- Jobs: the person owns them, and edits bump the version but engine bookkeeping does not.
insert into public.monitor_jobs (id, name, query_prompt) values ('e0000000-0000-0000-0000-000000000001', 'Grants', 'New startup grants in India');
select results_eq($$ select schedule_cron, timezone, is_active, version from public.monitor_jobs $$,
  $$ values ('0 7 * * *', 'Asia/Kolkata', true, 1) $$, 'a new agent runs daily at 07:00 IST');
update public.monitor_jobs set query_prompt = 'New startup grants in India, deadlines first' where id = 'e0000000-0000-0000-0000-000000000001';
update public.monitor_jobs set next_run_at = now() where id = 'e0000000-0000-0000-0000-000000000001';
select is((select version from public.monitor_jobs), 2, 'editing the instruction bumps the version, setting the next run does not');
select throws_ok($$ insert into public.monitor_jobs (name, query_prompt, schedule_cron) values ('x', 'abc', 'rm -rf') $$, '23514', null, 'the schedule is cron characters only');

-- The runner's own columns on a job are not the person's to set.
select throws_ok($$ update public.monitor_jobs set running_since = now() $$, '42501', null, 'the person cannot take the runner lock');
select throws_ok($$ update public.monitor_jobs set last_summary = 'fake memory' $$, '42501', null, 'the person cannot write the agent''s memory');
select lives_ok($$ update public.monitor_jobs set last_summary = null $$, 'the person can clear the agent''s memory');
select throws_ok($$ update public.monitor_jobs set next_run_at = '1970-01-01' $$, '23514', null, 'the person cannot jump the queue with a past run time');
insert into public.monitor_jobs (id, name, query_prompt, running_since, last_summary) values ('e0000000-0000-0000-0000-000000000009', 'Sneaky', 'abc', now(), 'x');
select results_eq($$ select running_since, last_summary from public.monitor_jobs where id = 'e0000000-0000-0000-0000-000000000009' $$,
  $$ values (null::timestamptz, null::text) $$, 'runner columns sent on create are ignored');
delete from public.monitor_jobs where id = 'e0000000-0000-0000-0000-000000000009';

-- The person cannot write what only the runner writes.
select throws_ok($$ insert into public.monitor_runs (job_id) values ('e0000000-0000-0000-0000-000000000001') $$, '42501', null, 'runs are written only by the runner');
select throws_ok($$ insert into public.agent_briefs (job_id, title, summary_md) values ('e0000000-0000-0000-0000-000000000001', 't', 's') $$, '42501', null, 'briefs are written only by the runner');
select throws_ok($$ insert into public.seen_urls (job_id, normalized_url) values ('e0000000-0000-0000-0000-000000000001', 'https://x.dev') $$, '42501', null, 'seen URLs are written only by the runner');

-- The runner (secret key) writes them; the owner always comes from the job, whatever is sent.
reset role;
insert into public.monitor_runs (id, job_id, user_id, status) values ('e1000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001', '88888888-8888-8888-8888-888888888888', 'updated');
select is((select user_id from public.monitor_runs where id = 'e1000000-0000-0000-0000-000000000001'), '77777777-7777-7777-7777-777777777777'::uuid, 'a run belongs to its job''s owner');
insert into public.agent_briefs (id, job_id, user_id, run_id, title, summary_md, sources) values
  ('e2000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001', '88888888-8888-8888-8888-888888888888', 'e1000000-0000-0000-0000-000000000001', 'Two new grants', '- Grant A', '[{"url":"https://a.dev","title":"A"}]');
insert into public.action_proposals (id, brief_id, kind, title, payload) values
  ('e3000000-0000-0000-0000-000000000001', 'e2000000-0000-0000-0000-000000000001', 'event', 'Grant A deadline', '{"date":"2027-01-15"}');
select is((select user_id from public.action_proposals), '77777777-7777-7777-7777-777777777777'::uuid, 'a proposal belongs to its brief''s owner');
select throws_ok($$ insert into public.action_proposals (brief_id, kind, title) values ('e2000000-0000-0000-0000-000000000001', 'email', 'x') $$, '23514', null, 'a proposal is only a task or an event');
select throws_ok($$ insert into public.agent_briefs (job_id, title, summary_md, sources) values ('e0000000-0000-0000-0000-000000000001', 't', 's', '{"a":1}') $$, '23514', null, 'sources must be a list');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"77777777-7777-7777-7777-777777777777","role":"authenticated"}', true);
update public.agent_briefs set is_read = true;
select is((select is_read from public.agent_briefs), true, 'the owner can mark a brief read');
select throws_ok($$ update public.agent_briefs set title = 'changed' $$, '42501', null, 'but cannot rewrite what the agent found');
update public.action_proposals set status = 'dismissed', decided_at = now();
select is((select status from public.action_proposals), 'dismissed', 'the owner decides a proposal');
select throws_ok($$ update public.action_proposals set title = 'changed' $$, '42501', null, 'but cannot change what was proposed');

-- Another person sees none of it and cannot touch it.
select set_config('request.jwt.claims', '{"sub":"88888888-8888-8888-8888-888888888888","role":"authenticated"}', true);
select is((select count(*)::int from public.monitor_jobs), 0, 'another person sees no agents');
select is((select count(*)::int from public.agent_briefs), 0, 'another person sees no briefs');
select is((select count(*)::int from public.action_proposals), 0, 'another person sees no proposals');
update public.monitor_jobs set is_active = false;
select set_config('request.jwt.claims', '{"sub":"77777777-7777-7777-7777-777777777777","role":"authenticated"}', true);
select is((select is_active from public.monitor_jobs), true, 'another person cannot pause my agent');

-- [[Mentions]] are rebuilt on every save; unknown titles are kept as ghosts.
insert into public.items (id, type, title, body) values
  ('f0000000-0000-0000-0000-000000000001', 'note', 'Pricing ideas', 'cheap plan'),
  ('f0000000-0000-0000-0000-000000000002', 'note', 'Launch', 'See [[pricing ideas]] and [[Pricing Ideas|this]] and [[Not written yet]]');
select results_eq($$ select target_type, target_id::text, case when target_type = 'ghost' then target_label end from public.entity_links where source_id = 'f0000000-0000-0000-0000-000000000002' order by target_type $$,
  $$ values ('ghost', null::text, 'Not written yet'), ('item', 'f0000000-0000-0000-0000-000000000001', null) $$,
  'mentions link to the capture with that title (any case, once), unknown ones become ghosts');
update public.items set body = 'Only [[Not written yet]] now' where id = 'f0000000-0000-0000-0000-000000000002';
select is((select count(*)::int from public.entity_links where source_id = 'f0000000-0000-0000-0000-000000000002'), 1, 'removing a mention removes its link');

-- graph_data: captures, ghosts resolved once the title exists, links only between nodes that exist.
insert into public.items (id, type, title, body) values ('f0000000-0000-0000-0000-000000000003', 'note', 'Not written yet', 'now it is');
select ok((public.graph_data() -> 'links') @> '[{"source":"item:f0000000-0000-0000-0000-000000000002","target":"item:f0000000-0000-0000-0000-000000000003","relation":"mentions"}]',
  'a ghost mention resolves to a capture created later');
select ok(not (public.graph_data() -> 'nodes') @> '[{"type":"ghost"}]', 'no ghost node is left once it resolves');
select ok((public.graph_data() -> 'nodes') @> '[{"id":"brief:e2000000-0000-0000-0000-000000000001","type":"brief"}]', 'briefs are graph nodes');

select set_config('request.jwt.claims', '{"sub":"88888888-8888-8888-8888-888888888888","role":"authenticated"}', true);
select is(jsonb_array_length(public.graph_data() -> 'nodes'), 0, 'another person''s graph is empty');

-- Deleting a capture for good removes its links.
reset role;
delete from public.items where id = 'f0000000-0000-0000-0000-000000000002';
select is((select count(*)::int from public.entity_links where source_id = 'f0000000-0000-0000-0000-000000000002'), 0, 'links go with the capture');

-- Deleting the account removes everything.
delete from auth.users where id = '77777777-7777-7777-7777-777777777777';
select is((select count(*)::int from public.monitor_jobs), 0, 'account deletion removes agents and everything under them');

select * from finish();
rollback;
