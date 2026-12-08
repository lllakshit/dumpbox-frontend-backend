import { z } from "zod"
import { requireUser } from "@/lib/api/auth"
import { fromDb, handler, ok, searchParams } from "@/lib/api/http"
import { isTimeZone, isWallDate } from "@/lib/planner/time"

const query = z.object({
  today: z.string().refine(isWallDate, "Must be a date (YYYY-MM-DD)").optional(),
  tz: z.string().max(64).refine(isTimeZone, "Unknown time zone").default("Asia/Kolkata"),
  startup_id: z.uuid().optional(),
})

/** GET /v1/hq/overview?today=YYYY-MM-DD&tz=Area/City[&startup_id=] — counts, what needs attention, priorities and recent history. */
export const GET = handler(async (request: Request) => {
  const { db } = await requireUser(request)
  const p = query.parse(Object.fromEntries(searchParams(request)))
  const today = p.today ?? new Intl.DateTimeFormat("en-CA", { timeZone: p.tz }).format(new Date())
  const { data, error } = await db.rpc("hq_overview", { p_today: today, p_tz: p.tz, p_startup: p.startup_id ?? null })
  if (error) throw fromDb(error)
  return ok({ today, overview: data })
})
