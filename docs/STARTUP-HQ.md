# Startup HQ

One private workspace for a founder's ventures. Web: sidebar → **Startup HQ**. Phone: card at the top of **Browse**.

## What is in it

| Section | What it holds |
|---|---|
| Overview | Counts, money per currency, what needs attention, priorities, upcoming milestones, history |
| Portfolio | Every startup, with stage (Idea → Growth) and status (Not started, Active, Paused, Archived) kept apart |
| Projects & Execution | Projects, startup tasks (list and board), timeline; "Calendar" opens the normal calendar |
| Customers & CRM | Customers with conversations and follow-up dates, opportunities with a pipeline board |
| Validation Lab | Experiments: hypothesis, criteria, result, conclusion |
| Knowledge & Documents | DumpBox captures linked to a startup or one of its records |
| Decisions & Roadmaps | Decision log with review dates; milestones by month and horizon |
| Metrics & Finance | Metrics with readings over time; revenue, expenses, investment |

Each startup has its own workspace with the same things filtered to it.

## How it fits the rest of DumpBox

- **Tasks are planner tasks** (`planner_entries` with `startup_id`, `project_id`, `work_status`, `priority`,
  `planned_start`, `labels`). They show in Tasks and Calendar, in a task list named after the startup, and use the
  same reminders and repeat rules. Status and the done tick stay in step whichever side changes.
- **Documents are captures** (`hq_links`). Removing a link never deletes the capture.
- Export (`/v1/export`) includes a `startup_hq` block. Deleting the account removes everything.

## Rules

- Owner only: row-level security on every `hq_` table, and every reference must belong to the same person and the
  same startup (checked in the database, not only in the API).
- Delete is a soft delete that can be restored; deleting a startup takes its records and tasks with it, and restore
  brings back only what went with it. Deleted rows are purged with the rest of the bin.
- Money is never added across currencies. INR is the default.
- No sample data, no AI features.

## Code map

| Where | What |
|---|---|
| `supabase/migrations/20261209000010_startup_hq.sql` | Tables, checks, overview and search functions |
| `src/lib/hq/schema.ts` | One description of every record type: drives validation, web forms and phone forms |
| `src/lib/api/hq.ts`, `src/app/v1/hq/` | API (documented in `/v1/openapi.json`) |
| `src/components/hq/` | Web screens |
| `supabase/tests/database/hq.test.sql`, `tests/api/hq.test.ts` | Tests |

## Adding a field

1. A new migration adds the column (never edit an applied migration).
2. One line in `src/lib/hq/schema.ts`.

The web form, the API validation and the phone form pick it up. Add it to `hq_search` if it should be searchable.

## Releasing

The migration only adds things, so apply it **before** merging the code: run the `migrate` workflow on the branch,
then merge (Vercel deploys `main` at once).
