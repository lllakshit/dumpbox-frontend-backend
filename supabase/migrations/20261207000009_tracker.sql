-- Applications tracker: a two-way mirror of the job-search Google Sheet (5 tabs; the Dashboard tab is never synced).
-- One row per sheet row, keyed by (user, tab, record id such as AI-241). `data` holds every column by its Row 1
-- header, so nothing in the sheet is lost; the plain columns beside it are copies used for lists, filters and search.
--
-- Sync with the sheet (an Apps Script in the user's Google account, authenticated with a tracker sync key):
--   sheet → DumpBox  the script pushes edited rows (On edit) and every row now and then (full sync);
--   DumpBox → sheet  a change made here bumps `version`; the script pulls rows where version > synced_version,
--                    writes them into the sheet and acknowledges, which sets synced_version.
-- `synced_data` is the row as the sheet last had it, so a sheet edit and a DumpBox edit to different columns of the
-- same row are merged instead of one overwriting the other.

create table public.tracker_rows (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  tab text not null check (tab in ('ai', 'contract', 'startup', 'cold', 'manual')),
  record_id text not null check (record_id ~ '^[A-Z]{1,8}-[0-9]{1,7}$'),
  data jsonb not null default '{}' check (jsonb_typeof(data) = 'object' and octet_length(data::text) <= 100000),
  synced_data jsonb check (synced_data is null or jsonb_typeof(synced_data) = 'object'),
  company text not null default '' check (char_length(company) <= 500),
  role text not null default '' check (char_length(role) <= 500),
  status text not null default '' check (char_length(status) <= 100),
  url_norm text check (char_length(url_norm) <= 2000),
  cr_key text check (char_length(cr_key) <= 1000),
  found_on date,
  applied_on date,
  follow_up_on date,
  search_text text not null default '' check (octet_length(search_text) <= 120000),
  sheet_row integer check (sheet_row >= 2),
  version integer not null default 1 check (version >= 1),
  synced_version integer not null default 0 check (synced_version >= 0),
  pending_sheet boolean generated always as (version > synced_version) stored,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tracker_rows_user_tab_record_key unique (user_id, tab, record_id)
);

comment on table public.tracker_rows is 'Job-search tracker rows mirrored with the user''s Google Sheet (one row per sheet row).';
comment on column public.tracker_rows.data is 'Every sheet column by its Row 1 header (ID column excluded), as text; dates as DD-MMM-YYYY.';
comment on column public.tracker_rows.synced_data is 'The row as the sheet last had it (merge base for two-sided edits).';

create index tracker_rows_list_idx on public.tracker_rows (user_id, tab, updated_at desc) where deleted_at is null;
create index tracker_rows_follow_idx on public.tracker_rows (user_id, follow_up_on) where deleted_at is null;
create index tracker_rows_url_idx on public.tracker_rows (user_id, tab, url_norm) where deleted_at is null and url_norm is not null;
create index tracker_rows_cr_idx on public.tracker_rows (user_id, tab, cr_key) where deleted_at is null and cr_key is not null;
create index tracker_rows_pending_idx on public.tracker_rows (user_id) where pending_sheet;
create index tracker_rows_search_idx on public.tracker_rows using gin (search_text extensions.gin_trgm_ops);

create table public.tracker_sync_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  label text not null default 'Sheet script' check (char_length(btrim(label)) between 1 and 80),
  key_hash text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  last_push_at timestamptz,
  last_pull_at timestamptz
);
create index tracker_sync_keys_user_idx on public.tracker_sync_keys (user_id, created_at);

create or replace function public.tracker_touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;
create trigger tracker_rows_touch before update on public.tracker_rows for each row execute function public.tracker_touch();

alter table public.tracker_rows enable row level security;
alter table public.tracker_sync_keys enable row level security;

create policy tracker_rows_owner on public.tracker_rows for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy tracker_sync_keys_owner on public.tracker_sync_keys for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- The API checks every value against the sheet's columns and dropdowns, so people write through it, not directly.
revoke all on public.tracker_rows, public.tracker_sync_keys from anon;
revoke insert, update, delete on public.tracker_rows from authenticated;

alter publication supabase_realtime add table public.tracker_rows;
