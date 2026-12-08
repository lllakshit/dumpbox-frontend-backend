import { requireUser } from "@/lib/api/auth"
import { createLink, createLinkSchema, listLinks } from "@/lib/api/hq"
import { handler, ok, readJson, searchParams } from "@/lib/api/http"

/** GET /v1/hq/links?startup_id= (or item_id, project_id, customer_id…) — captures attached to HQ records. */
export const GET = handler(async (request: Request) => {
  const { db } = await requireUser(request)
  return ok({ links: await listLinks(db, searchParams(request)) })
})

/** POST /v1/hq/links — attach an existing capture. Attaching it twice returns the same link. */
export const POST = handler(async (request: Request) => {
  const { db } = await requireUser(request)
  const r = await createLink(db, createLinkSchema.parse(await readJson(request)))
  return ok(r, r.created ? 201 : 200)
})
