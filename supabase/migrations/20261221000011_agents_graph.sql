-- Agents (scheduled web monitors with a morning approval loop) and the graph view's links.
--
-- Who writes what:
--   * The person (through /v1, as themselves): monitor_jobs, entity_links, and only the "read"/"decision" columns of
--     agent_briefs, action_proposals and agent_digests.
--   * The agent runner (GitHub Actions, secret key): monitor_runs, seen_urls, agent_briefs, action_proposals,
--     agent_digests, and the engine columns of monitor_jobs.
-- Nothing an agent finds is ever written to the calendar or task list here: a proposal only becomes a task or event
-- when the person approves it (POST /v1/agents/proposals/{id}/approve).

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.monitor_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  -- The instruction the AI gets. It is the only thing the person writes that is ever sent to the AI.
  query_prompt text not null check (char_length(btrim(query_prompt)) between 3 and 2000),
  -- Five-field cron (minute hour day-of-month month day-of-week), read in `timezone`. Checked in code as well.
  schedule_cron text not null default '0 7 * * *' check (char_length(schedule_cron) <= 100 and schedule_cron ~ '^[0-9*/,\- ]+$'),
  timezone text not null default 'Asia/Kolkata' check (char_length(timezone) between 1 and 64),
  is_active boolean not null default true,
  -- Rolling summary of what is already known (written by the AI from public pages only). Used to spot real change.
  last_summary text check (octet_length(last_summary) <= 20000),
  last_run_at timestamptz,
  next_run_at timestamptz,
  run_requested_at timestamptz,
  running_since timestamptz,
  -- Id of the schedule in an external scheduler, if one is ever used instead of the GitHub runner. Unused today.
  trigger_schedule_id text check (char_length(trigger_schedule_id) <= 200),
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.monitor_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  job_id uuid not null references public.monitor_jobs (id) on delete cascade,
  status text not null default 'running' check (status in ('running', 'quiet', 'updated', 'failed')),
  urls_checked integer not null default 0 check (urls_checked >= 0),
  urls_new integer not null default 0 check (urls_new >= 0),
  delta_detected boolean not null default false,
  error_message text check (char_length(error_message) <= 1000),
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

create table public.seen_urls (
  job_id uuid not null references public.monitor_jobs (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  normalized_url text not null check (char_length(normalized_url) between 1 and 2000),
  title text check (char_length(title) <= 500),
  first_seen_at timestamptz not null default now(),
  primary key (job_id, normalized_url)
);

create table public.agent_briefs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  job_id uuid not null references public.monitor_jobs (id) on delete cascade,
  run_id uuid references public.monitor_runs (id) on delete set null,
  title text not null check (char_length(btrim(title)) between 1 and 300),
  summary_md text not null check (octet_length(summary_md) <= 20000),
  -- [{ "url": "https://…", "title": "…" }]
  sources jsonb not null default '[]' check (jsonb_typeof(sources) = 'array' and jsonb_array_length(sources) <= 20),
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.action_proposals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  brief_id uuid not null references public.agent_briefs (id) on delete cascade,
  kind text not null check (kind in ('task', 'event')),
  title text not null check (char_length(btrim(title)) between 1 and 300),
  suggested_at timestamptz not null default now(),
  -- { "date": "YYYY-MM-DD", "time": "HH:MM", "notes": "…" } — every key optional.
  payload jsonb not null default '{}' check (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 4000),
  status text not null default 'pending' check (status in ('pending', 'approved', 'dismissed')),
  decided_at timestamptz,
  result_entry_id uuid references public.planner_entries (id) on delete set null,
  created_at timestamptz not null default now()
);

-- One row per person per morning, written by the 08:00 IST dispatcher when there is something to look at.
create table public.agent_digests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  digest_date date not null,
  brief_ids uuid[] not null default '{}' check (cardinality(brief_ids) <= 200),
  proposal_ids uuid[] not null default '{}' check (cardinality(proposal_ids) <= 200),
  headline text not null check (char_length(headline) between 1 and 300),
  is_read boolean not null default false,
  created_at timestamptz not null default now(),
  unique (user_id, digest_date)
);

