import { requireUser } from "@/lib/api/auth"
import { addComment, commentSchema, listActivity } from "@/lib/api/hq"
import { handler, ok, readJson, searchParams } from "@/lib/api/http"

/** GET /v1/hq/activity?startup_id=&entity_id= — history and comments, newest first. */
export const GET = handler(async (request: Request) => {
  const { db } = await requireUser(request)
  return ok({ activity: await listActivity(db, searchParams(request)) })
})

/** POST /v1/hq/activity — add a comment to a startup or one of its records. */
export const POST = handler(async (request: Request) => {
  const { db } = await requireUser(request)
  return ok({ activity: await addComment(db, commentSchema.parse(await readJson(request))) }, 201)
})
