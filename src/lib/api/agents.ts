import "server-only"
import type { SupabaseClient } from "@supabase/supabase-js"
import { z } from "zod"
import { nextRun, scheduleProblem } from "@/lib/agents/cron"
import { ensureLists, rowFromCreate, type CreateEntryInput } from "@/lib/api/planner"
import { ENTRY_COLUMNS } from "@/lib/planner/types"
import { addDays, fromWall, isWallDate, todayIn } from "@/lib/planner/time"
import { ApiError, fromDb } from "./http"

export const JOB_COLUMNS =
  "id, name, query_prompt, schedule_cron, timezone, is_active, last_summary, last_run_at, next_run_at, run_requested_at, running_since, version, created_at, updated_at"
export const RUN_COLUMNS = "id, job_id, status, urls_checked, urls_new, delta_detected, error_message, started_at, finished_at"
export const BRIEF_COLUMNS = "id, job_id, run_id, title, summary_md, sources, is_read, created_at"
export const PROPOSAL_COLUMNS = "id, brief_id, kind, title, suggested_at, payload, status, decided_at, result_entry_id, created_at"

const jobFields = {
  name: z.string().trim().min(1).max(120),
  query_prompt: z.string().trim().min(3).max(2000),
  schedule_cron: z.string().trim().max(100),
  timezone: z.string().trim().min(1).max(64),
  is_active: z.boolean(),
}

export const createJobSchema = z.object({
  name: jobFields.name,
  query_prompt: jobFields.query_prompt,
  schedule_cron: jobFields.schedule_cron.default("0 7 * * *"),
  timezone: jobFields.timezone.default("Asia/Kolkata"),
  is_active: jobFields.is_active.default(true),
})

export const patchJobSchema = z
  .object({
    name: jobFields.name,
    query_prompt: jobFields.query_prompt,
    schedule_cron: jobFields.schedule_cron,
    timezone: jobFields.timezone,
    is_active: jobFields.is_active,
    /** Clears what the agent already knows, so its next run reports everything again. */
    reset_summary: z.literal(true),
  })
  .partial()
  .extend({ version: z.number().int().positive().optional() })

function checkSchedule(cron: string, tz: string) {
  const problem = scheduleProblem(cron, tz)
  if (problem) throw new ApiError("validation_failed", problem, [{ path: "schedule_cron", message: problem }])
}

export async function getJob(db: SupabaseClient, id: string) {
  const { data, error } = await db.from("monitor_jobs").select(JOB_COLUMNS).eq("id", z.uuid().parse(id)).maybeSingle()
  if (error) throw fromDb(error)
  if (!data) throw new ApiError("not_found", "Agent not found")
  return data
}

export async function createJob(db: SupabaseClient, input: z.infer<typeof createJobSchema>) {
  checkSchedule(input.schedule_cron, input.timezone)
  const next = nextRun(input.schedule_cron, input.timezone, new Date())
  const { data, error } = await db
    .from("monitor_jobs")
    .insert({ ...input, next_run_at: next?.toISOString() ?? null })
    .select(JOB_COLUMNS)
    .single()
  if (error) throw fromDb(error)
  return data
}

export async function patchJob(db: SupabaseClient, id: string, input: z.infer<typeof patchJobSchema>) {
  const cur = await getJob(db, id)
  if (input.version && input.version !== cur.version) throw new ApiError("conflict", "This agent was changed elsewhere. Reload and try again.")
  const cron = input.schedule_cron ?? cur.schedule_cron
  const tz = input.timezone ?? cur.timezone
  const scheduleChanged = input.schedule_cron !== undefined || input.timezone !== undefined
  if (scheduleChanged) checkSchedule(cron, tz)
  const { reset_summary, ...fields } = input
  const patch: Record<string, unknown> = { ...fields }
  delete patch.version
  if (reset_summary) patch.last_summary = null
  // Turning an agent back on, or changing when it runs, starts from now (no burst of missed runs).
  if (scheduleChanged || (input.is_active === true && !cur.is_active)) patch.next_run_at = nextRun(cron, tz, new Date())?.toISOString() ?? null
  if (input.is_active === false) patch.run_requested_at = null
  if (!Object.keys(patch).length) return cur
  const { data, error } = await db.from("monitor_jobs").update(patch).eq("id", cur.id).select(JOB_COLUMNS).single()
  if (error) throw fromDb(error)
  return data
}

