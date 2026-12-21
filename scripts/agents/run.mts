#!/usr/bin/env node
/**
 * Agent runner (GitHub Actions, workflow "Agents"). Node runs this TypeScript file directly.
 *
 *   node scripts/agents/run.mts due      Runs every active agent whose time has come (or that was asked to run now).
 *   node scripts/agents/run.mts digest   Writes today's morning digest for everyone with unread updates or suggestions.
 *   node scripts/agents/run.mts check    Live check of the AI steps with a fixed public question. Touches no database.
 *
 * Env: GROQ_API_KEY (due, check); SUPABASE_URL + SUPABASE_SECRET_KEY (due, digest).
 * The AI only gets each agent's instruction, its previous summary and public pages (see src/lib/agents/privacy.ts).
 */
import { appendFileSync } from "node:fs"
import { createClient, type SupabaseClient } from "@supabase/supabase-js"
import { digestHeadline, runJob, todayIn, type JobRow, type Store } from "../../src/lib/agents/engine.ts"
import { scheduleProblem } from "../../src/lib/agents/cron.ts"
import { compareFindings, searchSources } from "../../src/lib/agents/groq.ts"

const env = process.env
const mode = process.argv[2] ?? "due"
// Rows below take their real owner from the parent job or brief (database trigger); this value is replaced.
const FROM_PARENT = "00000000-0000-0000-0000-000000000000"
const MAX_JOBS_PER_RUN = 10
/** One person's agents cannot fill a whole pass: at most this many each, the rest wait for the next pass. */
const MAX_JOBS_PER_USER = 3
/** "Run now" never runs an agent more than once an hour. */
const MIN_GAP_MINUTES = 60
const LOCK_MINUTES = 30
const KEEP_RUNS_DAYS = 90
const lines: string[] = []
const log = (m: string) => {
  console.log(m)
  lines.push(`- ${m}`)
}
const summary = (title: string) => {
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `### ${title}\n${lines.join("\n")}\n`)
}

function need(name: string): string {
  const v = env[name]
  if (!v) {
    console.error(`Missing ${name}`)
    process.exit(2)
  }
  return v
}

function admin(): SupabaseClient {
  return createClient(need("SUPABASE_URL"), need("SUPABASE_SECRET_KEY"), { auth: { persistSession: false, autoRefreshToken: false } })
}

function ai(key: string) {
  return {
    search: (instruction: string, today: string) => searchSources(key, instruction, today),
    compare: (input: Parameters<typeof compareFindings>[1]) => compareFindings(key, input),
  }
}

function check<T>(r: { data: T | null; error: { message: string } | null }, what: string): T {
  if (r.error) throw new Error(`${what}: ${r.error.message}`)
  return r.data as T
}

function store(db: SupabaseClient): Store {
  return {
    async startRun(jobId) {
      const r = await db.from("monitor_runs").insert({ job_id: jobId, user_id: FROM_PARENT }).select("id").single()
      return check(r, "start run").id as string
    },
    async finishRun(runId, patch) {
      check(await db.from("monitor_runs").update({ ...patch, finished_at: new Date().toISOString() }).eq("id", runId), "finish run")
    },
    async seen(jobId, urls) {
      if (!urls.length) return new Set()
      const r = await db.from("seen_urls").select("normalized_url").eq("job_id", jobId).in("normalized_url", urls)
      return new Set(check(r, "read seen URLs").map((x: { normalized_url: string }) => x.normalized_url))
    },
    async markSeen(jobId, rows) {
      if (!rows.length) return
      const r = await db
        .from("seen_urls")
        .upsert(rows.map((x) => ({ ...x, job_id: jobId, user_id: FROM_PARENT })), { onConflict: "job_id,normalized_url", ignoreDuplicates: true })
      check(r, "mark seen")
    },
    async saveBrief(b) {
      const r = await db.from("agent_briefs").insert({ ...b, user_id: FROM_PARENT }).select("id").single()
      return check(r, "save brief").id as string
    },
    async saveProposals(briefId, actions) {
      const rows = actions.map((a) => ({
        brief_id: briefId,
        user_id: FROM_PARENT,
        kind: a.kind,
        title: a.title,
        payload: { ...(a.date ? { date: a.date } : {}), ...(a.time ? { time: a.time } : {}), ...(a.notes ? { notes: a.notes } : {}) },
      }))
      check(await db.from("action_proposals").insert(rows), "save proposals")
    },
    async finishJob(jobId, patch) {
      check(await db.from("monitor_jobs").update({ ...patch, running_since: null, run_requested_at: null }).eq("id", jobId), "finish job")
    },
  }
}

