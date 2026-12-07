import "server-only"
import type { SupabaseClient } from "@supabase/supabase-js"
import { hashKey } from "./email"
import { ApiError } from "./http"
import {
  companyRoleKey,
  formatSheetDate,
  idNumber,
  makeId,
  normalizeUrl,
  parseSheetDate,
  tabByKey,
  type TabKey,
  type TrackerTab,
} from "@/lib/tracker/schema"

export type RowData = Record<string, string>

export const ROW_COLUMNS =
  "id,tab,record_id,data,company,role,status,follow_up_on,applied_on,found_on,sheet_row,version,synced_version,pending_sheet,created_at,updated_at"

const MAX_VALUE = 5000
const KEY_RE = /^[A-Za-z0-9_-]{43}$/

export function mustTab(key: string): TrackerTab {
  const tab = tabByKey(key)
  if (!tab) throw new ApiError("validation_failed", `Unknown tab "${key}"`)
  return tab
}

/** Today in India (the sheet's dates are Indian dates), as YYYY-MM-DD. */
export function todayIst(): string {
  return new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)
}

function clean(v: unknown): string {
  if (v === null || v === undefined) return ""
  const s = typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : ""
  // Lone surrogates and NUL break Postgres jsonb.
  return s.replace(/\u0000/g, "").replace(/[\uD800-\uDFFF]/g, (c, i, all) => {
    const code = c.charCodeAt(0)
    const next = all.charCodeAt(i + 1)
    const prev = all.charCodeAt(i - 1)
    if (code <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) return c
    if (code >= 0xdc00 && prev >= 0xd800 && prev <= 0xdbff) return c
    return "�"
  }).trim().slice(0, MAX_VALUE)
}

/**
 * Keeps only the tab's own columns, as trimmed text.
 * strict (people typing in DumpBox): dropdown values must be one of the sheet's options and dates must be real
 * dates, written back as DD-MMM-YYYY. Not strict (rows coming from the sheet): kept exactly as the sheet shows them.
 */
export function cleanData(tab: TrackerTab, input: Record<string, unknown>, strict: boolean): RowData {
  const out: RowData = {}
  for (const h of tab.headers) {
    if (!(h in input)) continue
    let v = clean(input[h])
    if (strict && v) {
      const options = tab.dropdowns[h]
      if (options) {
        const hit = options.find((o) => o.toLowerCase() === v.toLowerCase())
        if (!hit) throw new ApiError("validation_failed", `${h} must be one of: ${options.join(", ")}`)
        v = hit
      }
      if (tab.dates.includes(h)) {
        const iso = parseSheetDate(v)
        if (!iso) throw new ApiError("validation_failed", `${h} is not a date (use DD-MMM-YYYY, e.g. 07-Dec-2026)`)
        v = formatSheetDate(iso)
      }
    }
    out[h] = v
  }
  return out
}

/** Empty values and missing keys mean the same thing. */
function same(a: RowData | null | undefined, b: RowData | null | undefined): boolean {
  const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])
  for (const k of keys) if ((a?.[k] ?? "") !== (b?.[k] ?? "")) return false
  return true
}

function compact(d: RowData): RowData {
  return Object.fromEntries(Object.entries(d).filter(([, v]) => v !== ""))
}

const firstDate = (tab: TrackerTab, data: RowData, headers: string[]) => {
  for (const h of headers) if (tab.headers.includes(h) && data[h]) return parseSheetDate(data[h])
  return null
}

/** The plain columns copied out of `data` for lists, filters, duplicates and search. */
export function derive(tab: TrackerTab, recordId: string, data: RowData) {
  const company = data[tab.title] ?? ""
  const role = data[tab.subtitle] ?? ""
  return {
    company: company.slice(0, 500),
    role: role.slice(0, 500),
    status: (data[tab.status] ?? "").slice(0, 100),
    url_norm: tab.url && data[tab.url] ? normalizeUrl(data[tab.url])?.slice(0, 2000) ?? null : null,
    cr_key: companyRoleKey(company, role)?.slice(0, 1000) ?? null,
    found_on: firstDate(tab, data, ["Date Found", "Outreach Date"]),
    applied_on: firstDate(tab, data, ["Date Applied", "Email Sent Date", "Proposal Date"]),
    follow_up_on: firstDate(tab, data, [tab.followUp]),
    search_text: [recordId, ...Object.values(data)].join(" \n").toLowerCase().slice(0, 100_000),
  }
}

// ───────────────────────── Sync key (the Apps Script) ─────────────────────────

