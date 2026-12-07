import { z } from "zod"
import { mustTab, pushRows, userForSyncKey } from "@/lib/api/tracker"
import { tabByName } from "@/lib/tracker/schema"
import { handler, ok, readJson } from "@/lib/api/http"
import { adminClient } from "@/lib/supabase/server"

const schema = z.object({
  /** Exact sheet tab name ("AI Job Pipeline") or tab key ("ai"). */
  tab: z.string().trim().min(1).max(100),
  rows: z
    .array(z.object({ record_id: z.string().max(40), sheet_row: z.number().int().nullish(), data: z.record(z.string(), z.unknown()) }))
    .max(500),
  /** Full sync, last batch of the tab: every ID the tab has now (rows missing from it are hidden in DumpBox). */
  all_ids: z.array(z.string().max(40)).max(20_000).optional(),
})

/**
 * POST /v1/tracker/sync/push — the sheet script sends rows (an edited row right away, every row on a full sync).
 * `Authorization: Bearer <sync key>`. Unchanged rows are not written; rows DumpBox changed meanwhile are merged.
 */
export const POST = handler(async (request: Request) => {
  const admin = adminClient()
  const userId = await userForSyncKey(admin, request, "push")
  const input = schema.parse(await readJson(request, 4 * 1024 * 1024))
  const tab = tabByName(input.tab) ?? mustTab(input.tab)
  const result = await pushRows(admin, userId, tab, input.rows, input.all_ids)
  return ok(result)
})