async function due() {
  const key = need("GROQ_API_KEY")
  const db = admin()
  const now = new Date()
  const r = await db
    .from("monitor_jobs")
    .select("id, user_id, query_prompt, schedule_cron, timezone, last_summary, next_run_at, last_run_at")
    .eq("is_active", true)
    .or(`next_run_at.lte.${now.toISOString()},run_requested_at.not.is.null`)
    .order("next_run_at", { ascending: true, nullsFirst: true })
    .limit(MAX_JOBS_PER_RUN * 10)
  type DueRow = JobRow & { user_id: string; next_run_at: string | null; last_run_at: string | null }
  const gapCutoff = now.getTime() - MIN_GAP_MINUTES * 60_000
  const perUser = new Map<string, number>()
  const jobs = (check(r, "read due agents") as DueRow[])
    // A "Run now" press waits until an hour after the last run; a scheduled run is never held back.
    .filter((j) => (j.next_run_at && Date.parse(j.next_run_at) <= now.getTime()) || !j.last_run_at || Date.parse(j.last_run_at) <= gapCutoff)
    .filter((j) => {
      const n = perUser.get(j.user_id) ?? 0
      perUser.set(j.user_id, n + 1)
      return n < MAX_JOBS_PER_USER
    })
    .slice(0, MAX_JOBS_PER_RUN)
  log(`${jobs.length} agent(s) due`)
  const lockCutoff = new Date(now.getTime() - LOCK_MINUTES * 60_000).toISOString()
  let failed = 0
  for (const job of jobs) {
    const tag = `agent ${job.id.slice(0, 8)}`
    try {
      // Claim it, so two overlapping runners never run the same agent twice.
      const claim = await db
        .from("monitor_jobs")
        .update({ running_since: new Date().toISOString() })
        .eq("id", job.id)
        .or(`running_since.is.null,running_since.lt.${lockCutoff}`)
        .select("id")
      if (!check(claim, "claim agent").length) continue
      // The API checks schedules, but never trust a stored row: an unreadable one is paused, not retried forever.
      const problem = scheduleProblem(job.schedule_cron, job.timezone, now)
      if (problem) {
        check(
          await db.from("monitor_jobs").update({ is_active: false, running_since: null, run_requested_at: null }).eq("id", job.id),
          "pause agent",
        )
        check(
          await db.from("monitor_runs").insert({
            job_id: job.id,
            user_id: FROM_PARENT,
            status: "failed",
            error_message: `Paused: ${problem}. Fix the schedule and resume it.`,
            finished_at: new Date().toISOString(),
          }),
          "record paused agent",
        )
        failed++
        log(`${tag}: paused (bad schedule)`)
        continue
      }
      const result = await runJob(job, { store: store(db), ai: ai(key) })
      if (result.status === "failed") failed++
      // Public log: counts, ids and the error kind only. Never instruction text, findings or the AI's reply.
      log(`${tag}: ${result.status}, ${result.urlsChecked} checked, ${result.urlsNew} new, ${result.proposals} suggestion(s)${result.publicError ? ` (${result.publicError})` : ""}`)
    } catch (e) {
      failed++
      log(`${tag}: runner error (${e instanceof Error ? e.name : "Error"})`)
      // Never leave an agent locked at the front of the queue: release it and try again tomorrow.
      await db
        .from("monitor_jobs")
        .update({ running_since: null, next_run_at: new Date(now.getTime() + 86_400_000).toISOString() })
        .eq("id", job.id)
        .then(() => undefined, () => undefined)
    }
  }
  const cutoff = new Date(now.getTime() - KEEP_RUNS_DAYS * 86_400_000).toISOString()
  check(await db.from("monitor_runs").delete().lt("started_at", cutoff), "trim old runs")
  summary("Agents")
  if (failed && failed === jobs.length) process.exitCode = 1
}

async function digest() {
  const db = admin()
  const now = new Date()
  const briefs = check(await db.from("agent_briefs").select("id, user_id").eq("is_read", false).order("created_at", { ascending: false }).limit(5000), "read briefs") as { id: string; user_id: string }[]
  const props = check(await db.from("action_proposals").select("id, user_id").eq("status", "pending").order("created_at", { ascending: false }).limit(5000), "read proposals") as { id: string; user_id: string }[]
  const byUser = new Map<string, { briefs: string[]; proposals: string[] }>()
  for (const b of briefs) (byUser.get(b.user_id) ?? byUser.set(b.user_id, { briefs: [], proposals: [] }).get(b.user_id)!).briefs.push(b.id)
  for (const p of props) (byUser.get(p.user_id) ?? byUser.set(p.user_id, { briefs: [], proposals: [] }).get(p.user_id)!).proposals.push(p.id)
  let written = 0
  for (const [userId, d] of byUser) {
    const tz = (check(await db.from("monitor_jobs").select("timezone").eq("user_id", userId).limit(1), "read time zone") as { timezone: string }[])[0]?.timezone ?? "Asia/Kolkata"
    const row = {
      user_id: userId,
      digest_date: todayIn(tz, now),
      brief_ids: d.briefs.slice(0, 200),
      proposal_ids: d.proposals.slice(0, 200),
      headline: digestHeadline({ briefs: d.briefs.length, proposals: d.proposals.length }),
    }
    check(await db.from("agent_digests").upsert(row, { onConflict: "user_id,digest_date" }), "write digest")
    written++
  }
  log(`${written} digest(s) written`)
  summary("Morning digest")
}

async function liveCheck() {
  const key = need("GROQ_API_KEY")
  const today = new Date().toISOString().slice(0, 10)
  const instruction = "Latest stable release of the Node.js runtime and its release date"
  const sources = await searchSources(key, instruction, today)
  log(`search: ${sources.length} source(s)`)
  if (!sources.length) throw new Error("search returned no sources")
  const diff = await compareFindings(key, {
    instruction,
    today,
    previousSummary: null,
    pages: sources.slice(0, 3).map((s) => ({ url: s.url, title: s.title, text: s.snippet ?? s.title ?? s.url })),
  })
  log(`compare: has_real_change=${diff.has_real_change}, title ${diff.brief_title.length} chars, ${diff.proposed_actions.length} suggestion(s)`)
  summary("Agents live check")
}

const run = mode === "due" ? due : mode === "digest" ? digest : mode === "check" ? liveCheck : null
if (!run) {
  console.error(`Unknown mode ${mode}`)
  process.exit(2)
}
run().catch((e) => {
  console.error(e instanceof Error ? e.message : e)
  summary("Agents (failed)")
  process.exit(1)
})
