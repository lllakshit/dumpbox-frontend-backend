import { requireUser } from "@/lib/api/auth"
import { dismissProposal } from "@/lib/api/agents"
import { handler, ok } from "@/lib/api/http"

type Ctx = { params: Promise<{ id: string }> }

/** POST /v1/agents/proposals/{id}/dismiss — nothing is added to the planner. */
export const POST = handler(async (request: Request, { params }: Ctx) => {
  const { db } = await requireUser(request)
  return ok({ proposal: await dismissProposal(db, (await params).id) })
})
