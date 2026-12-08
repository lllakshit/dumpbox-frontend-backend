-- Startup HQ: a portfolio of ventures with projects, customers, experiments, decisions, metrics and money, plus
-- links from existing captures. Tasks are NOT a new table: they are planner tasks with a few extra columns.
-- Additive only: new tables and new columns that are empty for every existing row.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.hq_startups (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 200),
  stage text not null default 'idea' check (stage in ('idea', 'research', 'validation', 'prototype', 'mvp', 'pilot', 'early_revenue', 'growth')),
  status text not null default 'not_started' check (status in ('not_started', 'active', 'paused', 'archived')),
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high', 'urgent')),
  description text check (octet_length(description) <= 20000),
  problem text check (octet_length(problem) <= 20000),
  solution text check (octet_length(solution) <= 20000),
  industry text check (char_length(industry) <= 200),
  target_market text check (char_length(target_market) <= 500),
  target_customer text check (char_length(target_customer) <= 500),
  business_model text check (octet_length(business_model) <= 20000),
  website text check (char_length(website) <= 500 and website ~* '^https?://'),
  github_links text[] not null default '{}' check (
    cardinality(github_links) <= 10 and char_length(array_to_string(github_links, E'\n')) <= 5000
    and (cardinality(github_links) = 0 or array_to_string(github_links, E'\n') ~* '^https?://[^\n]*(\nhttps?://[^\n]*)*$')
  ),
  founders text check (char_length(founders) <= 1000),
  notes text check (octet_length(notes) <= 20000),
  logo_item_id uuid references public.items (id) on delete set null,
  -- The task list this startup's tasks go into (made on first use).
  list_id uuid references public.planner_lists (id) on delete set null,
  deleted_at timestamptz,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.hq_projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  startup_id uuid not null references public.hq_startups (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 200),
  status text not null default 'planned' check (status in ('planned', 'active', 'blocked', 'completed', 'cancelled')),
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high', 'urgent')),
  description text check (octet_length(description) <= 20000),
  start_on date,
  target_on date,
  github_url text check (char_length(github_url) <= 500 and github_url ~* '^https?://'),
  deleted_at timestamptz,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.hq_milestones (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  startup_id uuid not null references public.hq_startups (id) on delete cascade,
  project_id uuid references public.hq_projects (id) on delete set null,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  status text not null default 'planned' check (status in ('planned', 'in_progress', 'done', 'dropped')),
  due_on date,
  horizon text check (horizon in ('short', 'medium', 'long')),
  depends_on_id uuid references public.hq_milestones (id) on delete set null,
  description text check (octet_length(description) <= 20000),
  deleted_at timestamptz,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint hq_milestone_not_self check (depends_on_id is null or depends_on_id <> id)
);

create table public.hq_customers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  startup_id uuid not null references public.hq_startups (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 200),
  stage text not null default 'identified' check (stage in ('identified', 'researching', 'contacted', 'responded', 'discovery_scheduled', 'discovery_completed', 'proposal_sent', 'negotiation', 'won', 'lost', 'not_interested')),
  company text check (char_length(company) <= 200),
  role text check (char_length(role) <= 200),
  email text check (char_length(email) <= 320),
  phone text check (char_length(phone) <= 50),
  website text check (char_length(website) <= 500 and website ~* '^https?://'),
  industry text check (char_length(industry) <= 200),
  location text check (char_length(location) <= 200),
  customer_type text check (char_length(customer_type) <= 200),
  source text check (char_length(source) <= 200),
  next_follow_up_on date,
  -- Kept by a trigger from the conversations logged.
  last_interaction_at timestamptz,
  notes text check (octet_length(notes) <= 20000),
  deleted_at timestamptz,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.hq_interactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  startup_id uuid not null references public.hq_startups (id) on delete cascade,
  customer_id uuid not null references public.hq_customers (id) on delete cascade,
  happened_at timestamptz not null default now(),
  type text not null default 'call' check (type in ('call', 'meeting', 'email', 'message', 'demo', 'interview', 'feedback', 'requirement', 'objection', 'follow_up', 'proposal', 'agreement', 'other')),
  summary text not null check (char_length(btrim(summary)) >= 1 and octet_length(summary) <= 20000),
  deleted_at timestamptz,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.hq_opportunities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  startup_id uuid not null references public.hq_startups (id) on delete cascade,
  customer_id uuid references public.hq_customers (id) on delete set null,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  stage text not null default 'identified' check (stage in ('identified', 'researching', 'contacted', 'responded', 'discovery_scheduled', 'discovery_completed', 'proposal_sent', 'negotiation', 'won', 'lost', 'not_interested')),
  value numeric(14, 2) check (value >= 0),
  currency text not null default 'INR' check (currency ~ '^[A-Z]{3}$'),
  probability integer check (probability between 0 and 100),
  expected_close_on date,
  next_action text check (char_length(next_action) <= 1000),
  notes text check (octet_length(notes) <= 20000),
  deleted_at timestamptz,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.hq_experiments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  startup_id uuid not null references public.hq_startups (id) on delete cascade,
  project_id uuid references public.hq_projects (id) on delete set null,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  status text not null default 'planned' check (status in ('planned', 'running', 'completed', 'passed', 'failed', 'inconclusive', 'cancelled')),
  hypothesis text check (octet_length(hypothesis) <= 20000),
  problem text check (octet_length(problem) <= 20000),
  segment text check (char_length(segment) <= 500),
  method text check (octet_length(method) <= 20000),
  success_criteria text check (octet_length(success_criteria) <= 20000),
  failure_criteria text check (octet_length(failure_criteria) <= 20000),
  expected_result text check (octet_length(expected_result) <= 20000),
  actual_result text check (octet_length(actual_result) <= 20000),
  conclusion text check (octet_length(conclusion) <= 20000),
  start_on date,
  end_on date,
  deleted_at timestamptz,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.hq_decisions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  startup_id uuid not null references public.hq_startups (id) on delete cascade,
  project_id uuid references public.hq_projects (id) on delete set null,
  experiment_id uuid references public.hq_experiments (id) on delete set null,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  status text not null default 'proposed' check (status in ('proposed', 'accepted', 'rejected', 'superseded', 'under_review')),
  context text check (octet_length(context) <= 20000),
  problem text check (octet_length(problem) <= 20000),
  options text check (octet_length(options) <= 20000),
  chosen text check (octet_length(chosen) <= 20000),
  reasoning text check (octet_length(reasoning) <= 20000),
  consequences text check (octet_length(consequences) <= 20000),
  risks text check (octet_length(risks) <= 20000),
  owner text check (char_length(owner) <= 200),
  decided_on date,
  review_on date,
  superseded_by_id uuid references public.hq_decisions (id) on delete set null,
  deleted_at timestamptz,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint hq_decision_not_self check (superseded_by_id is null or superseded_by_id <> id)
);