-- Graph edges that are not already a foreign key: [[mentions]] between captures (written by a trigger on save),
-- brief → task/event provenance (written on approval), and any link the person adds.
-- An unresolved [[mention]] is stored with target_type 'ghost', no target_id and the text in target_label.
create table public.entity_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  source_type text not null check (source_type in ('item', 'entry', 'brief', 'tag')),
  source_id uuid not null,
  target_type text not null check (target_type in ('item', 'entry', 'brief', 'tag', 'ghost')),
  target_id uuid,
  target_label text check (char_length(target_label) <= 200),
  relation text not null check (relation in ('mentions', 'tagged', 'spawned_from', 'attached_to')),
  created_at timestamptz not null default now(),
  constraint entity_links_target check ((target_type = 'ghost') = (target_id is null) and (target_type <> 'ghost' or target_label is not null)),
  constraint entity_links_not_self check (target_id is null or target_id <> source_id)
);

create index monitor_jobs_user_idx on public.monitor_jobs (user_id, created_at);
create index monitor_jobs_due_idx on public.monitor_jobs (next_run_at) where is_active;
create index monitor_runs_job_idx on public.monitor_runs (job_id, started_at desc);
create index agent_briefs_user_idx on public.agent_briefs (user_id, created_at desc);
create index agent_briefs_job_idx on public.agent_briefs (job_id, created_at desc);
create index action_proposals_user_idx on public.action_proposals (user_id, status, created_at desc);
create index action_proposals_brief_idx on public.action_proposals (brief_id);
create index entity_links_source_idx on public.entity_links (source_type, source_id);
create index entity_links_target_idx on public.entity_links (target_type, target_id) where target_id is not null;
create unique index entity_links_once_idx on public.entity_links
  (user_id, source_type, source_id, target_type, coalesce(target_id::text, lower(target_label)), relation);
-- [[Title]] lookups on save.
create index items_title_lookup_idx on public.items (user_id, lower(btrim(title))) where deleted_at is null and title is not null;

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------

create or replace function public.monitor_jobs_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- The runner's own columns (lock, run times, memory, queue position) are not the person's to set. Writing them
  -- directly through the API key could jump the shared queue or wedge the runner, so only the runner may.
  if current_user = 'authenticated' then
    if tg_op = 'INSERT' then
      new.running_since := null;
      new.last_run_at := null;
      new.last_summary := null;
      new.trigger_schedule_id := null;
      new.run_requested_at := null;
    elsif new.running_since is distinct from old.running_since
       or new.last_run_at is distinct from old.last_run_at
       or new.trigger_schedule_id is distinct from old.trigger_schedule_id
       or (new.last_summary is distinct from old.last_summary and new.last_summary is not null) then
      raise exception 'Only the agent runner can change that' using errcode = '42501';
    elsif new.run_requested_at is distinct from old.run_requested_at and new.run_requested_at is not null then
      new.run_requested_at := now();
    end if;
    if (tg_op = 'INSERT' or new.next_run_at is distinct from old.next_run_at)
       and new.next_run_at is not null and new.next_run_at < now() - interval '1 minute' then
      raise exception 'The next run cannot be in the past' using errcode = '23514';
    end if;
  end if;
  if tg_op = 'INSERT' then
    if (select count(*) from public.monitor_jobs where user_id = new.user_id) >= 20 then
      raise exception 'At most 20 agents' using errcode = '23514';
    end if;
    return new;
  end if;
  new.updated_at := now();
  -- Engine bookkeeping (run times, lock) is not an edit by the person, so it does not bump the version.
  if (new.name, new.query_prompt, new.schedule_cron, new.timezone, new.is_active)
     is distinct from (old.name, old.query_prompt, old.schedule_cron, old.timezone, old.is_active) then
    new.version := old.version + 1;
  end if;
  return new;
end
$$;

create trigger monitor_jobs_touch before insert or update on public.monitor_jobs
  for each row execute function public.monitor_jobs_touch();

