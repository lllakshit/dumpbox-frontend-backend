import "server-only"
import type { SupabaseClient } from "@supabase/supabase-js"
import { z } from "zod"
import { isResourceKey, LINK_CATEGORIES, RESOURCES, type Field, type HqLink, type HqRecord, type Resource } from "@/lib/hq/schema"
import { isWallDate } from "@/lib/planner/time"
import { decodeCursor, encodeCursor, isFeedCursor, keysetBefore } from "./cursor"
import { ApiError, fromDb } from "./http"

// ---------------------------------------------------------------------------- validation, built from the schema

const URL_RE = /^https?:\/\/\S+$/i
const link = z.string().trim().max(500).regex(URL_RE, "Must start with http:// or https://")
const wallDate = z.string().refine(isWallDate, "Must be a date (YYYY-MM-DD)")
const MAX_NUMBER = 999_999_999_999

function valueSchema(f: Field): z.ZodType {
  switch (f.type) {
    case "string":
      return z.string().trim().max(f.max ?? 200)
    case "text":
      return z.string().refine((v) => new TextEncoder().encode(v).length <= 20_000, `${f.label} is too long (20,000 bytes)`)
    case "select":
      return z.enum(f.options!.map((o) => o.value) as [string, ...string[]])
    case "date":
      return wallDate
    case "datetime":
      return z.iso.datetime({ offset: true })
    case "number":
      return z.number().min(f.min ?? -MAX_NUMBER).max(MAX_NUMBER)
    case "integer":
      return z.number().int().min(f.min ?? 0).max(f.max ?? 1_000_000)
    case "url":
      return link
    case "urls":
      return z.array(link).max(10)
    case "currency":
      return z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Use a three-letter currency, like INR")
    case "ref":
    case "image":
      return z.uuid()
  }
}

/** Empty text clears an optional field; fields with a database default ignore empty values. */
function fieldSchema(f: Field): z.ZodType {
  const base = valueSchema(f)
  if (f.required) {
    return f.type === "string" || f.type === "text" ? (base as z.ZodString).refine((v) => v.trim().length > 0, `${f.label} is needed`) : base
  }
  if (f.type === "urls") return z.preprocess((v) => (v === null ? [] : v), base)
  if (f.default !== undefined || f.notNull) return z.preprocess((v) => (v === "" || v === null ? undefined : v), base.optional())
  return z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), base.nullable())
}

export function createSchema(r: Resource) {
  const shape: Record<string, z.ZodType> = { id: z.uuid().optional() }
  for (const f of r.fields) shape[f.key] = f.required && f.default === undefined ? fieldSchema(f) : fieldSchema(f).optional()
  return z.object(shape)
}

export function updateSchema(r: Resource) {
  const shape: Record<string, z.ZodType> = {
    /** false restores from the bin. */
    deleted: z.boolean().optional(),
    /** The version the client last saw; a stale one is refused so nothing is overwritten unseen. */
    base_version: z.number().int().positive().optional(),
  }
  for (const f of r.fields) if (!f.fixed) shape[f.key] = fieldSchema(f).optional()
  return z.object(shape).refine((v) => Object.entries(v).some(([k, x]) => k !== "base_version" && x !== undefined), "Nothing to update")
}

export function resourceFor(name: string): Resource {
  if (!isResourceKey(name)) throw new ApiError("not_found", "Unknown record type")
  return RESOURCES[name]
}

export const columnsOf = (r: Resource) =>
  [
    "id",
    ...(r.key === "startups" ? ["list_id"] : ["startup_id"]),
    ...r.fields.map((f) => f.key).filter((k) => k !== "startup_id"),
    ...(r.key === "customers" ? ["last_interaction_at"] : []),
    "deleted_at",
    "version",
    "created_at",
    "updated_at",
  ].join(",")

// ---------------------------------------------------------------------------- reading

type Row = HqRecord
type Page = { data: unknown[] | null; error: { code?: string; message?: string } | null }

/** PostgREST returns at most 1000 rows at a time. */
export async function fetchAll<T>(page: (from: number, to: number) => PromiseLike<Page>, cap = 20_000): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; from < cap; from += 1000) {
    const { data, error } = await page(from, from + 999)
    if (error) throw fromDb(error)
    out.push(...((data ?? []) as T[]))
    if (!data || data.length < 1000) break
  }
  return out
}

const chunks = <T,>(list: T[], size = 100) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size))

