import { requireUser } from "@/lib/api/auth"
import { digest } from "@/lib/api/agents"
import { fromDb, handler, ok, readJson, searchParams } from "@/lib/api/http"
import { isTimeZone } from "@/lib/planner/time"
import { z } from "zod"

/**
 * GET /v1/agents/digest?tz=Asia/Kolkata — this morning's digest (written at 08:00 IST when something is waiting)
 * and live counts. Today's tasks and events come from the planner the app already has.
 */
export const GET = handler(async (request: Request) => {
  const { db } = await requireUser(request)
  const tz = searchParams(request).get("tz")
  return ok(await digest(db, tz && isTimeZone(tz) ? tz : "Asia/Kolkata"))
})

/** POST /v1/agents/digest — `{ "id": "<digest id>" }` marks the digest seen. */
export const POST = handler(async (request: Request) => {
  const { db } = await requireUser(request)
  const { id } = z.object({ id: z.uuid() }).parse(await readJson(request))
  const { error } = await db.from("agent_digests").update({ is_read: true }).eq("id", id)
  if (error) throw fromDb(error)
  return ok({ ok: true })
})