/** The sheet script authenticates with a tracker sync key, not a sign-in. Returns whose sheet it is. */
export async function userForSyncKey(admin: SupabaseClient, request: Request, stamp: "push" | "pull"): Promise<string> {
  const header = request.headers.get("authorization") ?? ""
  const key = /^Bearer\s+(\S+)$/i.exec(header)?.[1] ?? ""
  const denied = new ApiError("unauthorized", "This sync key does not exist or has been turned off. Make a new one in DumpBox → Settings → Applications.")
  if (!KEY_RE.test(key)) throw denied
  const { data, error } = await admin.from("tracker_sync_keys").select("id,user_id").eq("key_hash", hashKey(key)).maybeSingle()
  if (error) throw new ApiError("internal_error", "Could not check the sync key")
  if (!data) throw denied
  const now = new Date().toISOString()
  await admin
    .from("tracker_sync_keys")
    .update({ last_used_at: now, ...(stamp === "push" ? { last_push_at: now } : { last_pull_at: now }) })
    .eq("id", data.id as string)
  return data.user_id as string
}

// ───────────────────────── sheet → DumpBox ─────────────────────────

export type SheetRow = { record_id: string; sheet_row?: number | null; data: Record<string, unknown> }
export type PushResult = { created: number; updated: number; unchanged: number; merged: number; removed: number; skipped: string[] }

type Existing = {
  id: string
  record_id: string
  data: RowData
  synced_data: RowData | null
  sheet_row: number | null
  version: number
  synced_version: number
  deleted_at: string | null
  url_norm: string | null
  cr_key: string | null
}

/** Rows over this many bytes are left out of a push instead of failing the whole batch (the table allows 100 kB). */
const MAX_ROW_BYTES = 90_000

async function fetchAll<T>(build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build(from, from + 999)
    if (error) throw new ApiError("internal_error", error.message)
    out.push(...(data ?? []))
    if (!data || data.length < 1000) return out
  }
}

/**
 * Saves rows sent by the sheet. A row that DumpBox also changed and the sheet has not received yet is merged column by
 * column: the sheet's edit wins where the sheet changed a column; DumpBox's edit stays (and is still sent to the
 * sheet) where only DumpBox changed it. Rows the sheet sends unchanged are not written at all.
 * `allIds` (a full sync's final batch): rows of this tab that the sheet no longer has are hidden in DumpBox.
 */