create table public.hq_metrics (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  startup_id uuid not null references public.hq_startups (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 200),
  unit text check (char_length(unit) <= 40),
  target numeric(18, 4),
  description text check (octet_length(description) <= 20000),
  deleted_at timestamptz,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.hq_metric_values (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  startup_id uuid not null references public.hq_startups (id) on delete cascade,
  metric_id uuid not null references public.hq_metrics (id) on delete cascade,
  recorded_on date not null default current_date,
  value numeric(18, 4) not null,
  source text check (char_length(source) <= 200),
  note text check (char_length(note) <= 1000),
  deleted_at timestamptz,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.hq_finance (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  startup_id uuid not null references public.hq_startups (id) on delete cascade,
  customer_id uuid references public.hq_customers (id) on delete set null,
  opportunity_id uuid references public.hq_opportunities (id) on delete set null,
  kind text not null default 'expense' check (kind in ('revenue', 'expense', 'investment')),
  amount numeric(14, 2) not null check (amount > 0),
  currency text not null default 'INR' check (currency ~ '^[A-Z]{3}$'),
  happened_on date not null default current_date,
  category text check (char_length(category) <= 200),
  note text check (octet_length(note) <= 20000),
  deleted_at timestamptz,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Tasks: planner tasks carry the HQ fields. The due date stays start_date / start_at.
alter table public.planner_entries
  add column startup_id uuid references public.hq_startups (id) on delete set null,
  add column project_id uuid references public.hq_projects (id) on delete set null,
  add column work_status text check (work_status in ('backlog', 'todo', 'in_progress', 'blocked', 'review', 'completed', 'cancelled')),
  add column priority text check (priority in ('low', 'medium', 'high', 'urgent')),
  add column planned_start date,
  add column labels text[] not null default '{}' check (cardinality(labels) <= 10 and char_length(array_to_string(labels, ',')) <= 500);

-- A capture (note, file, link, photo…) attached to a startup, optionally narrowed to one record in it.
create table public.hq_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  item_id uuid not null references public.items (id) on delete cascade,
  startup_id uuid not null references public.hq_startups (id) on delete cascade,
  project_id uuid references public.hq_projects (id) on delete cascade,
  customer_id uuid references public.hq_customers (id) on delete cascade,
  experiment_id uuid references public.hq_experiments (id) on delete cascade,
  decision_id uuid references public.hq_decisions (id) on delete cascade,
  finance_id uuid references public.hq_finance (id) on delete cascade,
  entry_id uuid references public.planner_entries (id) on delete cascade,
  category text not null default 'note' check (category in ('business_plan', 'prd', 'architecture', 'market_research', 'competitor_research', 'interview', 'meeting', 'finance', 'legal', 'pitch_deck', 'marketing', 'product', 'research', 'note', 'other')),
  pinned boolean not null default false,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint hq_link_one_target check (num_nonnulls(project_id, customer_id, experiment_id, decision_id, finance_id, entry_id) <= 1)
);

-- What happened (written by triggers) and comments (written by the person).
create table public.hq_activity (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  startup_id uuid not null references public.hq_startups (id) on delete cascade,
  entity text not null check (entity in ('startup', 'project', 'milestone', 'task', 'customer', 'interaction', 'opportunity', 'experiment', 'decision', 'metric', 'finance')),
  entity_id uuid not null,
  action text not null check (action in ('created', 'status', 'deleted', 'restored', 'comment')),
  summary text not null check (octet_length(summary) <= 8000),
  created_at timestamptz not null default clock_timestamp()
);

create index hq_startups_user_idx on public.hq_startups (user_id, created_at desc, id desc);
create index hq_projects_user_idx on public.hq_projects (user_id, created_at desc, id desc);
create index hq_projects_startup_idx on public.hq_projects (startup_id);
create index hq_milestones_user_idx on public.hq_milestones (user_id, created_at desc, id desc);
create index hq_milestones_startup_idx on public.hq_milestones (startup_id);
create index hq_customers_user_idx on public.hq_customers (user_id, created_at desc, id desc);
create index hq_customers_startup_idx on public.hq_customers (startup_id);
create index hq_interactions_user_idx on public.hq_interactions (user_id, created_at desc, id desc);
create index hq_interactions_customer_idx on public.hq_interactions (customer_id);
create index hq_interactions_startup_idx on public.hq_interactions (startup_id);
create index hq_opportunities_user_idx on public.hq_opportunities (user_id, created_at desc, id desc);
create index hq_opportunities_startup_idx on public.hq_opportunities (startup_id);
create index hq_experiments_user_idx on public.hq_experiments (user_id, created_at desc, id desc);
create index hq_experiments_startup_idx on public.hq_experiments (startup_id);
create index hq_decisions_user_idx on public.hq_decisions (user_id, created_at desc, id desc);
create index hq_decisions_startup_idx on public.hq_decisions (startup_id);
create index hq_metrics_user_idx on public.hq_metrics (user_id, created_at desc, id desc);
create index hq_metrics_startup_idx on public.hq_metrics (startup_id);
create index hq_metric_values_user_idx on public.hq_metric_values (user_id, created_at desc, id desc);
create index hq_metric_values_metric_idx on public.hq_metric_values (metric_id, recorded_on);
create index hq_finance_user_idx on public.hq_finance (user_id, created_at desc, id desc);
create index hq_finance_startup_idx on public.hq_finance (startup_id);
create index hq_links_startup_idx on public.hq_links (startup_id);
create index hq_links_item_idx on public.hq_links (item_id);
create unique index hq_links_once_idx on public.hq_links (item_id, startup_id, (coalesce(project_id, customer_id, experiment_id, decision_id, finance_id, entry_id, startup_id)));
create index hq_activity_startup_idx on public.hq_activity (startup_id, created_at desc);
create index hq_activity_user_idx on public.hq_activity (user_id, created_at desc);
create index planner_entries_startup_idx on public.planner_entries (startup_id) where startup_id is not null;
create index planner_entries_project_idx on public.planner_entries (project_id) where project_id is not null;

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------

-- Child records take their startup from their parent, so it can never disagree.
create or replace function public.hq_derive()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  found_startup uuid;
begin
  if tg_table_name = 'hq_interactions' then
    select c.startup_id into found_startup from public.hq_customers c where c.id = new.customer_id and c.user_id = new.user_id and c.deleted_at is null;
  elsif tg_table_name = 'hq_metric_values' then
    select m.startup_id into found_startup from public.hq_metrics m where m.id = new.metric_id and m.user_id = new.user_id and m.deleted_at is null;
  elsif tg_table_name = 'hq_links' then
    if new.project_id is not null then
      select p.startup_id into found_startup from public.hq_projects p where p.id = new.project_id and p.user_id = new.user_id;
    elsif new.customer_id is not null then
      select c.startup_id into found_startup from public.hq_customers c where c.id = new.customer_id and c.user_id = new.user_id;
    elsif new.experiment_id is not null then
      select x.startup_id into found_startup from public.hq_experiments x where x.id = new.experiment_id and x.user_id = new.user_id;
    elsif new.decision_id is not null then
      select d.startup_id into found_startup from public.hq_decisions d where d.id = new.decision_id and d.user_id = new.user_id;
    elsif new.finance_id is not null then
      select f.startup_id into found_startup from public.hq_finance f where f.id = new.finance_id and f.user_id = new.user_id;
    elsif new.entry_id is not null then
      select e.startup_id into found_startup from public.planner_entries e where e.id = new.entry_id and e.user_id = new.user_id;
    else
      return new;
    end if;
  end if;
  if found_startup is null then
    raise exception 'linked record not found' using errcode = '42501';
  end if;
  new.startup_id := found_startup;
  return new;
end;
$$;

-- Every referenced record must belong to the same person, and (inside HQ) to the same startup. Only references that
-- are new or changed are checked, so the clean-up that runs when something is deleted is never blocked.
create or replace function public.hq_check_refs()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  r jsonb := to_jsonb(new);
  o jsonb := '{}'::jsonb;
  -- column, table, and whether the target must be in the same startup
  refs constant text[] := array[
    'startup_id:hq_startups:n', 'project_id:hq_projects:s', 'customer_id:hq_customers:s', 'experiment_id:hq_experiments:s',
    'opportunity_id:hq_opportunities:s', 'metric_id:hq_metrics:s', 'depends_on_id:hq_milestones:s',
    'superseded_by_id:hq_decisions:s', 'decision_id:hq_decisions:s', 'finance_id:hq_finance:s', 'entry_id:planner_entries:s',
    'item_id:items:n', 'logo_item_id:items:n', 'list_id:planner_lists:n'];
  ref text;
  col text;
  tbl text;
  val text;
  target_startup uuid;
  found boolean;
begin
  if tg_op = 'UPDATE' then
    o := to_jsonb(old);
    if (o ->> 'startup_id') is distinct from (r ->> 'startup_id') then
      raise exception 'a record cannot move to another startup' using errcode = '23514';
    end if;
  end if;
  -- A stale screen must not add things to a startup that is in the bin (history rows are the one exception).
  if tg_op = 'INSERT' and tg_table_name <> 'hq_activity' and (r ->> 'startup_id') is not null then
    execute 'select exists (select 1 from public.hq_startups s where s.id = $1 and s.deleted_at is not null)'
      into found using (r ->> 'startup_id')::uuid;
    if found then
      raise exception 'startup not found' using errcode = '42501';
    end if;
  end if;
  foreach ref in array refs loop
    col := split_part(ref, ':', 1);
    tbl := split_part(ref, ':', 2);
    val := r ->> col;
    continue when val is null or val is not distinct from (o ->> col);
    if split_part(ref, ':', 3) = 's' then
      execute format('select t.startup_id from public.%I t where t.id = $1 and t.user_id = $2', tbl) into target_startup using val::uuid, new.user_id;
      if target_startup is null or target_startup::text is distinct from (r ->> 'startup_id') then
        raise exception '% not found in this startup', col using errcode = '42501';
      end if;
    else
      execute format('select exists (select 1 from public.%I t where t.id = $1 and t.user_id = $2)', tbl) into found using val::uuid, new.user_id;
      if not found then
        raise exception '% not found', col using errcode = '42501';
      end if;
    end if;
  end loop;
  return new;
end;
$$;

-- Like planner_before_update, except that moving only "last interaction" (done by a trigger when a conversation is
-- logged) keeps the version, so the customer form that is open at that moment can still be saved.
create or replace function public.hq_customer_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.user_id is distinct from old.user_id then
    raise exception 'user_id cannot change' using errcode = '42501';
  end if;
  new.created_at := old.created_at;
  if (to_jsonb(new) - array['last_interaction_at', 'version', 'updated_at']) = (to_jsonb(old) - array['last_interaction_at', 'version', 'updated_at']) then
    new.version := old.version;
    new.updated_at := old.updated_at;
  else
    new.version := old.version + 1;
    new.updated_at := clock_timestamp();
  end if;
  return new;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array['hq_startups', 'hq_projects', 'hq_milestones', 'hq_customers', 'hq_interactions', 'hq_opportunities',
                           'hq_experiments', 'hq_decisions', 'hq_metrics', 'hq_metric_values', 'hq_finance', 'hq_links'] loop
    -- Triggers of one kind run in name order: stamp, then derive, then check.
    execute format('create trigger %I before insert on public.%I for each row execute function public.planner_before_insert()', t || '_1_stamp_new', t);
    execute format('create trigger %I before update on public.%I for each row execute function public.%I()', t || '_1_stamp_edit', t,
                   case when t = 'hq_customers' then 'hq_customer_before_update' else 'planner_before_update' end);
    execute format('create trigger %I before insert or update on public.%I for each row execute function public.hq_check_refs()', t || '_3_refs', t);
  end loop;
  -- Comments are written by the person, so history rows are held to the same ownership check.
  create trigger hq_activity_3_refs before insert or update on public.hq_activity for each row execute function public.hq_check_refs();
  foreach t in array array['hq_interactions', 'hq_metric_values', 'hq_links'] loop
    execute format('create trigger %I before insert on public.%I for each row execute function public.hq_derive()', t || '_2_derive', t);
  end loop;
end;
$$;

-- Tasks: keep the HQ status and the planner's "done" tick in step, whichever one a client changed.
create or replace function public.planner_hq_sync()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  project_startup uuid;
begin
  if new.kind <> 'task' then
    new.startup_id := null;
    new.project_id := null;
    new.work_status := null;
    return new;
  end if;
  -- A subtask belongs where its parent does (a client that knows nothing about HQ sends only the parent).
  if new.parent_id is not null and new.startup_id is null and new.project_id is null then
    if tg_op = 'INSERT' or new.parent_id is distinct from old.parent_id then
      select p.startup_id, p.project_id into new.startup_id, new.project_id
        from public.planner_entries p where p.id = new.parent_id and p.user_id = new.user_id;
    end if;
  end if;
  if new.project_id is not null then
    if tg_op = 'UPDATE' and new.startup_id is distinct from old.startup_id and new.project_id is not distinct from old.project_id then
      -- Moved to another startup (or unlinked): the old project no longer applies.
      new.project_id := null;
    elsif tg_op = 'INSERT' or new.project_id is distinct from old.project_id then
      -- Looked up only when the project changes, so clean-up during an account deletion reads nothing.
      select p.startup_id into project_startup from public.hq_projects p where p.id = new.project_id and p.user_id = new.user_id;
      if project_startup is not null then
        new.startup_id := project_startup;
      end if;
    end if;
  end if;
  -- Written offline for a startup that has since gone to the bin: keep the task, as an ordinary one.
  if tg_op = 'INSERT' and new.startup_id is not null then
    if exists (select 1 from public.hq_startups s where s.id = new.startup_id and s.user_id = new.user_id and s.deleted_at is not null) then
      new.startup_id := null;
      new.project_id := null;
    end if;
  end if;
  if new.startup_id is null then
    new.work_status := null;
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.work_status in ('completed', 'cancelled') then
      new.completed_at := coalesce(new.completed_at, now());
    elsif new.completed_at is not null then
      new.work_status := 'completed';
    else
      new.work_status := coalesce(new.work_status, 'todo');
    end if;
  elsif new.work_status is null then
    new.work_status := case when new.completed_at is null then 'todo' else 'completed' end;
  elsif new.work_status is distinct from old.work_status then
    new.completed_at := case when new.work_status in ('completed', 'cancelled') then coalesce(new.completed_at, now()) end;
  elsif new.completed_at is not null and old.completed_at is null and new.work_status not in ('completed', 'cancelled') then
    new.work_status := 'completed';
  elsif new.completed_at is null and old.completed_at is not null and new.work_status in ('completed', 'cancelled') then
    new.work_status := 'todo';
  end if;
  return new;
end;
$$;

create trigger planner_entries_hq before insert or update on public.planner_entries
for each row execute function public.planner_hq_sync();

-- The owner check now covers the HQ references, and only looks at references that are new or changed.
create or replace function public.planner_check_owner()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  prev public.planner_entries;
begin
  if tg_op = 'UPDATE' then
    prev := old;
  end if;
  if new.list_id is not null and new.list_id is distinct from prev.list_id
     and not exists (select 1 from public.planner_lists l where l.id = new.list_id and l.user_id = new.user_id) then
    raise exception 'list not found' using errcode = '42501';
  end if;
  if new.parent_id is not null and new.parent_id is distinct from prev.parent_id
     and not exists (select 1 from public.planner_entries p where p.id = new.parent_id and p.user_id = new.user_id) then
    raise exception 'parent not found' using errcode = '42501';
  end if;
  if new.source_item_id is not null and new.source_item_id is distinct from prev.source_item_id
     and not exists (select 1 from public.items i where i.id = new.source_item_id and i.user_id = new.user_id) then
    raise exception 'item not found' using errcode = '42501';
  end if;
  if new.startup_id is not null and new.startup_id is distinct from prev.startup_id
     and not exists (select 1 from public.hq_startups s where s.id = new.startup_id and s.user_id = new.user_id) then
    raise exception 'startup not found' using errcode = '42501';
  end if;
  if new.project_id is not null and (new.project_id is distinct from prev.project_id or new.startup_id is distinct from prev.startup_id)
     and not exists (select 1 from public.hq_projects p where p.id = new.project_id and p.user_id = new.user_id and p.startup_id = new.startup_id) then
    raise exception 'project not found' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- History: creation, stage/status changes, delete and restore. Ordinary edits are not logged.
create or replace function public.hq_log()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  r jsonb := to_jsonb(new);
  o jsonb;
  entity text := tg_argv[0];
  startup uuid;
  title text;
  changes text[] := '{}';
  k text;
  act text;
begin
  -- Rows changed only because their parent was deleted or restored are not listed one by one.
  if coalesce(current_setting('hq.cascading', true), '') = '1' then
    return null;
  end if;
  startup := (r ->> case when entity = 'startup' then 'id' else 'startup_id' end)::uuid;
  if startup is null then
    return null;
  end if;
  title := case
    when entity = 'finance' then concat_ws(' ', r ->> 'kind', r ->> 'amount', r ->> 'currency')
    else left(coalesce(r ->> tg_argv[1], ''), 200)
  end;
  if tg_op = 'INSERT' then
    act := 'created';
  else
    o := to_jsonb(old);
    if (o ->> 'deleted_at') is null and (r ->> 'deleted_at') is not null then
      act := 'deleted';
    elsif (o ->> 'deleted_at') is not null and (r ->> 'deleted_at') is null then
      act := 'restored';
    else
      foreach k in array array['stage', 'status', 'work_status'] loop
        if (r ->> k) is distinct from (o ->> k) and (r ->> k) is not null then
          changes := changes || (k || ': ' || replace(coalesce(o ->> k, 'none'), '_', ' ') || ' → ' || replace(r ->> k, '_', ' '));
        end if;
      end loop;
      if cardinality(changes) = 0 then
        return null;
      end if;
      act := 'status';
      title := title || ' (' || array_to_string(changes, ', ') || ')';
    end if;
  end if;
  insert into public.hq_activity (user_id, startup_id, entity, entity_id, action, summary)
  values (new.user_id, startup, entity, new.id, act, title);
  return null;
end;
$$;

do $$
declare spec text;
begin
  foreach spec in array array['hq_startups:startup:name', 'hq_projects:project:name', 'hq_milestones:milestone:title',
                              'hq_customers:customer:name', 'hq_interactions:interaction:summary', 'hq_opportunities:opportunity:title',
                              'hq_experiments:experiment:title', 'hq_decisions:decision:title', 'hq_metrics:metric:name',
                              'hq_finance:finance:category', 'planner_entries:task:title'] loop
    execute format('create trigger %I after insert or update on public.%I for each row execute function public.hq_log(%L, %L)',
                   split_part(spec, ':', 1) || '_5_log', split_part(spec, ':', 1), split_part(spec, ':', 2), split_part(spec, ':', 3));
  end loop;
end;
$$;

-- Deleting a startup (or a customer, or a metric) takes its records to the bin with it; restoring brings back
-- exactly those, not ones deleted earlier.
create or replace function public.hq_cascade()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  child text;
  children text[];
  key text;
  outer_mark text := coalesce(current_setting('hq.cascading', true), '');
begin
  if old.deleted_at is not distinct from new.deleted_at then
    return null;
  end if;
  if tg_table_name = 'hq_startups' then
    key := 'startup_id';
    children := array['hq_projects', 'hq_milestones', 'hq_customers', 'hq_interactions', 'hq_opportunities', 'hq_experiments',
                      'hq_decisions', 'hq_metrics', 'hq_metric_values', 'hq_finance', 'planner_entries'];
  elsif tg_table_name = 'hq_customers' then
    key := 'customer_id';
    children := array['hq_interactions'];
  else
    key := 'metric_id';
    children := array['hq_metric_values'];
  end if;
  perform set_config('hq.cascading', '1', true);
  foreach child in array children loop
    if new.deleted_at is not null then
      execute format('update public.%I set deleted_at = $1 where %I = $2 and deleted_at is null', child, key) using new.deleted_at, new.id;
    else
      execute format('update public.%I set deleted_at = null where %I = $2 and deleted_at = $1', child, key) using old.deleted_at, new.id;
    end if;
  end loop;
  perform set_config('hq.cascading', outer_mark, true);
  return null;
end;
$$;

create trigger hq_startups_6_cascade after update on public.hq_startups for each row execute function public.hq_cascade();
create trigger hq_customers_6_cascade after update on public.hq_customers for each row execute function public.hq_cascade();
create trigger hq_metrics_6_cascade after update on public.hq_metrics for each row execute function public.hq_cascade();

-- Runs with the owner's rights: deleting an account removes conversations under the Supabase Auth role, which has no
-- rights on these tables (same reason as migration 000005). It only moves one timestamp on the parent customer, and a
-- conversation can only be written against the writer's own customer (checked before this runs).
create or replace function public.hq_touch_customer()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  target uuid := case when tg_op = 'DELETE' then old.customer_id else new.customer_id end;
begin
  update public.hq_customers c
     set last_interaction_at = (select max(i.happened_at) from public.hq_interactions i where i.customer_id = target and i.deleted_at is null)
   where c.id = target
     and c.last_interaction_at is distinct from (select max(i.happened_at) from public.hq_interactions i where i.customer_id = target and i.deleted_at is null);
  return null;
end;
$$;

create trigger hq_interactions_7_touch after insert or update or delete on public.hq_interactions
for each row execute function public.hq_touch_customer();

-- The startup's task list follows its name, and is hidden while the startup is archived.
create or replace function public.hq_startup_list()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.list_id is null then
    return null;
  end if;
  if (new.status = 'archived') is distinct from (old.status = 'archived') then
    update public.planner_lists set hidden = (new.status = 'archived') where id = new.list_id;
  end if;
  if new.name is distinct from old.name then
    begin
      update public.planner_lists set name = left(btrim(new.name), 80) where id = new.list_id;
    exception when unique_violation then
      null; -- another list already has that name; keep the old one
    end;
  end if;
  return null;
end;
$$;

create trigger hq_startups_7_list after update on public.hq_startups for each row execute function public.hq_startup_list();

-- ---------------------------------------------------------------------------
-- Row-level security: owners only, nothing for anonymous visitors
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['hq_startups', 'hq_projects', 'hq_milestones', 'hq_customers', 'hq_interactions', 'hq_opportunities',
                           'hq_experiments', 'hq_decisions', 'hq_metrics', 'hq_metric_values', 'hq_finance', 'hq_links', 'hq_activity'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t || '_owner', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Overview and search (run as the caller, so row-level security applies)
-- ---------------------------------------------------------------------------
create or replace function public.hq_overview(p_today date, p_tz text default 'Asia/Kolkata', p_startup uuid default null)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
with s as (
  select * from public.hq_startups where deleted_at is null and (p_startup is null or id = p_startup)
), live as (
  -- Archived startups drop out of the overall picture, but their own page still shows their work.
  select id from s where status <> 'archived' or p_startup is not null
), t as (
  select e.*, coalesce(e.start_date, (e.start_at at time zone p_tz)::date) as due_on
  from public.planner_entries e
  where e.kind = 'task' and e.deleted_at is null and e.startup_id in (select id from live)
), open_t as (
  select * from t where completed_at is null
), money as (
  select f.currency,
         coalesce(sum(f.amount) filter (where f.kind = 'revenue'), 0) as revenue,
         coalesce(sum(f.amount) filter (where f.kind = 'expense'), 0) as expense,
         coalesce(sum(f.amount) filter (where f.kind = 'investment'), 0) as investment,
         coalesce(sum(f.amount) filter (where f.kind = 'revenue' and date_trunc('month', f.happened_on) = date_trunc('month', p_today)), 0) as month_revenue,
         coalesce(sum(f.amount) filter (where f.kind = 'expense' and date_trunc('month', f.happened_on) = date_trunc('month', p_today)), 0) as month_expense
  from public.hq_finance f
  where f.deleted_at is null and f.startup_id in (select id from s)
  group by f.currency
), attention as (
  select 'task' as entity, id, startup_id, title, 'Overdue task' as reason, due_on from open_t where due_on < p_today
  union all
  select 'task', id, startup_id, title, 'Blocked', due_on from open_t where work_status = 'blocked' and (due_on is null or due_on >= p_today)
  union all
  select 'customer', c.id, c.startup_id, c.name, case when c.next_follow_up_on < p_today then 'Follow-up overdue' else 'Follow up today' end, c.next_follow_up_on
    from public.hq_customers c where c.deleted_at is null and c.startup_id in (select id from live)
     and c.next_follow_up_on <= p_today and c.stage not in ('won', 'lost', 'not_interested')
  union all
  select 'milestone', m.id, m.startup_id, m.title, 'Milestone overdue', m.due_on
    from public.hq_milestones m where m.deleted_at is null and m.startup_id in (select id from live)
     and m.due_on < p_today and m.status in ('planned', 'in_progress')
  union all
  select 'milestone', m.id, m.startup_id, m.title, 'Milestone due soon', m.due_on
    from public.hq_milestones m where m.deleted_at is null and m.startup_id in (select id from live)
     and m.due_on between p_today and p_today + 7 and m.status in ('planned', 'in_progress')
  union all
  select 'project', p.id, p.startup_id, p.name,
         case when p.status = 'blocked' then 'Blocked project' when p.target_on < p_today then 'Project overdue' else 'Project due soon' end, p.target_on
    from public.hq_projects p where p.deleted_at is null and p.startup_id in (select id from live)
     and (p.status = 'blocked' or (p.status in ('planned', 'active') and p.target_on <= p_today + 7))
  union all
  select 'experiment', x.id, x.startup_id, x.title,
         case when x.status = 'failed' then 'Failed: needs a decision' else 'Inconclusive: needs a decision' end, x.end_on
    from public.hq_experiments x where x.deleted_at is null and x.startup_id in (select id from live)
     and x.status in ('failed', 'inconclusive')
     and not exists (select 1 from public.hq_decisions d where d.experiment_id = x.id and d.deleted_at is null)
  union all
  select 'experiment', x.id, x.startup_id, x.title, 'Experiment past its end date', x.end_on
    from public.hq_experiments x where x.deleted_at is null and x.startup_id in (select id from live)
     and x.end_on < p_today and x.status = 'running'
  union all
  select 'decision', d.id, d.startup_id, d.title, 'Decision due for review', d.review_on
    from public.hq_decisions d where d.deleted_at is null and d.startup_id in (select id from live)
     and d.review_on <= p_today and d.status in ('proposed', 'accepted', 'under_review')
)
select jsonb_build_object(
  'startups', (select jsonb_build_object(
      'total', count(*),
      'active', count(*) filter (where status = 'active'),
      'validation', count(*) filter (where stage = 'validation' and status <> 'archived'),
      'not_started', count(*) filter (where status = 'not_started'),
      'paused', count(*) filter (where status = 'paused'),
      'archived', count(*) filter (where status = 'archived')) from s),
  'projects', (select jsonb_build_object('total', count(*), 'open', count(*) filter (where status in ('planned', 'active', 'blocked')))
      from public.hq_projects where deleted_at is null and startup_id in (select id from live)),
  'tasks', (select jsonb_build_object(
      'open', count(*) filter (where completed_at is null),
      'overdue', count(*) filter (where completed_at is null and due_on < p_today),
      'blocked', count(*) filter (where work_status = 'blocked'),
      'completed', count(*) filter (where work_status = 'completed')) from t),
  'milestones', (select jsonb_build_object('open', count(*) filter (where status in ('planned', 'in_progress')), 'done', count(*) filter (where status = 'done'))
      from public.hq_milestones where deleted_at is null and startup_id in (select id from live)),
  'experiments', (select jsonb_build_object('total', count(*), 'running', count(*) filter (where status = 'running'),
      'passed', count(*) filter (where status = 'passed'), 'failed', count(*) filter (where status = 'failed'))
      from public.hq_experiments where deleted_at is null and startup_id in (select id from live)),
  'customers', (select jsonb_build_object('total', count(*), 'won', count(*) filter (where stage = 'won'))
      from public.hq_customers where deleted_at is null and startup_id in (select id from live)),
  'conversations', (select jsonb_build_object('total', count(*), 'last_30_days', count(*) filter (where happened_at >= p_today - 30))
      from public.hq_interactions where deleted_at is null and startup_id in (select id from live)),
  'opportunities', jsonb_build_object(
      'open', (select count(*) from public.hq_opportunities where deleted_at is null and startup_id in (select id from live) and stage not in ('won', 'lost', 'not_interested')),
      'value', (select coalesce(jsonb_object_agg(currency, total), '{}'::jsonb) from (
          select currency, sum(value) as total from public.hq_opportunities
          where deleted_at is null and value is not null and startup_id in (select id from live) and stage not in ('won', 'lost', 'not_interested')
          group by currency) v)),
  'money', (select coalesce(jsonb_agg(to_jsonb(money) order by money.currency), '[]'::jsonb) from money),
  'attention', (select coalesce(jsonb_agg(to_jsonb(a)), '[]'::jsonb) from (select * from attention order by due_on nulls last limit 40) a),
  'priorities', (select coalesce(jsonb_agg(to_jsonb(p)), '[]'::jsonb) from (
      select id, startup_id, title, priority, work_status, due_on from open_t where priority in ('urgent', 'high')
      order by (priority = 'urgent') desc, due_on nulls last, title limit 10) p),
  'upcoming_milestones', (select coalesce(jsonb_agg(to_jsonb(u)), '[]'::jsonb) from (
      select id, startup_id, title, status, due_on from public.hq_milestones
      where deleted_at is null and startup_id in (select id from live) and due_on >= p_today and status in ('planned', 'in_progress')
      order by due_on, title limit 10) u),
  'activity', (select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) from (
      select id, startup_id, entity, entity_id, action, summary, created_at from public.hq_activity
      where startup_id in (select id from s) order by created_at desc limit 20) r)
)
$$;

create or replace function public.hq_search(p_q text, p_limit integer default 50)
returns table (entity text, id uuid, startup_id uuid, title text, snippet text, updated_at timestamptz)
language sql
stable
security invoker
set search_path = ''
as $$
with q as (
  select '%' || replace(replace(replace(p_q, '\', '\\'), '%', '\%'), '_', '\_') || '%' as pat
), s as (
  select * from public.hq_startups where deleted_at is null
), hits as (
  select 'startup'::text as entity, x.id, x.id as startup_id, x.name as title, left(coalesce(x.description, x.problem, ''), 160) as snippet, x.updated_at
    from s x, q where concat_ws(' ', x.name, x.description, x.problem, x.solution, x.industry, x.target_market, x.target_customer, x.business_model, x.founders, x.notes) ilike q.pat
  union all
  select 'project', x.id, x.startup_id, x.name, left(coalesce(x.description, ''), 160), x.updated_at
    from public.hq_projects x, q where x.deleted_at is null and concat_ws(' ', x.name, x.description) ilike q.pat
  union all
  select 'milestone', x.id, x.startup_id, x.title, left(coalesce(x.description, ''), 160), x.updated_at
    from public.hq_milestones x, q where x.deleted_at is null and concat_ws(' ', x.title, x.description) ilike q.pat
  union all
  select 'task', x.id, x.startup_id, x.title, left(coalesce(x.notes, ''), 160), x.updated_at
    from public.planner_entries x, q where x.deleted_at is null and x.startup_id is not null and concat_ws(' ', x.title, x.notes, array_to_string(x.labels, ' ')) ilike q.pat
  union all
  select 'customer', x.id, x.startup_id, x.name, left(concat_ws(' · ', x.company, x.role, x.email), 160), x.updated_at
    from public.hq_customers x, q where x.deleted_at is null and concat_ws(' ', x.name, x.company, x.role, x.email, x.phone, x.website, x.industry, x.location, x.customer_type, x.source, x.notes) ilike q.pat
  union all
  select 'interaction', x.id, x.startup_id, c.name, left(x.summary, 160), x.updated_at
    from public.hq_interactions x join public.hq_customers c on c.id = x.customer_id, q where x.deleted_at is null and x.summary ilike q.pat
  union all
  select 'opportunity', x.id, x.startup_id, x.title, left(coalesce(x.next_action, ''), 160), x.updated_at
    from public.hq_opportunities x, q where x.deleted_at is null and concat_ws(' ', x.title, x.next_action, x.notes) ilike q.pat
  union all
  select 'experiment', x.id, x.startup_id, x.title, left(coalesce(x.hypothesis, ''), 160), x.updated_at
    from public.hq_experiments x, q where x.deleted_at is null and concat_ws(' ', x.title, x.hypothesis, x.problem, x.segment, x.method, x.actual_result, x.conclusion) ilike q.pat
  union all
  select 'decision', x.id, x.startup_id, x.title, left(coalesce(x.chosen, x.context, ''), 160), x.updated_at
    from public.hq_decisions x, q where x.deleted_at is null and concat_ws(' ', x.title, x.context, x.problem, x.options, x.chosen, x.reasoning, x.risks) ilike q.pat
  union all
  select 'metric', x.id, x.startup_id, x.name, left(coalesce(x.description, ''), 160), x.updated_at
    from public.hq_metrics x, q where x.deleted_at is null and concat_ws(' ', x.name, x.unit, x.description) ilike q.pat
  union all
  select 'finance', x.id, x.startup_id, concat_ws(' ', x.kind, x.amount::text, x.currency), left(concat_ws(' · ', x.category, x.note), 160), x.updated_at
    from public.hq_finance x, q where x.deleted_at is null and concat_ws(' ', x.category, x.note) ilike q.pat
  union all
  select 'document', i.id, l.startup_id, coalesce(nullif(i.title, ''), nullif(i.link_title, ''), left(i.body, 80), initcap(i.type)), left(coalesce(i.body, i.url, ''), 160), i.updated_at
    from public.hq_links l join public.items i on i.id = l.item_id, q
   where i.deleted_at is null and concat_ws(' ', i.title, i.body, i.url, i.link_title, replace(l.category, '_', ' ')) ilike q.pat
)
select h.* from hits h
where h.startup_id in (select s.id from s)
order by h.updated_at desc
limit least(greatest(coalesce(p_limit, 50), 1), 100)
$$;

revoke all on function public.hq_overview(date, text, uuid) from public, anon;
grant execute on function public.hq_overview(date, text, uuid) to authenticated;
revoke all on function public.hq_search(text, integer) from public, anon;
grant execute on function public.hq_search(text, integer) to authenticated;
