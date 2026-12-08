import { timingSafeEqual } from "node:crypto"
import { removeObjects } from "@/lib/api/storage-admin"
import { ApiError, handler, ok } from "@/lib/api/http"
import { requireServerEnv } from "@/lib/env"
import { adminClient } from "@/lib/supabase/server"

const TRASH_DAYS = 30
const TOMBSTONE_DAYS = 90
const BATCH = 200

function authorized(request: Request) {
  const expected = Buffer.from(`Bearer ${requireServerEnv("CRON_SECRET")}`)
  const given = Buffer.from(request.headers.get("authorization") ?? "")
  return given.length === expected.length && timingSafeEqual(given, expected)
}

/**
 * GET /v1/internal/purge — daily job (Vercel Cron sends `Authorization: Bearer $CRON_SECRET`).
 * Removes items that have been in the trash for 30 days, with their files, and old tombstones.
 */
export const GET = handler(async (request: Request) => {
  if (!authorized(request)) throw new ApiError("unauthorized", "Not allowed")
  const admin = adminClient()
  // Also counts as database activity, so the project is not paused for being idle.
  await admin.rpc("keepalive", { p_source: "vercel-cron" })
  const cutoff = new Date(Date.now() - TRASH_DAYS * 86_400_000).toISOString()

  let removedItems = 0
  let removedFiles = 0
  for (let round = 0; round < 25; round++) {
    const { data: items, error } = await admin.from("items").select("id").lt("deleted_at", cutoff).limit(BATCH)
    if (error) throw new ApiError("internal_error", "Could not list trash")
    if (!items?.length) break
    const ids = items.map((i) => i.id as string)
    // Page through the files of this batch; stop (and keep the items) if anything fails, so no file is orphaned.
    const paths: string[] = []
    for (let from = 0; ; from += 1000) {
      const { data: files, error: fe } = await admin.from("files").select("storage_path").in("item_id", ids).order("id").range(from, from + 999)
      if (fe) throw new ApiError("internal_error", "Could not list files")
      paths.push(...(files ?? []).map((f) => f.storage_path as string))
      if (!files || files.length < 1000) break
    }
    if (paths.length) {
      try {
        await removeObjects(admin, paths)
      } catch {
        throw new ApiError("internal_error", "Could not remove files")
      }
      removedFiles += paths.length
    }
    const { error: de } = await admin.from("items").delete().in("id", ids)
    if (de) throw new ApiError("internal_error", "Could not remove items")
    removedItems += ids.length
  }

  const tombCutoff = new Date(Date.now() - TOMBSTONE_DAYS * 86_400_000).toISOString()
  await admin.from("item_tombstones").delete().lt("deleted_at", tombCutoff)

  // Planner entries in the bin for 90 days (devices away that long start a fresh sync).
  const { data: purged, error: pe } = await admin.from("planner_entries").delete().lt("deleted_at", tombCutoff).select("id")
  if (pe) throw new ApiError("internal_error", "Could not remove old planner entries")

  // Startup HQ records in the bin for 90 days. Startups first: their records go with them.
  let removedHq = 0
  for (const table of ["hq_startups", "hq_projects", "hq_milestones", "hq_customers", "hq_interactions", "hq_opportunities", "hq_experiments", "hq_decisions", "hq_metrics", "hq_metric_values", "hq_finance"]) {
    const { data: gone, error: he } = await admin.from(table).delete().lt("deleted_at", tombCutoff).select("id")
    if (he) throw new ApiError("internal_error", "Could not remove old Startup HQ records")
    removedHq += gone?.length ?? 0
  }

  return ok({ removed_items: removedItems, removed_files: removedFiles, removed_planner_entries: purged?.length ?? 0, removed_hq: removedHq })
})
