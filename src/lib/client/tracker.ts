"use client"
import { call } from "./api"
import type { TabKey } from "@/lib/tracker/schema"

export type TrackerRow = {
  id: string
  tab: TabKey
  record_id: string
  data: Record<string, string>
  company: string
  role: string
  status: string
  follow_up_on: string | null
  applied_on: string | null
  found_on: string | null
  sheet_row: number | null
  version: number
  synced_version: number
  /** Changed in DumpBox and not in the sheet yet. */
  pending_sheet: boolean
  created_at: string
  updated_at: string
}

export type TabSummary = { tab: TabKey; total: number; by_status: Record<string, number>; due: number; overdue: number; pending_sheet: number }
export type TrackerSummary = { today: string; tabs: TabSummary[]; sheet: { connected: boolean; last_push_at: string | null; last_pull_at: string | null } }
export type SyncKey = { id: string; label: string; created_at: string; last_used_at: string | null; last_push_at?: string | null; last_pull_at?: string | null }

/** Today on this device, YYYY-MM-DD (follow-ups are due by the person's own calendar). */
export function localToday() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

export const trackerApi = {
  rows: (tab: TabKey, q: string, status: string) => {
    const p = new URLSearchParams({ tab, today: localToday() })
    if (q.trim()) p.set("q", q.trim())
    if (status) p.set("status", status)
    return call<{ rows: TrackerRow[]; today: string }>("GET", `/v1/tracker/rows?${p}`)
  },
  due: (q: string) => {
    const p = new URLSearchParams({ due: "1", today: localToday() })
    if (q.trim()) p.set("q", q.trim())
    return call<{ rows: TrackerRow[]; today: string }>("GET", `/v1/tracker/rows?${p}`)
  },
  row: (id: string) => call<{ row: TrackerRow }>("GET", `/v1/tracker/rows/${id}`),
  create: (tab: TabKey, data: Record<string, string>) => call<{ row: TrackerRow; duplicate_of: string | null }>("POST", "/v1/tracker/rows", { tab, data }),
  update: (id: string, data: Record<string, string>, base_version: number) => call<{ row: TrackerRow }>("PATCH", `/v1/tracker/rows/${id}`, { data, base_version }),
  summary: () => call<TrackerSummary>("GET", `/v1/tracker/summary?today=${localToday()}`),
  keys: () => call<{ keys: SyncKey[] }>("GET", "/v1/tracker/sync-keys"),
  createKey: (label: string) => call<SyncKey & { key: string; api_url: string }>("POST", "/v1/tracker/sync-keys", { label }),
  deleteKey: (id: string) => call<void>("DELETE", `/v1/tracker/sync-keys?id=${id}`),
}

const GOOD = new Set(["Interview", "Final Interview", "Offer", "Won", "Replied", "Meeting", "Assessment", "Negotiation", "Proposal", "Proposal Sent", "Qualified", "Shortlisted"])
const BAD = new Set(["Rejected", "Lost", "Withdrawn", "Closed", "No Response"])

/** Chip colours: moving forward, ended, or neither. */
export function statusTone(status: string): "good" | "bad" | "plain" {
  return GOOD.has(status) ? "good" : BAD.has(status) ? "bad" : "plain"
}

/** "Today", "Tomorrow", "3 days late", or "12 Dec". */
export function followLabel(iso: string, today: string): { text: string; tone: "late" | "today" | "soon" | "later" } {
  const days = Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000)
  if (days < 0) return { text: `${-days} day${days === -1 ? "" : "s"} late`, tone: "late" }
  if (days === 0) return { text: "Today", tone: "today" }
  if (days === 1) return { text: "Tomorrow", tone: "soon" }
  const d = new Date(`${iso}T00:00:00Z`)
  return { text: d.toLocaleDateString(undefined, { day: "numeric", month: "short", timeZone: "UTC" }), tone: days <= 7 ? "soon" : "later" }
}

export function ago(iso: string | null) {
  if (!iso) return "never"
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000)
  if (s < 60) return "just now"
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" })
}
