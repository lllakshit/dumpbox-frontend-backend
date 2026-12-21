"use client"
import { call } from "./api"

export type Job = {
  id: string
  name: string
  query_prompt: string
  schedule_cron: string
  timezone: string
  is_active: boolean
  last_summary: string | null
  last_run_at: string | null
  next_run_at: string | null
  run_requested_at: string | null
  running_since: string | null
  version: number
  created_at: string
  updated_at: string
}
export type Run = { id: string; job_id: string; status: "running" | "quiet" | "updated" | "failed"; urls_checked: number; urls_new: number; delta_detected: boolean; error_message: string | null; started_at: string; finished_at: string | null }
export type Proposal = {
  id: string
  brief_id: string
  kind: "task" | "event"
  title: string
  payload: { date?: string; time?: string; notes?: string }
  status: "pending" | "approved" | "dismissed"
  decided_at: string | null
  result_entry_id: string | null
  created_at: string
  brief_title?: string | null
}
export type Brief = { id: string; job_id: string; run_id: string | null; title: string; summary_md: string; sources: { url: string; title: string | null }[]; is_read: boolean; created_at: string; proposals: Proposal[] }
export type Digest = { today: string; digest: { id: string; digest_date: string; headline: string; is_read: boolean; brief_ids: string[]; proposal_ids: string[] } | null; unread_briefs: number; pending_proposals: number }
export type JobInput = { name: string; query_prompt: string; schedule_cron: string; timezone: string; is_active?: boolean }
export type Decision = { kind?: "task" | "event"; title?: string; date?: string | null; time?: string | null; time_zone?: string }

export type GraphNode = {
  id: string
  type: "note" | "attachment" | "tag" | "task" | "event" | "brief" | "ghost"
  label: string
  subtype?: string
  archived?: boolean
  done?: boolean
  unread?: boolean
  date?: string | null
  color?: string | null
  at?: string
}
export type GraphLink = { source: string; target: string; relation: "mentions" | "tagged" | "spawned_from" | "attached_to" }
export type GraphData = { nodes: GraphNode[]; links: GraphLink[]; truncated: boolean }

export const agentsApi = {
  jobs: () => call<{ jobs: Job[] }>("GET", "/v1/agents/jobs"),
  create: (input: JobInput) => call<{ job: Job }>("POST", "/v1/agents/jobs", input),
  update: (id: string, patch: Partial<JobInput> & { version?: number; reset_summary?: true }) => call<{ job: Job }>("PATCH", `/v1/agents/jobs/${id}`, patch),
  remove: (id: string) => call<void>("DELETE", `/v1/agents/jobs/${id}`),
  runNow: (id: string) => call<{ job: Job }>("POST", `/v1/agents/jobs/${id}/run`),
  runs: (id: string) => call<{ runs: Run[] }>("GET", `/v1/agents/jobs/${id}/runs`),
  briefs: (unread = false) => call<{ briefs: Brief[] }>("GET", `/v1/agents/briefs${unread ? "?unread=1" : ""}`),
  markBrief: (id: string, is_read: boolean) => call<{ brief: Brief }>("PATCH", `/v1/agents/briefs/${id}`, { is_read }),
  markAllRead: () => call<{ updated: number }>("PATCH", "/v1/agents/briefs", { is_read: true }),
  removeBrief: (id: string) => call<void>("DELETE", `/v1/agents/briefs/${id}`),
  approve: (id: string, d: Decision) => call<{ proposal: Proposal; entry: { id: string }; created: boolean }>("POST", `/v1/agents/proposals/${id}/approve`, d),
  dismiss: (id: string) => call<{ proposal: Proposal }>("POST", `/v1/agents/proposals/${id}/dismiss`),
  digest: (tz: string) => call<Digest>("GET", `/v1/agents/digest?tz=${encodeURIComponent(tz)}`),
  digestSeen: (id: string) => call<{ ok: true }>("POST", "/v1/agents/digest", { id }),
  graph: () => call<GraphData>("GET", "/v1/graph"),
}

/** Ready-made schedules; "custom" keeps whatever cron was typed. */
export const SCHEDULES: { label: string; cron: (time: string) => string }[] = [
  { label: "Every day", cron: (t) => cronAt(t, "*") },
  { label: "Weekdays", cron: (t) => cronAt(t, "1-5") },
  { label: "Every Monday", cron: (t) => cronAt(t, "1") },
  { label: "Every 6 hours", cron: () => "0 */6 * * *" },
  { label: "Every 12 hours", cron: () => "0 */12 * * *" },
]

function cronAt(time: string, days: string) {
  const [h, m] = (time || "07:00").split(":").map(Number)
  return `${m || 0} ${h || 0} * * ${days}`
}

/** Links an agent cites: only http(s), so a reply can never smuggle in a javascript: link. */
export function safeHref(url: string): string | null {
  try {
    const u = new URL(url)
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null
  } catch {
    return null
  }
}