export async function pushRows(admin: SupabaseClient, userId: string, tab: TrackerTab, rows: SheetRow[], allIds?: string[]): Promise<PushResult> {
  const result: PushResult = { created: 0, updated: 0, unchanged: 0, merged: 0, removed: 0, skipped: [] }
  const valid = new Map<string, SheetRow>()
  for (const r of rows) {
    const id = String(r.record_id ?? "").trim().toUpperCase()
    if (!/^[A-Z]{1,8}-[0-9]{1,7}$/.test(id)) {
      if (id) result.skipped.push(id)
      continue
    }
    valid.set(id, { ...r, record_id: id })
  }
  const ids = [...valid.keys()]
  const known = new Map<string, Existing>()
  for (let i = 0; i < ids.length; i += 300) {
    const { data, error } = await admin
      .from("tracker_rows")
      .select("id,record_id,data,synced_data,sheet_row,version,synced_version,deleted_at,url_norm,cr_key")
      .eq("user_id", userId)
      .eq("tab", tab.key)
      .in("record_id", ids.slice(i, i + 300))
    if (error) throw new ApiError("internal_error", error.message)
    for (const e of (data ?? []) as Existing[]) known.set(e.record_id, e)
  }

  const inserts: Record<string, unknown>[] = []
  let topId: number | null = null
  for (const [recordId, r] of valid) {
    const sheet = cleanData(tab, r.data ?? {}, false)
    if (Buffer.byteLength(JSON.stringify(compact(sheet))) > MAX_ROW_BYTES) {
      result.skipped.push(recordId)
      continue
    }
    const sheetRow = Number.isInteger(r.sheet_row) && (r.sheet_row as number) >= 2 ? (r.sheet_row as number) : null
    let e = known.get(recordId)
    if (e && e.synced_version === 0 && !e.deleted_at) {
      // DumpBox gave this ID to a new row that has not reached the sheet yet, and the sheet gave the same ID to a row of
      // its own. Unless they are the same opportunity, the DumpBox row moves to a free ID (it reaches the sheet under it).
      const d = derive(tab, recordId, sheet)
      const sameOne = (d.url_norm && d.url_norm === e.url_norm) || (d.cr_key && d.cr_key === e.cr_key)
      if (!sameOne) {
        topId ??= await highestId(admin, userId, tab)
        topId = Math.max(topId, ...ids.map((x) => idNumber(x) ?? 0)) + 1
        const newId = makeId(tab, topId)
        const { data: moved, error } = await admin
          .from("tracker_rows")
          .update({ record_id: newId, search_text: derive(tab, newId, e.data).search_text })
          .eq("id", e.id)
          .eq("version", e.version)
          .select("id")
        if (error) throw new ApiError("internal_error", error.message)
        if (!moved?.length) {
          result.skipped.push(recordId) // edited this instant: the next push sorts it out
          continue
        }
        e = undefined
      }
    }
    if (!e) {
      inserts.push({ user_id: userId, tab: tab.key, record_id: recordId, data: compact(sheet), synced_data: compact(sheet), sheet_row: sheetRow, version: 1, synced_version: 1, ...derive(tab, recordId, sheet) })
      continue
    }
    const base = e.synced_data ?? {}
    const pending = e.version > e.synced_version
    const merged: RowData = { ...sheet }
    let kept = 0
    if (pending) {
      for (const k of tab.headers) {
        const app = e.data[k] ?? ""
        if (app !== (base[k] ?? "") && (sheet[k] ?? "") === (base[k] ?? "")) {
          merged[k] = app
          kept++
        }
      }
    }
    const clean = same(merged, sheet)
    const nothingNew = same(merged, e.data) && same(sheet, e.synced_data) && sheetRow === e.sheet_row && !e.deleted_at && (!pending || !clean)
    if (nothingNew) {
      result.unchanged++
      continue
    }
    const dataChanged = !same(merged, e.data)
    const patch: Record<string, unknown> = {
      data: compact(merged),
      synced_data: compact(sheet),
      sheet_row: sheetRow ?? e.sheet_row,
      deleted_at: null,
      ...derive(tab, recordId, merged),
    }
    // A new value from the sheet is a new version, so a DumpBox editor opened before it cannot save over it unseen.
    const version = dataChanged ? e.version + 1 : e.version
    if (dataChanged) patch.version = version
    if (clean) patch.synced_version = version
    const { data: done, error } = await admin.from("tracker_rows").update(patch).eq("id", e.id).eq("version", e.version).select("id")
    if (error) throw new ApiError("internal_error", error.message)
    if (!done?.length) {
      // Changed in DumpBox a moment ago: the next push (or full sync) merges it.
      result.skipped.push(recordId)
      continue
    }
    if (kept) result.merged++
    result.updated++
  }
  for (let i = 0; i < inserts.length; i += 200) {
    const { error } = await admin.from("tracker_rows").upsert(inserts.slice(i, i + 200), { onConflict: "user_id,tab,record_id", ignoreDuplicates: true })
    if (error) throw new ApiError("internal_error", `Could not save rows: ${error.message}`)
  }
  result.created = inserts.length

  if (allIds) {
    const present = new Set(allIds.map((x) => String(x).trim().toUpperCase()))
    const live = await fetchAll<{ id: string; record_id: string; version: number; synced_version: number }>((from, to) =>
      admin.from("tracker_rows").select("id,record_id,version,synced_version").eq("user_id", userId).eq("tab", tab.key).is("deleted_at", null).range(from, to),
    )
    // A row is hidden only when it once came from (or went to) the sheet and has nothing waiting to be written there.
    const gone = live.filter((r) => !present.has(r.record_id) && r.synced_version > 0 && r.version <= r.synced_version)
    // An empty list is more likely a read problem than a cleared tab: never hide everything at once.
    if (gone.length && present.size > 0) {
      for (let i = 0; i < gone.length; i += 200) {
        const { error } = await admin.from("tracker_rows").update({ deleted_at: new Date().toISOString() }).in("id", gone.slice(i, i + 200).map((g) => g.id))
        if (error) throw new ApiError("internal_error", error.message)
      }
      result.removed = gone.length
    }
  }
  return result
}

// ───────────────────────── DumpBox → sheet ─────────────────────────

