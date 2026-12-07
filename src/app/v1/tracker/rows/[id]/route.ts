import { z } from "zod"
import { requireUser } from "@/lib/api/auth"
import { ROW_COLUMNS, updateRow } from "@/lib/api/tracker"
import { ApiError, fromDb, handler, ok, readJson } from "@/lib/api/http"
import { adminClient } from "@/lib/supabase/server"

const idParam = z.uuid()

/** GET /v1/tracker/rows/{id} */
export const GET = handler(async (request: Request, ctx: RouteContext<"/v1/tracker/rows/[id]">) => {
  const { db } = await requireUser(request)
  const id = idParam.parse((await ctx.params).id)
  const { data, error } = await db.from("tracker_rows").select(ROW_COLUMNS).eq("id", id).is("deleted_at", null).maybeSingle()
  if (error) throw fromDb(error)
  if (!data) throw new ApiError("not_found", "Not found")
  return ok({ row: data })
})

const patchSchema = z.object({ data: z.record(z.string(), z.unknown()), base_version: z.number().int().positive().optional() })

/**
 * PATCH /v1/tracker/rows/{id} — `{ data: { "Status": "Applied", "Date Applied": "07-Dec-2026" }, base_version? }`
 * changes those columns only; the change then goes to the sheet. Dropdown values must be the sheet's options.
 */
export const PATCH = handler(async (request: Request, ctx: RouteContext<"/v1/tracker/rows/[id]">) => {
  const { userId } = await requireUser(request)
  const id = idParam.parse((await ctx.params).id)
  const input = patchSchema.parse(await readJson(request, 200_000))
  const row = await updateRow(adminClient(), userId, id, input.data, input.base_version)
  return ok({ row })
})