/** Adds the numbers lists show: task progress, open counts, the latest readings. */
async function decorate(db: SupabaseClient, r: Resource, rows: Row[]): Promise<Row[]> {
  if (!rows.length) return rows
  const ids = rows.map((x) => x.id)
  type Task = { startup_id: string; project_id: string | null; completed_at: string | null; work_status: string | null }
  const tasks = async (column: "startup_id" | "project_id") => {
    const all: Task[] = []
    for (const part of chunks(ids)) {
      all.push(
        ...(await fetchAll<Task>((from, to) =>
          db.from("planner_entries").select("startup_id,project_id,completed_at,work_status").eq("kind", "task").is("deleted_at", null).in(column, part).order("id").range(from, to),
        )),
      )
    }
    return all
  }
  if (r.key === "startups") {
    const list = await tasks("startup_id")
    const projects: { startup_id: string; status: string }[] = []
    for (const part of chunks(ids)) {
      projects.push(...(await fetchAll<{ startup_id: string; status: string }>((from, to) => db.from("hq_projects").select("startup_id,status").is("deleted_at", null).in("startup_id", part).order("id").range(from, to))))
    }
    type Next = { startup_id: string; title: string; due_on: string }
    const milestones: Next[] = []
    for (const part of chunks(ids)) {
      milestones.push(
        ...(await fetchAll<Next>((from, to) =>
          db.from("hq_milestones").select("startup_id,title,due_on").is("deleted_at", null).in("status", ["planned", "in_progress"]).not("due_on", "is", null).in("startup_id", part).order("due_on").order("id").range(from, to),
        )),
      )
    }
    // The newest thousand history rows are plenty to date each startup; a quieter one falls back to its own last edit.
    const recent = await db.from("hq_activity").select("startup_id,created_at").order("created_at", { ascending: false }).limit(1000)
    if (recent.error) throw fromDb(recent.error)
    return rows.map((x) => ({
      ...x,
      next_milestone: milestones.find((m) => m.startup_id === x.id) ?? null,
      last_activity_at: recent.data.find((a) => a.startup_id === x.id)?.created_at ?? x.updated_at,
      open_tasks: list.filter((t) => t.startup_id === x.id && !t.completed_at).length,
      done_tasks: list.filter((t) => t.startup_id === x.id && t.work_status === "completed").length,
      open_projects: projects.filter((p) => p.startup_id === x.id && ["planned", "active", "blocked"].includes(p.status)).length,
    }))
  }
  if (r.key === "projects") {
    const list = (await tasks("project_id")).filter((t) => t.work_status !== "cancelled")
    return rows.map((x) => {
      const mine = list.filter((t) => t.project_id === x.id)
      return { ...x, tasks_total: mine.length, tasks_done: mine.filter((t) => t.completed_at).length }
    })
  }
  if (r.key === "metrics") {
    type Value = { metric_id: string; value: number; recorded_on: string }
    const values: Value[] = []
    for (const part of chunks(ids)) {
      values.push(
        ...(await fetchAll<Value>((from, to) =>
          db.from("hq_metric_values").select("metric_id,value,recorded_on").is("deleted_at", null).in("metric_id", part).order("recorded_on", { ascending: false }).order("created_at", { ascending: false }).range(from, to),
        )),
      )
    }
    return rows.map((x) => {
      const mine = values.filter((v) => v.metric_id === x.id)
      return { ...x, latest: mine[0] ?? null, previous: mine[1] ?? null, readings: mine.length }
    })
  }
  return rows
}

const listQuery = z.object({
  startup_id: z.uuid().optional(),
  project_id: z.uuid().optional(),
  customer_id: z.uuid().optional(),
  metric_id: z.uuid().optional(),
  status: z.string().max(40).regex(/^[a-z_]+$/).optional(),
  q: z.string().trim().max(100).optional(),
  deleted: z.enum(["0", "1"]).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(500),
  cursor: z.string().max(300).optional(),
})

export async function listRecords(db: SupabaseClient, r: Resource, params: URLSearchParams) {
  const p = listQuery.parse(Object.fromEntries(params))
  let q = db.from(r.table).select(columnsOf(r)).order("created_at", { ascending: false }).order("id", { ascending: false }).limit(p.limit + 1)
  q = p.deleted === "1" ? q.not("deleted_at", "is", null) : q.is("deleted_at", null)
  for (const key of ["startup_id", "project_id", "customer_id", "metric_id"] as const) {
    const value = p[key]
    if (!value) continue
    const applies = key === "startup_id" ? r.key !== "startups" : r.fields.some((f) => f.key === key)
    if (!applies) throw new ApiError("validation_failed", `${r.plural} cannot be filtered by ${key}`)
    q = q.eq(key, value)
  }
  if (p.status && r.status) q = q.eq(r.status, p.status)
  const titleType = r.fields.find((f) => f.key === r.title)?.type
  if (p.q && (titleType === "string" || titleType === "text")) q = q.ilike(r.title, `%${p.q.replace(/[\\%_]/g, "\\$&")}%`)
  const cursor = decodeCursor(p.cursor, isFeedCursor)
  if (cursor) q = q.or(keysetBefore(cursor))
  const { data, error } = await q
  if (error) throw fromDb(error)
  const all = data as unknown as Row[]
  const rows = all.slice(0, p.limit)
  const last = rows[rows.length - 1]
  return { records: await decorate(db, r, rows), next_cursor: all.length > p.limit && last ? encodeCursor({ c: last.created_at, i: last.id }) : null }
}

