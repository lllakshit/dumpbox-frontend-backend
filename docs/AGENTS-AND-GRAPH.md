# Agents and Graph

Two features that sit on top of everything else in DumpBox.

- **Agents** watch the public web on a schedule and write an update only when something really changed. They can suggest a task or event; nothing reaches the calendar or task list until the person approves it.
- **Graph** shows every capture, tag, task, event and agent update, and how they connect (tags, `[[wiki links]]`, entries made from a capture, entries approved from an update).

## Privacy boundary (the rule everything else follows)

The AI is used for two things only: searching the web for an agent's instruction, and comparing what it found with what the agent already knew. Everything else is plain code.

What the AI receives (see `src/lib/agents/privacy.ts`, the only place payloads are built):

| Sent | Never sent |
|---|---|
| The agent's instruction, with e-mail addresses, phone numbers, card/long numbers, PAN and Aadhaar removed | Notes, captures, files, tags, collections |
| Today's date | Tasks, events, calendar |
| The agent's own previous summary | E-mail, applications, tracker, Startup HQ |
| Text of public web pages it found | The person's name, e-mail or account id |

A unit test fails if a payload ever carries a key outside that list. Pages are fetched by code, not the AI: only http(s) on ports 80/443, no IP literals, every host resolved through `safeLookup` (`src/lib/safe-lookup.ts`, shared with link previews) so names pointing at private, loopback or metadata addresses are refused at connect time, every redirect re-checked, HTML/plain text only, 1.5 MB cap.

Code-only parts: the graph (`graph_data()` in SQL), `[[wiki link]]` parsing (a database trigger on save), the morning digest, approvals, schedules, URL de-duplication.

## How an agent run works

1. `.github/workflows/agents.yml` runs every 30 minutes (minutes 7 and 37) and calls `scripts/agents/run.mts due`.
2. It claims up to 10 due agents per pass, at most 3 per person (`next_run_at <= now`, or "Run now" pressed and the last run over an hour ago), one runner per agent (`running_since`, stale after 30 min). A stored schedule that cannot be read pauses the agent with a failed run that says why.
3. For each agent (`src/lib/agents/engine.ts`):
   - Groq `openai/gpt-oss-120b` with `browser_search` finds up to 15 sources.
   - URLs are normalised and checked against `seen_urls`. **Quiet-day gate:** no new URLs → a `quiet` run, no AI comparison, nothing written for the person.
   - Up to 6 new pages are fetched and reduced to text.
   - A second strict-JSON call compares them with `last_summary`. No real change → `quiet`. Real change → one `agent_briefs` row plus any `action_proposals`.
   - `next_run_at` always moves forward, even after a failure (a day ahead if the schedule cannot be read). Pages count as seen only after the update is saved. AI text is trimmed to the database's byte limits.
4. At 02:30 UTC (08:00 IST) `digest` mode writes one `agent_digests` row per person with new updates or waiting suggestions.

Runs older than 90 days are trimmed. Error messages are stripped of anything that looks like a key. The full error is kept only on the run (owner-only); the public Actions log gets the status and error code, never the AI's reply. The digest has its own concurrency group so a queued half-hourly run cannot cancel it.

The runner's own columns on `monitor_jobs` (`running_since`, `last_run_at`, `trigger_schedule_id`, `last_summary` except clearing it, a past `next_run_at`) can only be written by the runner; a database trigger refuses them from a signed-in person. "Run now" works at most once an hour per agent (429 otherwise).

## Approvals

`POST /v1/agents/proposals/{id}/approve` claims the proposal (pending → approved) before creating the entry, so a double tap creates one entry. If creating the entry fails, the proposal goes back to pending. An approval that died part-way (approved, no entry linked, over a minute old) can be approved or dismissed again. The new entry gets a `spawned_from` link to its update, which the graph shows. Dismissing an approved proposal is refused (409).

## Secrets and settings

| Name | Where | Used by |
|---|---|---|
| `GROQ_API_KEY` | GitHub Actions secret | runner (search + compare) |
| `SUPABASE_SECRET_KEY` | GitHub Actions secret | runner (writes runs, updates, digests) |
| `SUPABASE_URL` | GitHub Actions variable | runner |

On pull requests that touch agent files the workflow runs `check` mode: one live search and comparison with a fixed public instruction, no database.

## Moving to Trigger.dev later

The runner is plain functions (`runJob`, `digestHeadline`) with the store and AI passed in. To move: call the same functions from a Trigger.dev task, use `monitor_jobs.trigger_schedule_id` to keep the schedule id, and turn off the two cron lines in `agents.yml`.

## Graph data

`GET /v1/graph?limit=` calls `graph_data()` (security invoker, so RLS applies). Limits: 1,500 captures, 800 entries, 300 updates, 500 tags, 20,000 links. Node ids are `item:`, `tag:`, `entry:`, `brief:` and `ghost:<lower label>` (a `[[link]]` to a title that does not exist yet; it turns into a real link as soon as a capture with that title exists).

Web: `src/components/graph/GraphView.tsx` (react-force-graph-2d, loaded only in the browser). Settings (filters, groups, display, forces) are kept per device.
