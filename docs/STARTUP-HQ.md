# Startup HQ

One private workspace for a founder's ventures. Web: sidebar → **Startup HQ**. Phone: card at the top of **Browse**.

## What is in it

| Section | What it holds |
|---|---|
| Overview | Counts, money per currency, what needs attention, priorities, upcoming milestones, history |
| Portfolio | Every startup, with stage (Idea → Growth) and status (Not started, Active, Paused, Archived) kept apart |
| Projects & Execution | Projects, startup tasks (list and board), timeline; "Calendar" opens the normal calendar |
| Customers & CRM | Pipeline numbers, customers with conversations and follow-up dates, opportunities with a board |
| Validation Lab | Experiments: hypothesis, criteria, evidence, result, conclusion |
| Knowledge & Documents | DumpBox captures linked to a startup or one of its records |
| Decisions & Roadmaps | Decision log with review dates; milestones by month and horizon |
| Metrics & Finance | Metrics with readings over time; revenue, expenses, investment, net cash movement |

Each startup has its own workspace with the same things filtered to it.

## How it fits the rest of DumpBox

- **Tasks are planner tasks** (`planner_entries` with `startup_id`, `project_id`, `work_status`, `priority`,
  `planned_start`, `labels`). They show in Tasks and Calendar, in a task list per startup, and use the same
  reminders and repeat rules. Status and the done tick stay in step whichever side changes. Subtasks follow their
  parent's startup and project.
- **Documents are captures** (`hq_links`). Removing a link never deletes the capture.
- Export (`/v1/export`) includes a `startup_hq` block. Deleting the account removes everything.

## Data model

```mermaid
erDiagram
  hq_startups ||--o{ hq_projects : has
  hq_startups ||--o{ hq_milestones : has
  hq_startups ||--o{ hq_customers : has
  hq_startups ||--o{ hq_experiments : has
  hq_startups ||--o{ hq_decisions : has
  hq_startups ||--o{ hq_metrics : has
  hq_startups ||--o{ hq_finance : has
  hq_startups ||--o{ hq_opportunities : has
  hq_startups ||--o{ hq_activity : logs
  hq_startups ||--o{ hq_links : attaches
  hq_projects |o--o{ hq_milestones : groups
  hq_projects |o--o{ hq_experiments : groups
  hq_projects |o--o{ hq_decisions : groups
  hq_experiments |o--o{ hq_decisions : informs
  hq_customers ||--o{ hq_interactions : "talked to"
  hq_customers |o--o{ hq_opportunities : "may buy"
  hq_customers |o--o{ hq_finance : "money from or to"
  hq_opportunities |o--o{ hq_finance : "led to"
  hq_metrics ||--o{ hq_metric_values : readings
  hq_startups |o--o{ planner_entries : tasks
  hq_projects |o--o{ planner_entries : tasks
  items ||--o{ hq_links : "is attached"
```

| Table | Notes |
|---|---|
| `hq_startups` | Stage, status, priority, description fields, logo (a capture), its task list |
| `hq_projects`, `hq_milestones` | Milestones can depend on another milestone |
| `hq_customers`, `hq_interactions`, `hq_opportunities` | `last_interaction_at` is kept from the conversations |
| `hq_experiments`, `hq_decisions` | A decision can be superseded by another |
| `hq_metrics`, `hq_metric_values` | Readings carry a date, source and note |
| `hq_finance` | `revenue`, `expense` or `investment`; amount and currency |
| `hq_links` | A capture attached to a startup and at most one of project, customer, experiment, decision, money record or task |
| `hq_activity` | History and comments, written by triggers and by `POST /v1/hq/activity` |

Every record table has `version` (edit conflicts) and `deleted_at` (bin). `hq_links` and `hq_activity` have no bin.

## API

All routes need the signed-in user's bearer token. Full shapes are in `/v1/openapi.json`.