async function readRow(db: SupabaseClient, r: Resource, id: string): Promise<Row | null> {
  const { data, error } = await db.from(r.table).select(columnsOf(r)).eq("id", id).maybeSingle()
  if (error) throw fromDb(error, `${r.label} not found`)
  return data as unknown as Row | null
}

export async function getRecord(db: SupabaseClient, r: Resource, id: string): Promise<Row> {
  const row = await readRow(db, r, id)
  if (!row) throw new ApiError("not_found", `${r.label} not found`)
  return (await decorate(db, r, [row]))[0]
}

// ---------------------------------------------------------------------------- writing

/** Sending the same `id` twice returns the first record, so retries are safe. */
export async function createRecord(db: SupabaseClient, r: Resource, input: Record<string, unknown>) {
  const id = input.id as string | undefined
  if (id) {
    const found = await readRow(db, r, id)
    if (found) return { record: found, created: false }
  }
  const { data, error } = await db.from(r.table).insert(input).select(columnsOf(r)).single()
  if (error) {
    if (error.code === "23505" && id) return { record: await getRecord(db, r, id), created: false }
    throw fromDb(error, "A linked record was not found")
  }
  return { record: data as unknown as Row, created: true }
}

/** A record cannot come back while the thing it belongs to is still in the bin. */
async function assertParentsLive(db: SupabaseClient, r: Resource, row: Row) {
  const parents: [string, string, string][] = [
    ["startup_id", "hq_startups", "startup"],
    // Only a conversation belongs to a customer; money and opportunities merely mention one.
    ...(r.key === "interactions" ? ([["customer_id", "hq_customers", "customer"]] as [string, string, string][]) : []),
    ["metric_id", "hq_metrics", "metric"],
  ]
  for (const [key, table, name] of parents) {
    const parentId = row[key]
    if (typeof parentId !== "string") continue
    const { data, error } = await db.from(table).select("deleted_at").eq("id", parentId).maybeSingle()
    if (error) throw fromDb(error)
    if (data?.deleted_at) throw new ApiError("conflict", `Restore the ${name} first`)
  }
}

export async function updateRecord(db: SupabaseClient, r: Resource, id: string, input: Record<string, unknown>): Promise<Row> {
  const { deleted, base_version, ...fields } = input as Record<string, unknown> & { deleted?: boolean; base_version?: number }
  const patch: Record<string, unknown> = { ...fields }
  if (deleted === true) patch.deleted_at = new Date().toISOString()
  if (deleted === false) {
    await assertParentsLive(db, r, await getRecord(db, r, id))
    patch.deleted_at = null
  }
  let q = db.from(r.table).update(patch).eq("id", id)
  if (base_version) q = q.eq("version", base_version)
  // Deleting twice must not move the delete time: restoring a startup matches its records by that time.
  if (deleted === true) q = q.is("deleted_at", null)
  const { data, error } = await q.select(columnsOf(r)).maybeSingle()
  if (error) throw fromDb(error, "A linked record was not found")
  if (data) return (await decorate(db, r, [data as unknown as Row]))[0]
  const current = await getRecord(db, r, id)
  if (deleted === true && current.deleted_at) return current
  throw new ApiError("conflict", "This was changed somewhere else. Reload and try again.")
}

// ---------------------------------------------------------------------------- linked captures

const TARGETS = ["project_id", "customer_id", "experiment_id", "decision_id", "finance_id", "entry_id"] as const
const category = z.enum(LINK_CATEGORIES.map((o) => o.value) as [string, ...string[]])

export const createLinkSchema = z
  .object({
    item_id: z.uuid(),
    startup_id: z.uuid().optional(),
    project_id: z.uuid().optional(),
    customer_id: z.uuid().optional(),
    experiment_id: z.uuid().optional(),
    decision_id: z.uuid().optional(),
    finance_id: z.uuid().optional(),
    entry_id: z.uuid().optional(),
    category: category.optional(),
    pinned: z.boolean().optional(),
  })
  .refine((v) => v.startup_id || TARGETS.some((t) => v[t]), "Say what to link it to")
  .refine((v) => TARGETS.filter((t) => v[t]).length <= 1, "Link to one record at a time")

