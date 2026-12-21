import { requireUser } from "@/lib/api/auth"
import { getJob, patchJob, patchJobSchema } from "@/lib/api/agents"
import { ApiError, fromDb, handler, noContent, ok, readJson } from "@/lib/api/http"
import { z } from "zod"

type Ctx = { params: Promise<{ id: string }> }

/** GET /v1/agents/jobs/{id} */
export const GET = handler(async (request: Request, { params }: Ctx) => {
  const { db } = await requireUser(request)
  return ok({ job: await getJob(db, (await params).id) })
})

/** PATCH /v1/agents/jobs/{id} — edit, pause/resume, or `reset_summary: true` to forget what it knows. */
export const PATCH = handler(async (request: Request, { params }: Ctx) => {
  const { db } = await requireUser(request)
  return ok({ job: await patchJob(db, (await params).id, patchJobSchema.parse(await readJson(request, 16 * 1024))) })
})

/** DELETE /v1/agents/jobs/{id} — removes the agent with its runs, briefs and pending suggestions. Tasks already made stay. */
export const DELETE = handler(async (request: Request, { params }: Ctx) => {
  const { db } = await requireUser(request)
  const { data, error } = await db.from("monitor_jobs").delete().eq("id", z.uuid().parse((await params).id)).select("id")
  if (error) throw fromDb(error)
  if (!data?.length) throw new ApiError("not_found", "Agent not found")
  return noContent()
})
