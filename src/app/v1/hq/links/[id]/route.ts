import { z } from "zod"
import { requireUser } from "@/lib/api/auth"
import { updateLink, updateLinkSchema } from "@/lib/api/hq"
import { ApiError, fromDb, handler, noContent, ok, readJson } from "@/lib/api/http"

/** PATCH /v1/hq/links/{id} — change the category or pin it. */
export const PATCH = handler(async (request: Request, ctx: RouteContext<"/v1/hq/links/[id]">) => {
  const { db } = await requireUser(request)
  const id = z.uuid().parse((await ctx.params).id)
  return ok({ link: await updateLink(db, id, updateLinkSchema.parse(await readJson(request))) })
})

/** DELETE /v1/hq/links/{id} — detaches. The capture itself stays where it is. */
export const DELETE = handler(async (request: Request, ctx: RouteContext<"/v1/hq/links/[id]">) => {
  const { db } = await requireUser(request)
  const id = z.uuid().parse((await ctx.params).id)
  const { data, error } = await db.from("hq_links").delete().eq("id", id).select("id")
  if (error) throw fromDb(error, "Link not found")
  if (!data?.length) throw new ApiError("not_found", "Link not found")
  return noContent()
})
