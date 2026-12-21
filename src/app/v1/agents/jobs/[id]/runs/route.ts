import { requireUser } from "@/lib/api/auth"
import { getJob, RUN_COLUMNS } from "@/lib/api/agents"
import { fromDb, handler, ok } from "@/lib/api/http"

type Ctx = { params: Promise<{ id: string }> }

/** GET /v1/agents/jobs/{id}/runs — the last 50 runs (quiet, updated, failed), newest first. */
export const GET = handler(async (request: Request, { params }: Ctx) => {
  const { db } = await requireUser(request)
  const job = await getJob(db, (await params).id)
  const { data, error } = await db.from("monitor_runs").select(RUN_COLUMNS).eq("job_id", job.id).order("started_at", { ascending: false }).limit(50)
  if (error) throw fromDb(error)
  return ok({ runs: data })
})
