import { requireUser } from "@/lib/api/auth"
import { createRecord, createSchema, listRecords, resourceFor } from "@/lib/api/hq"
import { handler, ok, readJson, searchParams } from "@/lib/api/http"

/** GET /v1/hq/{resource} — startups, projects, customers and the rest; same filters and cursor for all. */
export const GET = handler(async (request: Request, ctx: RouteContext<"/v1/hq/[resource]">) => {
  const { db } = await requireUser(request)
  const resource = resourceFor((await ctx.params).resource)
  return ok(await listRecords(db, resource, searchParams(request)))
})

/** POST /v1/hq/{resource} — create. Sending the same `id` twice returns the first one. */
export const POST = handler(async (request: Request, ctx: RouteContext<"/v1/hq/[resource]">) => {
  const { db } = await requireUser(request)
  const resource = resourceFor((await ctx.params).resource)
  const input = createSchema(resource).parse(await readJson(request))
  const r = await createRecord(db, resource, input)
  return ok(r, r.created ? 201 : 200)
})
