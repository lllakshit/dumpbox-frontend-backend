import { requireUser } from "@/lib/api/auth"
import { createJob, createJobSchema, JOB_COLUMNS } from "@/lib/api/agents"
import { fromDb, handler, ok, readJson } from "@/lib/api/http"

/** GET /v1/agents/jobs — the person's agents, oldest first. */
export const GET = handler(async (request: Request) => {
  const { db } = await requireUser(request)
  const { data, error } = await db.from("monitor_jobs").select(JOB_COLUMNS).order("created_at", { ascending: true })
  if (error) throw fromDb(error)
  return ok({ jobs: data })
})

/** POST /v1/agents/jobs — create an agent (at most 20). Only `query_prompt` is ever sent to the AI. */
export const POST = handler(async (request: Request) => {
  const { db } = await requireUser(request)
  return ok({ job: await createJob(db, createJobSchema.parse(await readJson(request, 16 * 1024))) }, 201)
})