export async function pendingForSheet(admin: SupabaseClient, userId: string) {
  const { data, error } = await admin
    .from("tracker_rows")
    .select("id,tab,record_id,data,synced_data,sheet_row,version,synced_version")
    .eq("user_id", userId)
    .eq("pending_sheet", true)
    .is("deleted_at", null)
    .order("updated_at")
    .limit(200)
  if (error) throw new ApiError("internal_error", error.message)
  // The script numbers rows it adds above every ID DumpBox already uses in that tab, hidden ones included.
  const maxIds: Record<string, number> = {}
  for (const key of new Set((data ?? []).map((r) => r.tab as string))) {
    const tab = tabByKey(key)!
    maxIds[tab.name] = await highestId(admin, userId, tab)
  }
  const rows = (data ?? []).map((r) => {
    const tab = tabByKey(r.tab as string)!
    return {
      id: r.id as string,
      tab: tab.key,
      tab_name: tab.name,
      columns: tab.headers,
      record_id: r.record_id as string,
      data: r.data as RowData,
      sheet_row: r.sheet_row as number | null,
      version: r.version as number,
      is_new: (r.synced_version as number) === 0,
      /** What the sheet had when last in step: the script writes only cells DumpBox changed since, and only where the sheet still has this. */
      base: (r.synced_data as RowData | null) ?? null,
    }
  })
  return { rows, max_ids: maxIds }
}

export type AckItem = { id: string; version: number; record_id?: string; sheet_row?: number | null; merged?: boolean; error?: string }

/** The script wrote these rows into the sheet (possibly under a new ID if the old one was taken there). */
export async function ackSheet(admin: SupabaseClient, userId: string, items: AckItem[]) {
  let acked = 0
  const problems: string[] = []
  for (const it of items) {
    if (it.error) {
      problems.push(`${it.record_id ?? it.id}: ${it.error.slice(0, 200)}`)
      continue
    }
    const { data: row, error } = await admin
      .from("tracker_rows")
      .select("id,tab,record_id,data,version")
      .eq("user_id", userId)
      .eq("id", it.id)
      .maybeSingle()
    if (error) throw new ApiError("internal_error", error.message)
    if (!row || row.version !== it.version) continue // changed again since: the next pull sends it
    const tab = tabByKey(row.tab as string)!
    const patch: Record<string, unknown> = { synced_version: it.version, synced_data: row.data }
    if (Number.isInteger(it.sheet_row) && (it.sheet_row as number) >= 2) patch.sheet_row = it.sheet_row
    const newId = (it.record_id ?? "").trim().toUpperCase()
    if (newId && newId !== row.record_id && /^[A-Z]{1,8}-[0-9]{1,7}$/.test(newId)) {
      const { data: clash } = await admin
        .from("tracker_rows")
        .select("id,data,version,synced_version,deleted_at")
        .eq("user_id", userId)
        .eq("tab", tab.key)
        .eq("record_id", newId)
        .maybeSingle()
      if (clash && it.merged) {
        // The script found this opportunity already in the sheet and filled its empty cells: one row, not two.
        // The sheet row (with those cells) comes back in the script's next push; this copy is hidden.
        const { error: e3 } = await admin
          .from("tracker_rows")
          .update({ deleted_at: new Date().toISOString(), synced_version: it.version, synced_data: row.data })
          .eq("id", it.id)
          .eq("version", it.version)
        if (e3) throw new ApiError("internal_error", e3.message)
        acked++
        continue
      }
      if (clash && clash.synced_version === 0 && !clash.deleted_at) {
        // A row added in DumpBox after this pull started took the ID; it has not reached the sheet, so it moves.
        const moveTo = makeId(tab, (await highestId(admin, userId, tab)) + 1)
        const { data: moved, error: e4 } = await admin
          .from("tracker_rows")
          .update({ record_id: moveTo, search_text: derive(tab, moveTo, clash.data as RowData).search_text })
          .eq("id", clash.id)
          .eq("version", clash.version)
          .select("id")
        if (e4) throw new ApiError("internal_error", e4.message)
        if (!moved?.length) continue // edited this instant: the next pull tries again
      } else if (clash) {
        problems.push(`${row.record_id}: the sheet gave it ${newId}, which DumpBox already has`)
        continue
      }
      patch.record_id = newId
      Object.assign(patch, { search_text: derive(tab, newId, row.data as RowData).search_text })
    }
    const { error: e2 } = await admin.from("tracker_rows").update(patch).eq("id", it.id).eq("version", it.version)
    if (e2) throw new ApiError("internal_error", e2.message)
    acked++
  }
  return { acked, problems }
}

// ───────────────────────── People editing in DumpBox ─────────────────────────

/** Finds a row in this tab with the same job link or the same company + role. */
async function findDuplicate(admin: SupabaseClient, userId: string, tab: TrackerTab, data: RowData, exceptId?: string) {
  const d = derive(tab, "X-1", data)
  for (const [col, val] of [["url_norm", d.url_norm], ["cr_key", d.cr_key]] as const) {
    if (!val) continue
    let q = admin.from("tracker_rows").select(ROW_COLUMNS).eq("user_id", userId).eq("tab", tab.key).eq(col, val).is("deleted_at", null).limit(1)
    if (exceptId) q = q.neq("id", exceptId)
    const { data: hit, error } = await q
    if (error) throw new ApiError("internal_error", error.message)
    if (hit?.length) return hit[0] as unknown as { id: string; data: RowData; version: number; record_id: string }
  }
  return null
}