export async function requestRun(db: SupabaseClient, id: string) {
  const cur = await getJob(db, id)
  if (!cur.is_active) throw new ApiError("validation_failed", "Turn the agent on first")
  if (cur.run_requested_at) return cur
  // The shared AI key is not a free-for-all: one run an hour per agent, whatever the button says.
  if (cur.last_run_at && Date.now() - Date.parse(cur.last_run_at) < 60 * 60_000) {
    const at = new Date(Date.parse(cur.last_run_at) + 60 * 60_000)
    throw new ApiError("rate_limited", `It ran less than an hour ago. Run it again after ${at.toISOString().slice(11, 16)} UTC.`)
  }
  const { data, error } = await db.from("monitor_jobs").update({ run_requested_at: new Date().toISOString() }).eq("id", cur.id).select(JOB_COLUMNS).single()
  if (error) throw fromDb(error)
  return data
}

export const proposalDecisionSchema = z
  .object({
    kind: z.enum(["task", "event"]),
    title: z.string().trim().min(1).max(300),
    date: z.string().refine(isWallDate, "Must be a date (YYYY-MM-DD)").nullable(),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Must be HH:MM").nullable(),
    list_id: z.uuid().nullable(),
    time_zone: z.string().max(64),
  })
  .partial()

type Proposal = {
  id: string
  brief_id: string
  kind: "task" | "event"
  title: string
  payload: { date?: string; time?: string; notes?: string }
  status: "pending" | "approved" | "dismissed"
  decided_at: string | null
  result_entry_id: string | null
}

/** The planner entry an approved proposal becomes. The person's edits (title, date, time) win over the suggestion. */
export function entryFromProposal(p: Proposal, briefTitle: string, edits: z.infer<typeof proposalDecisionSchema>, fallbackTz: string): CreateEntryInput {
  const kind = edits.kind ?? p.kind
  const date = edits.date !== undefined ? edits.date : (p.payload.date ?? null)
  const time = edits.time !== undefined ? edits.time : (p.payload.time ?? null)
  const tz = edits.time_zone ?? fallbackTz
  if (kind === "event" && !date) throw new ApiError("validation_failed", "Pick a date for this event", [{ path: "date", message: "Required for an event" }])
  const notes = [p.payload.notes, `Suggested by an agent: ${briefTitle}`].filter(Boolean).join("\n\n").slice(0, 5000)
  const base = { kind, title: edits.title ?? p.title, notes, list_id: edits.list_id ?? undefined, time_zone: tz } as CreateEntryInput
  if (!date) return base
  if (!time) return { ...base, all_day: true, start_date: date, ...(kind === "event" ? { end_date: date } : {}) }
  const start = fromWall(date, time, tz)
  return { ...base, all_day: false, start_at: start.toISOString(), ...(kind === "event" ? { end_at: new Date(start.getTime() + 3_600_000).toISOString() } : {}) }
}

/**
 * Approves a suggestion: claims it first (so a double tap or a retry makes one entry), creates the task or event as
 * the person, then records where it came from. If the entry cannot be made, the suggestion goes back to pending.
 */
