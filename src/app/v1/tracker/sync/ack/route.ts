import { z } from "zod"
import { ackSheet, userForSyncKey } from "@/lib/api/tracker"
import { handler, ok, readJson } from "@/lib/api/http"
import { adminClient } from "@/lib/supabase/server"

const schema = z.object({
  items: z
    .array(
      z.object({
        id: z.uuid(),
        version: z.number().int().positive(),
        record_id: z.string().max(40).optional(),
        sheet_row: z.number().int().nullish(),
        merged: z.boolean().optional(),
        error: z.string().max(1000).optional(),
      }),
    )
    .max(500),
})

/** POST /v1/tracker/sync/ack — `{ items: [{ id, version, record_id?, sheet_row?, merged?, error? }] }` after writing pulled rows. */
export const POST = handler(async (request: Request) => {
  const admin = adminClient()
  const userId = await userForSyncKey(admin, request, "pull")
  const input = schema.parse(await readJson(request, 512 * 1024))
  return ok(await ackSheet(admin, userId, input.items))
})