/** Highest ID number used in the tab, hidden rows included. */
async function highestId(admin: SupabaseClient, userId: string, tab: TrackerTab) {
  const ids = await fetchAll<{ record_id: string }>((from, to) => admin.from("tracker_rows").select("record_id").eq("user_id", userId).eq("tab", tab.key).range(from, to))
  return ids.reduce((m, r) => Math.max(m, idNumber(r.record_id) ?? 0), 0)
}

/** Next free ID in the tab (highest number seen, including hidden rows, plus one). */
async function nextId(admin: SupabaseClient, userId: string, tab: TrackerTab) {
  return makeId(tab, (await highestId(admin, userId, tab)) + 1)
}

/**
 * New opportunity typed in DumpBox. A row with the same link or company + role in that tab is updated instead:
 * only its empty fields are filled, so nothing already there (its status above all) is changed. New rows start at the tab's first status ("Found", never "Applied") and, for job tabs,
 * get today's Date Found.
 */
export async function createRow(admin: SupabaseClient, userId: string, tabKey: TabKey, input: Record<string, unknown>) {
  const tab = mustTab(tabKey)
  const data = cleanData(tab, input, true)
  if (!data[tab.title]) throw new ApiError("validation_failed", `${tab.title} is required`)
  const dup = await findDuplicate(admin, userId, tab, data)
  if (dup) {
    const merged: RowData = { ...dup.data }
    for (const [k, v] of Object.entries(compact(data))) if (!merged[k]) merged[k] = v
    const row = same(merged, dup.data)
      ? (await admin.from("tracker_rows").select(ROW_COLUMNS).eq("id", dup.id).single()).data
      : await saveEdit(admin, tab, dup.id, dup.version, dup.record_id, merged)
    return { row, duplicate_of: dup.record_id }
  }
  if (!data[tab.status]) data[tab.status] = tab.firstStatus
  if (tab.headers.includes("Date Found") && !data["Date Found"]) data["Date Found"] = formatSheetDate(todayIst())
  for (let attempt = 0; attempt < 3; attempt++) {
    const recordId = await nextId(admin, userId, tab)
    const { data: row, error } = await admin
      .from("tracker_rows")
      .insert({ user_id: userId, tab: tab.key, record_id: recordId, data: compact(data), synced_data: null, version: 1, synced_version: 0, ...derive(tab, recordId, data) })
      .select(ROW_COLUMNS)
      .single()
    if (!error) return { row, duplicate_of: null }
    if (error.code !== "23505") throw new ApiError("internal_error", error.message)
  }
  throw new ApiError("conflict", "Could not pick a free ID, try again")
}

async function saveEdit(admin: SupabaseClient, tab: TrackerTab, id: string, version: number, recordId: string, data: RowData) {
  const { data: row, error } = await admin
    .from("tracker_rows")
    .update({ data: compact(data), version: version + 1, ...derive(tab, recordId, data) })
    .eq("id", id)
    .eq("version", version)
    .select(ROW_COLUMNS)
    .maybeSingle()
  if (error) throw new ApiError("internal_error", error.message)
  if (!row) throw new ApiError("conflict", "This row changed in the meantime (maybe in the sheet). Reload it and try again.")
  return row
}

/** Changes some fields of a row. `base_version` (optional) refuses the save if the row changed since it was opened. */
export async function updateRow(admin: SupabaseClient, userId: string, id: string, input: Record<string, unknown>, baseVersion?: number) {
  const { data: cur, error } = await admin.from("tracker_rows").select("id,tab,record_id,data,version,deleted_at").eq("user_id", userId).eq("id", id).maybeSingle()
  if (error) throw new ApiError("internal_error", error.message)
  if (!cur || cur.deleted_at) throw new ApiError("not_found", "Not found")
  if (baseVersion !== undefined && baseVersion !== cur.version)
    throw new ApiError("conflict", "This row changed in the meantime (maybe in the sheet). Reload it and try again.")
  const tab = mustTab(cur.tab as string)
  const patch = cleanData(tab, input, true)
  const merged = { ...(cur.data as RowData), ...patch }
  if (same(merged, cur.data as RowData)) {
    const { data: row } = await admin.from("tracker_rows").select(ROW_COLUMNS).eq("id", id).single()
    return row
  }
  return saveEdit(admin, tab, id, cur.version as number, cur.record_id as string, merged)
}
