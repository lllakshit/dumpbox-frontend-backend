import { requireUser } from "@/lib/api/auth"
import { PROPOSAL_COLUMNS } from "@/lib/api/agents"
import { fromDb, handler, ok, searchParams } from "@/lib/api/http"
import { z } from "zod"

/** GET /v1/agents/proposals?status=pending — suggested tasks and events (newest first, 200). */
export const GET = handler(async (request: Request) => {
  const { db } = await requireUser(request)
  const status = z.enum(["pending", "approved", "dismissed"]).optional().parse(searchParams(request).get("status") ?? undefined)
  let q = db.from("action_proposals").select(`${PROPOSAL_COLUMNS}, agent_briefs(title)`).order("created_at", { ascending: false }).limit(200)
  if (status) q = q.eq("status", status)
  const { data, error } = await q
  if (error) throw fromDb(error)
  return ok({ proposals: (data ?? []).map(({ agent_briefs, ...p }) => ({ ...p, brief_title: (agent_briefs as unknown as { title: string } | null)?.title ?? null })) })
})