-- Runs, seen URLs and briefs belong to their job's owner; proposals to their brief's owner. Whatever was sent.
create or replace function public.agents_derive_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner uuid;
begin
  if tg_table_name = 'action_proposals' then
    select user_id into owner from public.agent_briefs where id = new.brief_id;
  else
    select user_id into owner from public.monitor_jobs where id = new.job_id;
  end if;
  if owner is null then
    raise exception 'Unknown parent' using errcode = '23503';
  end if;
  new.user_id := owner;
  return new;
end
$$;

create trigger monitor_runs_owner before insert on public.monitor_runs for each row execute function public.agents_derive_owner();
create trigger seen_urls_owner before insert on public.seen_urls for each row execute function public.agents_derive_owner();
create trigger agent_briefs_owner before insert on public.agent_briefs for each row execute function public.agents_derive_owner();
create trigger action_proposals_owner before insert on public.action_proposals for each row execute function public.agents_derive_owner();

-- [[Wiki links]]: on every save of a capture, its 'mentions' links are rebuilt from the text. Works for every client
-- (web, phone, API, import) because it lives in the database. [[Title|shown text]] links to Title.
create or replace function public.items_sync_mentions()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.body is not distinct from old.body and new.deleted_at is not distinct from old.deleted_at then
    return null;
  end if;
  delete from public.entity_links where source_type = 'item' and source_id = new.id and relation = 'mentions';
  if new.deleted_at is null and new.body is not null and position('[[' in new.body) > 0 then
    insert into public.entity_links (user_id, source_type, source_id, target_type, target_id, target_label, relation)
    select new.user_id, 'item', new.id, case when t.id is null then 'ghost' else 'item' end, t.id, m.label, 'mentions'
    from (
      select distinct on (lower(label)) label
      from (
        select btrim((regexp_matches(new.body, '\[\[([^\[\]|\n]{1,200})(?:\|[^\[\]\n]{0,200})?\]\]', 'g'))[1]) as label
      ) found
      where label <> ''
      order by lower(label)
      limit 100
    ) m
    left join lateral (
      select i.id from public.items i
      where i.user_id = new.user_id and i.deleted_at is null and i.id <> new.id and i.title is not null
        and lower(btrim(i.title)) = lower(m.label)
      order by i.updated_at desc
      limit 1
    ) t on true
    on conflict do nothing;
  end if;
  return null;
end
$$;

create trigger items_sync_mentions after insert or update of body, deleted_at on public.items
  for each row execute function public.items_sync_mentions();

-- Links point at rows of several tables, so they are cleaned up by trigger when either end is deleted for good.
create or replace function public.entity_links_cleanup()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  kind text := tg_argv[0];
begin
  delete from public.entity_links
  where (source_type = kind and source_id = old.id) or (target_type = kind and target_id = old.id);
  return null;
end
$$;

create trigger entity_links_cleanup after delete on public.items for each row execute function public.entity_links_cleanup('item');
create trigger entity_links_cleanup after delete on public.planner_entries for each row execute function public.entity_links_cleanup('entry');
create trigger entity_links_cleanup after delete on public.agent_briefs for each row execute function public.entity_links_cleanup('brief');
create trigger entity_links_cleanup after delete on public.tags for each row execute function public.entity_links_cleanup('tag');

