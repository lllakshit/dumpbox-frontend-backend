import { pendingForSheet, userForSyncKey } from "@/lib/api/tracker"
import { handler, ok } from "@/lib/api/http"
import { adminClient } from "@/lib/supabase/server"

/**
 * GET /v1/tracker/sync/pull — rows added or changed in DumpBox that the sheet does not have yet (up to 200).
 * `max_ids`: highest ID number DumpBox uses per tab. The script writes them, then calls /v1/tracker/sync/ack.
 */
export const GET = handler(async (request: Request) => {
  const admin = adminClient()
  const userId = await userForSyncKey(admin, request, "pull")
  return ok(await pendingForSheet(admin, userId))
})
