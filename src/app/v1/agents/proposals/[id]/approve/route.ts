import { requireUser } from "@/lib/api/auth"
import { approveProposal, proposalDecisionSchema } from "@/lib/api/agents"
import { handler, ok, readJson } from "@/lib/api/http"

type Ctx = { params: Promise<{ id: string }> }

/**
 * POST /v1/agents/proposals/{id}/approve — turns the suggestion into a task or event in the planner. Optional edits:
 * `{ kind, title, date, time, list_id, time_zone }`. Approving twice returns the same entry.
 */
export const POST = handler(async (request: Request, { params }: Ctx) => {
  const { db, userId } = await requireUser(request)
  const r = await approveProposal(db, userId, (await params).id, proposalDecisionSchema.parse(await readJson(request, 16 * 1024)))
  return ok(r, r.created ? 201 : 200)
})