-- ---------------------------------------------------------------------------
-- Row-level security and rights
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array['monitor_jobs', 'monitor_runs', 'seen_urls', 'agent_briefs', 'action_proposals', 'agent_digests', 'entity_links'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t || '_owner', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end
$$;

-- Written only by the runner. The person reads them, and may only mark briefs/digests read and decide proposals.
revoke insert, update, delete on public.monitor_runs, public.seen_urls from authenticated;
revoke insert, update on public.agent_briefs, public.action_proposals, public.agent_digests from authenticated;
grant update (is_read) on public.agent_briefs to authenticated;
grant update (is_read) on public.agent_digests to authenticated;
grant update (status, decided_at, result_entry_id) on public.action_proposals to authenticated;

-- ---------------------------------------------------------------------------
-- Graph data: every node and link the person owns, in one call (RLS applies: security invoker).
-- ---------------------------------------------------------------------------

create or replace function public.graph_data(p_limit integer default 1500)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with
  lim as (select least(greatest(coalesce(p_limit, 1500), 1), 3000) as n),
  it as (
    select i.id, i.type, i.archived_at, i.updated_at, i.created_at,
      left(coalesce(nullif(btrim(i.title), ''), nullif(btrim(i.link_title), ''), nullif(btrim(i.location_label), ''),
        nullif(btrim(regexp_replace(left(i.body, 200), '\s+', ' ', 'g')), ''), i.url, initcap(i.type)), 80) as label,
      lower(btrim(i.title)) as title_key
    from public.items i
    where i.deleted_at is null
    order by i.updated_at desc
    limit (select n from lim)
  ),
  tg as (select t.id, t.name, t.color from public.tags t order by t.name limit 500),
  en as (
    select e.id, e.kind, e.title, e.completed_at, coalesce(e.start_date, (e.start_at at time zone 'UTC')::date) as on_date, e.source_item_id
    from public.planner_entries e
    where e.deleted_at is null
    order by e.updated_at desc
    limit 800
  ),
  br as (select b.id, b.title, b.is_read, b.created_at from public.agent_briefs b order by b.created_at desc limit 300),
  -- Ghost mentions whose title now exists resolve to that capture.
  el as (
    select l.source_type, l.source_id, l.relation, l.target_label,
      case when l.target_type = 'ghost' and r.id is not null then 'item' else l.target_type end as target_type,
      coalesce(l.target_id, r.id) as target_id
    from public.entity_links l
    left join lateral (select it.id from it where l.target_type = 'ghost' and it.title_key = lower(btrim(l.target_label)) and it.id <> l.source_id limit 1) r on true
  ),
  ghosts as (
    select distinct on (lower(target_label)) lower(target_label) as key, target_label as label
    from el where target_type = 'ghost' and source_type = 'item' and source_id in (select id from it)
    order by lower(target_label)
    limit 300
  ),
  nodes as (
    select jsonb_build_object('id', 'item:' || id, 'type', case when type in ('file', 'image', 'voice') then 'attachment' else 'note' end,
      'subtype', type, 'label', label, 'archived', archived_at is not null, 'at', updated_at) as n from it
    union all
    select jsonb_build_object('id', 'tag:' || id, 'type', 'tag', 'label', '#' || name, 'color', color) from tg
    union all
    select jsonb_build_object('id', 'entry:' || id, 'type', kind, 'label', left(title, 80), 'done', completed_at is not null, 'date', on_date) from en
    union all
    select jsonb_build_object('id', 'brief:' || id, 'type', 'brief', 'label', left(title, 80), 'unread', not is_read, 'at', created_at) from br
    union all
    select jsonb_build_object('id', 'ghost:' || key, 'type', 'ghost', 'label', label) from ghosts
  ),
  ids as (
    select 'item:' || id as k from it union all select 'tag:' || id from tg union all select 'entry:' || id from en
    union all select 'brief:' || id from br union all select 'ghost:' || key from ghosts
  ),
  raw_links as (
    select 'item:' || it2.item_id as s, 'tag:' || it2.tag_id as t, 'tagged' as rel from public.item_tags it2
    union all
    select 'entry:' || id, 'item:' || source_item_id, 'spawned_from' from en where source_item_id is not null
    union all
    select 'item:' || h.item_id, 'entry:' || h.entry_id, 'attached_to' from public.hq_links h where h.entry_id is not null
    union all
    select el.source_type || ':' || el.source_id,
      case when el.target_type = 'ghost' then 'ghost:' || lower(el.target_label) else el.target_type || ':' || el.target_id end,
      el.relation
    from el
  ),
  links as (
    select distinct on (s, t, rel) jsonb_build_object('source', s, 'target', t, 'relation', rel) as l
    from raw_links
    where s <> t and s in (select k from ids) and t in (select k from ids)
    limit 20000
  )
  select jsonb_build_object(
    'nodes', coalesce((select jsonb_agg(n) from nodes), '[]'::jsonb),
    'links', coalesce((select jsonb_agg(l) from links), '[]'::jsonb),
    'truncated', (select count(*) from public.items where deleted_at is null) > (select n from lim)
  )
$$;

revoke all on function public.graph_data(integer) from public, anon;
grant execute on function public.graph_data(integer) to authenticated;