| Route | Does |
|---|---|
| `GET, POST /v1/hq/{resource}` | List (filters + cursor) and create |
| `GET, PATCH, DELETE /v1/hq/{resource}/{id}` | Read, change (`base_version`), bin; `PATCH {"deleted": false}` restores |
| `GET /v1/hq/overview` | Counts, attention list, priorities, history (`today`, `tz`, optional `startup_id`) |
| `GET /v1/hq/search?q=` | Startups, records, tasks and linked captures |
| `GET /v1/hq/schema` | Fields and choices, so clients draw their own forms |
| `GET, POST /v1/hq/links`, `PATCH, DELETE /v1/hq/links/{id}` | Attach, recategorise, pin, detach captures |
| `GET, POST /v1/hq/activity` | History and comments |

`{resource}`: `startups`, `projects`, `milestones`, `customers`, `interactions`, `opportunities`, `experiments`,
`decisions`, `metrics`, `metric-values`, `finance`. Tasks use the planner endpoints, which accept the extra fields.

## Permissions

- Owner only. Row-level security on every `hq_` table (`user_id = auth.uid()` for read and write); nothing is
  granted to anonymous visitors. `hq_overview` and `hq_search` run as the caller.
- Every reference (startup, project, customer, capture, task) must belong to the same person and the same startup.
  The database checks this, not only the API.
- Nothing can be added under a binned startup, customer or metric.
- Delete is a soft delete that can be restored; binning a startup takes its records and tasks with it, and restore
  brings back only what went with it. Binned rows are purged with the rest of the bin.
- Money is never added across currencies. INR is the default.
- No sample data, no AI features.

## Code map

| Where | What |
|---|---|
| `supabase/migrations/20261209000010_startup_hq.sql` | Tables, triggers, RLS, overview and search functions |
| `src/lib/hq/schema.ts` | One description of every record type: drives validation, web forms and phone forms |
| `src/lib/api/hq.ts`, `src/app/v1/hq/` | API |
| `src/lib/api/planner.ts` | Startup fields on tasks and the per-startup task list |
| `src/components/hq/` | Web: `HqView` (navigation), `overview`, `records`, `planning`, `tasks`, `documents`, `parts` |
| `supabase/tests/database/hq.test.sql`, `tests/api/hq.test.ts` | Tests |

Web addresses are `?hq=<section>` or `?hq=<startupId>.<tab>`, so Back, reload and bookmarks work.

### Phone (`dumpbox-mobile-app`)

| Where | What |
|---|---|
| `lib/src/hq/hq_models.dart` | Models, `/v1/hq` calls, in-memory cache |
| `lib/src/hq/ui/` | Home, startup workspace, lists, schema-driven editor, tasks, documents, notes |
| `test/hq_test.dart` | Widget and model tests |

Tasks work offline through the planner's own sync. The other HQ screens need a connection.

## Setup and tests

```bash
supabase db reset --local && supabase test db
```

```bash
npm run typecheck && npm run lint && npm test
```

```bash
NEXT_PUBLIC_APP_URL=http://localhost:3055 npm run build
```

`npm run test:api` needs the built app running and `.env.local` loaded, with `API_BASE` set to its address.
No new environment variables or storage buckets.

## Adding a field

1. A new migration adds the column (never edit an applied migration).
2. One line in `src/lib/hq/schema.ts`.

The web form, the API validation and the phone form pick it up. Add it to `hq_search` if it should be searchable.

## Releasing

The migration only adds things, so apply it **before** merging the code: run the `migrate` workflow on the branch,
then merge (Vercel deploys `main` at once). To back out, revert the merge; the added tables can stay.

## Not built

- Other members, roles and task assignees. The product is single-owner.
- Your own list of startup stages (the list is fixed).
- Notifications for follow-ups, milestones, experiment end dates or decision reviews. They show under
  "Attention required"; only tasks send reminders.
- Offline use of the phone's HQ screens other than tasks.
- Paged export: all HQ rows go out in the first page, so a very large HQ could pass the response size limit.

## Later

1. Reminders for follow-ups and review dates through the existing planner reminders.
2. Paged export of HQ data.
3. Offline cache of HQ records on the phone.
4. Members and roles, if someone joins.
