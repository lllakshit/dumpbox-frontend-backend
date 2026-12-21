import { requireUser } from "@/lib/api/auth"
import { fromDb, handler, ok, searchParams } from "@/lib/api/http"
import { z } from "zod"

/**
 * GET /v1/graph?limit=1500 — every node (captures, attachments, tags, tasks, events, agent updates, unwritten
 * [[mentions]]) and link (tags, [[mentions]], made-from, attached-to) for the graph view. Node ids are "type:uuid".
 * Built in the database (graph_data), as the person, so row-level security applies. No AI is involved.
 */
export const GET = handler(async (request: Request) => {
  const { db } = await requireUser(request)
  const limit = z.coerce.number().int().min(1).max(3000).default(1500).parse(searchParams(request).get("limit") ?? undefined)
  const { data, error } = await db.rpc("graph_data", { p_limit: limit })
  if (error) throw fromDb(error)
  return ok(data)
})
