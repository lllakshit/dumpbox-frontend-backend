import { requireUser } from "@/lib/api/auth"
import { BRIEF_COLUMNS } from "@/lib/api/agents"
import { ApiError, fromDb, handler, noContent, ok, readJson } from "@/lib/api/http"
import { z } from "zod"

type Ctx = { params: Promise<{ id: string }> }

/** PATCH /v1/agents/briefs/{id} — `{ "is_read": true|false }`. */
export const PATCH = handler(async (request: Request, { params }: Ctx) => {
  const { db } = await requireUser(request)
  const { is_read } = z.object({ is_read: z.boolean() }).parse(await readJson(request))
  const { data, error } = await db.from("agent_briefs").update({ is_read }).eq("id", z.uuid().parse((await params).id)).select(BRIEF_COLUMNS).maybeSingle()
  if (error) throw fromDb(error)
  if (!data) throw new ApiError("not_found", "Update not found")
  return ok({ brief: data })
})

/** DELETE /v1/agents/briefs/{id} — removes the update and its pending suggestions. Tasks already made stay. */
export const DELETE = handler(async (request: Request, { params }: Ctx) => {
  const { db } = await requireUser(request)
  const { data, error } = await db.from("agent_briefs").delete().eq("id", z.uuid().parse((await params).id)).select("id")
  if (error) throw fromDb(error)
  if (!data?.length) throw new ApiError("not_found", "Update not found")
  return noContent()
})
