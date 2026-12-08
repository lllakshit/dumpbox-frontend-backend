import { z } from "zod"
import { requireUser } from "@/lib/api/auth"
import { BUCKET } from "@/lib/api/files"
import { fromDb, handler, ok, searchParams } from "@/lib/api/http"
import { fetchAll } from "@/lib/api/hq"
import { ITEM_SELECT, toApiItem, type ItemRow } from "@/lib/api/items"
import { ENTRY_COLUMNS } from "@/lib/planner/types"
import { viaProxy } from "@/lib/env"

const PAGE = 500
const LINK_SECONDS = 24 * 60 * 60

/**
 * GET /v1/export?page=0 — everything in the account as JSON, in pages of 500 items (trash included) so each
 * response stays small. Page 0 also carries tags, collections and Startup HQ. Keep reading while `next_page` is not null.
 * File details include download links valid for 24 hours.
 */
export const GET = handler(async (request: Request) => {
  const { db } = await requireUser(request)
  const page = z.coerce.number().int().min(0).max(100_000).default(0).parse(searchParams(request).get("page") ?? undefined)

  const { data, error } = await db
    .from("items")
    .select(ITEM_SELECT)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true })
    .range(page * PAGE, page * PAGE + PAGE)
  if (error) throw fromDb(error)
  const rows = (data as unknown as ItemRow[]).slice(0, PAGE)
  const hasMore = (data?.length ?? 0) > PAGE

  const ids = rows.map((r) => r.id)
  const paths = new Map<string, string>()
  for (let i = 0; i < ids.length; i += 200) {
    const { data: files, error: fe } = await db.from("files").select("id,storage_path").in("item_id", ids.slice(i, i + 200))
    if (fe) throw fromDb(fe)
    for (const f of files ?? []) paths.set(f.id as string, f.storage_path as string)
  }
  const links = new Map<string, string>()
  const all = [...paths.values()]
  for (let i = 0; i < all.length; i += 500) {
    const { data: signed } = await db.storage.from(BUCKET).createSignedUrls(all.slice(i, i + 500), LINK_SECONDS, { download: true })
    for (const s of signed ?? []) if (s.path && s.signedUrl) links.set(s.path, viaProxy(s.signedUrl))
  }

  let tags: unknown[] | undefined
  let collections: unknown[] | undefined
  let startupHq: Record<string, unknown[]> | undefined
  if (page === 0) {
    const everything = (table: string) => fetchAll<Record<string, unknown>>((from, to) => db.from(table).select("*").order("id").range(from, to))
    startupHq = {}
    for (const table of ["hq_startups", "hq_projects", "hq_milestones", "hq_customers", "hq_interactions", "hq_opportunities", "hq_experiments", "hq_decisions", "hq_metrics", "hq_metric_values", "hq_finance", "hq_links", "hq_activity"]) {
      startupHq[table.slice(3)] = (await everything(table)).map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => key !== "user_id")))
    }
    startupHq.tasks = await fetchAll((from, to) => db.from("planner_entries").select(ENTRY_COLUMNS).not("startup_id", "is", null).order("id").range(from, to))

    const [t, c] = await Promise.all([
      db.from("tags").select("id,name,color,created_at").order("name"),
      db.from("collections").select("id,name,description,created_at").order("name"),
    ])
    if (t.error) throw fromDb(t.error)
    if (c.error) throw fromDb(c.error)
    tags = t.data ?? []
    collections = c.data ?? []
  }

  return ok({
    format: "dumpbox-export",
    version: 1,
    exported_at: new Date().toISOString(),
    page,
    next_page: hasMore ? page + 1 : null,
    items: rows.map((r) => {
      const item = toApiItem(r)
      return { ...item, files: item.files.map((f) => ({ ...f, download_url: links.get(paths.get(f.id) ?? "") ?? null })) }
    }),
    ...(tags ? { tags, collections, startup_hq: startupHq } : {}),
  })
})