export const updateLinkSchema = z
  .object({ category: category.optional(), pinned: z.boolean().optional() })
  .refine((v) => v.category !== undefined || v.pinned !== undefined, "Nothing to update")

const LINK_SELECT =
  "id,item_id,startup_id,project_id,customer_id,experiment_id,decision_id,finance_id,entry_id,category,pinned,created_at," +
  "item:items!inner(id,type,title,body,url,link_title,deleted_at,files(id,file_name,mime_type,size_bytes)),startup:hq_startups!inner(deleted_at)"

/** Drops the join-only columns and keeps the preview of a long note short. */
function toLink(row: Record<string, unknown>): HqLink {
  const out = { ...row }
  const item = { ...(out.item as Record<string, unknown>) }
  delete out.startup
  delete item.deleted_at
  if (typeof item.body === "string") item.body = item.body.slice(0, 300)
  return { ...out, item } as unknown as HqLink
}

const linkQuery = z.object({
  startup_id: z.uuid().optional(),
  item_id: z.uuid().optional(),
  project_id: z.uuid().optional(),
  customer_id: z.uuid().optional(),
  experiment_id: z.uuid().optional(),
  decision_id: z.uuid().optional(),
  finance_id: z.uuid().optional(),
  entry_id: z.uuid().optional(),
  category: category.optional(),
})

export async function listLinks(db: SupabaseClient, params: URLSearchParams): Promise<HqLink[]> {
  const p = linkQuery.parse(Object.fromEntries(params))
  const rows = await fetchAll<Record<string, unknown>>((from, to) => {
    let q = db.from("hq_links").select(LINK_SELECT).is("item.deleted_at", null).is("startup.deleted_at", null)
    for (const [key, value] of Object.entries(p)) if (value) q = q.eq(key, value)
    return q.order("pinned", { ascending: false }).order("created_at", { ascending: false }).order("id").range(from, to)
  }, 2000)
  return rows.map(toLink)
}

export async function createLink(db: SupabaseClient, input: z.infer<typeof createLinkSchema>) {
  const { data, error } = await db.from("hq_links").insert(input).select(LINK_SELECT).single()
  if (!error) return { link: toLink(data as unknown as Record<string, unknown>), created: true }
  if (error.code !== "23505") throw fromDb(error, "The capture or the record was not found")
  // Already linked: hand back that link.
  let q = db.from("hq_links").select(LINK_SELECT).eq("item_id", input.item_id)
  const target = TARGETS.find((t) => input[t])
  if (target) q = q.eq(target, input[target]!)
  else {
    q = q.eq("startup_id", input.startup_id!)
    for (const t of TARGETS) q = q.is(t, null)
  }
  const existing = await q.maybeSingle()
  if (existing.error || !existing.data) throw fromDb(error)
  return { link: toLink(existing.data as unknown as Record<string, unknown>), created: false }
}

export async function updateLink(db: SupabaseClient, id: string, input: z.infer<typeof updateLinkSchema>) {
  const { data, error } = await db.from("hq_links").update(input).eq("id", id).select(LINK_SELECT).maybeSingle()
  if (error) throw fromDb(error, "Link not found")
  if (!data) throw new ApiError("not_found", "Link not found")
  return toLink(data as unknown as Record<string, unknown>)
}

// ---------------------------------------------------------------------------- history and comments

const ENTITIES = ["startup", "project", "milestone", "task", "customer", "interaction", "opportunity", "experiment", "decision", "metric", "finance"] as const
const ACTIVITY_SELECT = "id,startup_id,entity,entity_id,action,summary,created_at"

export const commentSchema = z.object({
  startup_id: z.uuid(),
  entity: z.enum(ENTITIES),
  entity_id: z.uuid(),
  summary: z.string().trim().min(1).max(2000),
})

export async function listActivity(db: SupabaseClient, params: URLSearchParams) {
  const p = z
    .object({ startup_id: z.uuid().optional(), entity_id: z.uuid().optional(), limit: z.coerce.number().int().min(1).max(200).default(50) })
    .parse(Object.fromEntries(params))
  let q = db.from("hq_activity").select(ACTIVITY_SELECT).order("created_at", { ascending: false }).limit(p.limit)
  if (p.startup_id) q = q.eq("startup_id", p.startup_id)
  if (p.entity_id) q = q.eq("entity_id", p.entity_id)
  const { data, error } = await q
  if (error) throw fromDb(error)
  return data
}

export async function addComment(db: SupabaseClient, input: z.infer<typeof commentSchema>) {
  const { data, error } = await db.from("hq_activity").insert({ ...input, action: "comment" }).select(ACTIVITY_SELECT).single()
  if (error) throw fromDb(error, "Startup not found")
  return data
}
