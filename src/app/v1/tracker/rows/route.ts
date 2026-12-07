import { z } from "zod"
import { requireUser } from "@/lib/api/auth"
import { createRow, mustTab, ROW_COLUMNS, todayIst } from "@/lib/api/tracker"
import { ApiError, fromDb, handler, ok, readJson, searchParams } from "@/lib/api/http"
import { CLOSED_STATUSES, idNumber, TAB_KEYS } from "@/lib/tracker/schema"
import { adminClient } from "@/lib/supabase/server"

type Row = { tab: string; record_id: string; status: string; follow_up_on: string | null; updated_at: string }

/**
 * GET /v1/tracker/rows?tab=ai&status=Applied&q=react&due=1&today=YYYY-MM-DD
 * Rows of one tab, newest ID first. `due=1`: follow-ups due on or before `today` (any tab when `tab` is left out),
 * earliest first, leaving out closed rows (Rejected, Withdrawn, Closed, Won, Lost).
 */
export const GET = handler(async (request: Request) => {
  const { db } = await requireUser(request)
  const p = searchParams(request)
  const tab = p.get("tab")
  const due = p.get("due") === "1"
  if (!tab && !due) throw new ApiError("validation_failed", "tab is required")
  if (tab) mustTab(tab)
  const today = /^\d{4}-\d{2}-\d{2}$/.test(p.get("today") ?? "") ? p.get("today")! : todayIst()
  const q = (p.get("q") ?? "").trim().toLowerCase().slice(0, 200)
  const status = p.get("status")
  const rows: Row[] = []
  for (let from = 0; from < 10_000; from += 1000) {
    let query = db.from("tracker_rows").select(ROW_COLUMNS).is("deleted_at", null)
    if (tab) query = query.eq("tab", tab)
    if (status) query = query.eq("status", status)
    if (due) query = query.lte("follow_up_on", today)
    if (q) query = query.ilike("search_text", `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`)
    const { data, error } = await query.order("id").range(from, from + 999)
    if (error) throw fromDb(error)
    rows.push(...((data ?? []) as unknown as Row[]))
    if (!data || data.length < 1000) break
  }
  const list = due ? rows.filter((r) => !CLOSED_STATUSES.has(r.status)) : rows
  list.sort((a, b) =>
    due
      ? (a.follow_up_on ?? "").localeCompare(b.follow_up_on ?? "") || a.record_id.localeCompare(b.record_id)
      : (idNumber(b.record_id) ?? 0) - (idNumber(a.record_id) ?? 0),
  )
  return ok({ rows: list, today })
})

const createSchema = z.object({ tab: z.enum(TAB_KEYS), data: z.record(z.string(), z.unknown()) })

/**
 * POST /v1/tracker/rows — `{ tab, data }` adds an opportunity (it then goes to the sheet). Same link or same
 * company + role already in that tab → that row is updated instead and `duplicate_of` names it.
 */
export const POST = handler(async (request: Request) => {
  const { userId } = await requireUser(request)
  const input = createSchema.parse(await readJson(request, 200_000))
  const result = await createRow(adminClient(), userId, input.tab, input.data)
  return ok(result, result.duplicate_of ? 200 : 201)
})