export async function approveProposal(db: SupabaseClient, userId: string, id: string, edits: z.infer<typeof proposalDecisionSchema>) {
  const pid = z.uuid().parse(id)
  const { data: cur, error: readErr } = await db.from("action_proposals").select(`${PROPOSAL_COLUMNS}, agent_briefs(title, job_id, monitor_jobs(timezone))`).eq("id", pid).maybeSingle()
  if (readErr) throw fromDb(readErr)
  if (!cur) throw new ApiError("not_found", "Suggestion not found")
  const p = cur as unknown as Proposal & { agent_briefs: { title: string; monitor_jobs: { timezone: string } | null } | null }
  if (p.status === "approved" && p.result_entry_id) return { proposal: stripJoin(p), entry: await readEntry(db, p.result_entry_id), created: false }
  if (p.status === "approved") {
    // Another tap is still working on it, unless that attempt died part-way: then it is pending again.
    if (!isStuck(p)) throw new ApiError("conflict", "Already being approved")
    const reset = await db.from("action_proposals").update({ status: "pending", decided_at: null }).eq("id", pid).eq("status", "approved").is("result_entry_id", null).select("id")
    if (reset.error) throw fromDb(reset.error)
  }
  if (p.status === "dismissed") throw new ApiError("conflict", "This suggestion was dismissed")

  const input = entryFromProposal(p, p.agent_briefs?.title ?? "update", edits, p.agent_briefs?.monitor_jobs?.timezone ?? "Asia/Kolkata")
  const claim = await db.from("action_proposals").update({ status: "approved", decided_at: new Date().toISOString() }).eq("id", pid).eq("status", "pending").select("id")
  if (claim.error) throw fromDb(claim.error)
  if (!claim.data?.length) throw new ApiError("conflict", "Already being approved")

  // Until the entry exists, any failure puts the suggestion back to pending so it can be tried again.
  const release = () => db.from("action_proposals").update({ status: "pending", decided_at: null }).eq("id", pid).is("result_entry_id", null).then(() => undefined, () => undefined)
  let ins
  try {
    const lists = await ensureLists(db)
    ins = await db.from("planner_entries").insert(rowFromCreate(input, lists)).select(ENTRY_COLUMNS).single()
  } catch (e) {
    await release()
    throw e
  }
  if (ins.error) {
    await release()
    throw fromDb(ins.error)
  }
  const entry = ins.data as unknown as { id: string }
  let done = await db.from("action_proposals").update({ result_entry_id: entry.id }).eq("id", pid).select(PROPOSAL_COLUMNS).single()
  if (done.error) done = await db.from("action_proposals").update({ result_entry_id: entry.id }).eq("id", pid).select(PROPOSAL_COLUMNS).single()
  if (done.error) throw fromDb(done.error)
  // Provenance for the graph: this task/event came from that brief.
  await db.from("entity_links").insert({ user_id: userId, source_type: "entry", source_id: entry.id, target_type: "brief", target_id: p.brief_id, relation: "spawned_from" })
  return { proposal: done.data, entry: ins.data, created: true }
}

/** An approval that never got its entry linked a minute later died part-way (timeout, lost connection). */
const STUCK_MS = 60_000
function isStuck(p: { status: string; result_entry_id: string | null; decided_at: string | null }) {
  return p.status === "approved" && !p.result_entry_id && (!p.decided_at || Date.now() - Date.parse(p.decided_at) > STUCK_MS)
}

export async function dismissProposal(db: SupabaseClient, id: string) {
  const pid = z.uuid().parse(id)
  const dismiss = (from: "pending" | "approved") => {
    let q = db.from("action_proposals").update({ status: "dismissed", decided_at: new Date().toISOString() }).eq("id", pid).eq("status", from)
    if (from === "approved") q = q.is("result_entry_id", null)
    return q.select(PROPOSAL_COLUMNS)
  }
  const { data, error } = await dismiss("pending")
  if (error) throw fromDb(error)
  if (data?.length) return data[0]
  const { data: cur } = await db.from("action_proposals").select(PROPOSAL_COLUMNS).eq("id", pid).maybeSingle()
  if (!cur) throw new ApiError("not_found", "Suggestion not found")
  if (isStuck(cur)) {
    const again = await dismiss("approved")
    if (again.error) throw fromDb(again.error)
    if (again.data?.length) return again.data[0]
  }
  if (cur.status === "approved") throw new ApiError("conflict", "This suggestion was already approved")
  return cur
}

async function readEntry(db: SupabaseClient, id: string) {
  const { data } = await db.from("planner_entries").select(ENTRY_COLUMNS).eq("id", id).maybeSingle()
  return data
}

function stripJoin<T extends Record<string, unknown>>(p: T) {
  const rest: Record<string, unknown> = { ...p }
  delete rest.agent_briefs
  return rest
}

/** Today's digest for the person (if one was written) and what is waiting now. */
export async function digest(db: SupabaseClient, tz: string) {
  const today = todayIn(tz)
  const [row, unread, pending] = await Promise.all([
    db.from("agent_digests").select("id, digest_date, headline, brief_ids, proposal_ids, is_read, created_at").gte("digest_date", addDays(today, -1)).order("digest_date", { ascending: false }).limit(1).maybeSingle(),
    db.from("agent_briefs").select("id", { count: "exact", head: true }).eq("is_read", false),
    db.from("action_proposals").select("id", { count: "exact", head: true }).eq("status", "pending"),
  ])
  for (const r of [row, unread, pending]) if (r.error) throw fromDb(r.error)
  return { today, digest: row.data, unread_briefs: unread.count ?? 0, pending_proposals: pending.count ?? 0 }
}
