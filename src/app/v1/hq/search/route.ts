import { z } from "zod"
import { requireUser } from "@/lib/api/auth"
import { fromDb, handler, ok, searchParams } from "@/lib/api/http"

const query = z.object({ q: z.string().trim().min(1).max(100), limit: z.coerce.number().int().min(1).max(100).default(50) })

/** GET /v1/hq/search?q= — across startups, records, tasks and linked captures. */
export const GET = handler(async (request: Request) => {
  const { db } = await requireUser(request)
  const p = query.parse(Object.fromEntries(searchParams(request)))
  const { data, error } = await db.rpc("hq_search", { p_q: p.q, p_limit: p.limit })
  if (error) throw fromDb(error)
  return ok({ results: data })
})
