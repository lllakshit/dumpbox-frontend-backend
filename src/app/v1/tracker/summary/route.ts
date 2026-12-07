import { requireUser } from "@/lib/api/auth"
import { todayIst } from "@/lib/api/tracker"
import { fromDb, handler, ok, searchParams } from "@/lib/api/http"
import { CLOSED_STATUSES, TABS } from "@/lib/tracker/schema"

type Light = { tab: string; status: string; follow_up_on: string | null; pending_sheet: boolean }

/**
 * GET /v1/tracker/summary?today=YYYY-MM-DD — per tab: total, count by status, follow-ups due (today or earlier, not
 * closed) and rows still waiting to be written to the sheet; plus when the sheet script last sent and fetched.
 */
export const GET = handler(async (request: Request) => {
  const { db } = await requireUser(request)
  const p = searchParams(request).get("today") ?? ""
  const today = /^\d{4}-\d{2}-\d{2}$/.test(p) ? p : todayIst()
  const rows: Light[] = []
  for (let from = 0; from < 20_000; from += 1000) {
    const { data, error } = await db.from("tracker_rows").select("tab,status,follow_up_on,pending_sheet").is("deleted_at", null).order("id").range(from, from + 999)
    if (error) throw fromDb(error)
    rows.push(...((data ?? []) as Light[]))
    if (!data || data.length < 1000) break
  }
  const tabs = TABS.map((t) => {
    const mine = rows.filter((r) => r.tab === t.key)
    const by: Record<string, number> = {}
    for (const r of mine) by[r.status || ""] = (by[r.status || ""] ?? 0) + 1
    return {
      tab: t.key,
      total: mine.length,
      by_status: by,
      due: mine.filter((r) => r.follow_up_on && r.follow_up_on <= today && !CLOSED_STATUSES.has(r.status)).length,
      overdue: mine.filter((r) => r.follow_up_on && r.follow_up_on < today && !CLOSED_STATUSES.has(r.status)).length,
      pending_sheet: mine.filter((r) => r.pending_sheet).length,
    }
  })
  const { data: keys, error } = await db.from("tracker_sync_keys").select("last_push_at,last_pull_at")
  if (error) throw fromDb(error)
  const latest = (k: "last_push_at" | "last_pull_at") =>
    (keys ?? []).map((x) => x[k] as string | null).filter(Boolean).sort().pop() ?? null
  return ok({ today, tabs, sheet: { connected: (keys ?? []).length > 0, last_push_at: latest("last_push_at"), last_pull_at: latest("last_pull_at") } })
})
