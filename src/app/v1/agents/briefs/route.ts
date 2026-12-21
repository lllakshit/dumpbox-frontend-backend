import { requireUser } from "@/lib/api/auth"
import { BRIEF_COLUMNS, PROPOSAL_COLUMNS } from "@/lib/api/agents"
import { fromDb, handler, ok, readJson, searchParams } from "@/lib/api/http"
import { z } from "zod"

/** GET /v1/agents/briefs?unread=1&job_id= — updates from agents, newest first (100), each with its suggestions. */
export const GET = handler(async (request: Request) => {
  const { db } = await requireUser(request)
  const sp = searchParams(request)
  let q = db.from("agent_briefs").select(`${BRIEF_COLUMNS}, action_proposals(${PROPOSAL_COLUMNS})`).order("created_at", { ascending: false }).limit(100)
  if (sp.get("unread") === "1") q = q.eq("is_read", false)
  const job = sp.get("job_id")
  if (job) q = q.eq("job_id", z.uuid().parse(job))
  const { data, error } = await q
  if (error) throw fromDb(error)
  return ok({ briefs: (data ?? []).map(({ action_proposals, ...b }) => ({ ...b, proposals: action_proposals ?? [] })) })
})

/** PATCH /v1/agents/briefs — `{ "is_read": true }` marks every update read. */
export const PATCH = handler(async (request: Request) => {
  const { db } = await requireUser(request)
  const { is_read } = z.object({ is_read: z.boolean() }).parse(await readJson(request))
  const { error, count } = await db.from("agent_briefs").update({ is_read }, { count: "exact" }).eq("is_read", !is_read)
  if (error) throw fromDb(error)
  return ok({ updated: count ?? 0 })
})
