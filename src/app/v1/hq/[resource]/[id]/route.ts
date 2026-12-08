import { z } from "zod"
import { requireUser } from "@/lib/api/auth"
import { getRecord, resourceFor, updateRecord, updateSchema } from "@/lib/api/hq"
import { handler, ok, readJson } from "@/lib/api/http"

/** GET /v1/hq/{resource}/{id} */
export const GET = handler(async (request: Request, ctx: RouteContext<"/v1/hq/[resource]/[id]">) => {
  const { db } = await requireUser(request)
  const { resource, id } = await ctx.params
  return ok({ record: await getRecord(db, resourceFor(resource), z.uuid().parse(id)) })
})

/** PATCH /v1/hq/{resource}/{id} — send only what changed, with `base_version`. `deleted: false` restores. */
export const PATCH = handler(async (request: Request, ctx: RouteContext<"/v1/hq/[resource]/[id]">) => {
  const { db } = await requireUser(request)
  const params = await ctx.params
  const resource = resourceFor(params.resource)
  const input = updateSchema(resource).parse(await readJson(request))
  return ok({ record: await updateRecord(db, resource, z.uuid().parse(params.id), input) })
})

/** DELETE /v1/hq/{resource}/{id} — moves it to the bin for 90 days. */
export const DELETE = handler(async (request: Request, ctx: RouteContext<"/v1/hq/[resource]/[id]">) => {
  const { db } = await requireUser(request)
  const { resource, id } = await ctx.params
  return ok({ record: await updateRecord(db, resourceFor(resource), z.uuid().parse(id), { deleted: true }) })
})
