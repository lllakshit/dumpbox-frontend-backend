import { requireUser } from "@/lib/api/auth"
import { requestRun } from "@/lib/api/agents"
import { handler, ok } from "@/lib/api/http"

type Ctx = { params: Promise<{ id: string }> }

/** POST /v1/agents/jobs/{id}/run — "Run now": the runner picks it up within about 30 minutes. Asking twice is one run. */
export const POST = handler(async (request: Request, { params }: Ctx) => {
  const { db } = await requireUser(request)
  return ok({ job: await requestRun(db, (await params).id) }, 202)
})
