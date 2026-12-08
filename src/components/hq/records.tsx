"use client"
/** One list, one board and one form for every record type, drawn from src/lib/hq/schema.ts. */
import { useCallback, useState, type ReactNode } from "react"
import { api, ApiFailure, call, uploadFile } from "@/lib/client/api"
import { failText, hqApi, useLoad } from "@/lib/client/hq"
import { optionLabel, RESOURCES, TASK_STATUSES, type Field, type HqActivity, type HqRecord, type Resource, type ResourceKey } from "@/lib/hq/schema"
import type { Item } from "@/lib/client/types"
import { Button, Modal } from "../app/ui"
import { Icon } from "../app/icons"
import { Async, Block, Chip, Empty, Segmented, card, dateTimeText, field, nameOf, numberText, small, summaryText, toneOf, useHq, valueText, dateText, type RecordTarget } from "./parts"
import { Captures, type LinkTarget } from "./documents"

/** The word the history uses for each record type. */
export const ENTITY: Record<ResourceKey, string> = {
  startups: "startup",
  projects: "project",
  milestones: "milestone",
  customers: "customer",
  interactions: "interaction",
  opportunities: "opportunity",
  experiments: "experiment",
  decisions: "decision",
  metrics: "metric",
  "metric-values": "metric",
  finance: "finance",
}

// ---------------------------------------------------------------------------- list and board

type ListProps = {
  resource: ResourceKey
  startupId: string | null
  /** Board columns come from this field. */
  boardBy?: string
  /** A second filter besides the status, e.g. stage for startups. */
  extraFilter?: string
  /** Shown above the list, from the records that are loaded. */
  summary?: (records: HqRecord[]) => ReactNode
}

export function RecordList({ resource, startupId, boardBy, extraFilter, summary }: ListProps) {
  const hq = useHq()
  const r = RESOURCES[resource]
  const [q, setQ] = useState("")
  const [status, setStatus] = useState("")
  const [extra, setExtra] = useState("")
  const [view, setView] = useState<"list" | "board">("list")
  const [deleted, setDeleted] = useState(false)
  const owned = resource === "startups" ? null : startupId
  const state = useLoad(`list:${resource}:${owned}:${deleted}`, () => hqApi.list(resource, { startup_id: owned, deleted: deleted ? "1" : undefined }), hq.rev)
  const statusField = r.fields.find((f) => f.key === r.status)
  const extraField = r.fields.find((f) => f.key === extraFilter)
  const boardField = r.fields.find((f) => f.key === boardBy)

  const shown = (records: HqRecord[]) =>
    records.filter(
      (x) =>
        (!status || x[r.status!] === status) &&
        (!extra || x[extraFilter!] === extra) &&
        (!q.trim() || [r.title, ...r.summary, "description", "company", "notes"].some((k) => String(x[k] ?? "").toLowerCase().includes(q.trim().toLowerCase()))),
    )

  const openRow = (x: HqRecord) => (resource === "startups" ? hq.go({ startup: x.id, section: "home" }) : hq.open({ key: resource, id: x.id }))

  async function change(x: HqRecord, body: Record<string, unknown>, done?: string) {
    try {
      await hqApi.update(resource, x.id, body)
      if (done) hq.notify(done)
      if (resource === "startups") void hq.planner.sync()
    } catch (e) {
      hq.notify(failText(e), "error")
    }
    hq.changed()
  }

  const newButton = (
    <Button kind="primary" onClick={() => hq.open({ key: resource, preset: owned ? { startup_id: owned } : undefined })} disabled={resource !== "startups" && !hq.startups.length}>
      <Icon.plus /> New {r.label.toLowerCase()}
    </Button>
  )

  const meta = (x: HqRecord) =>
    [
      !startupId && resource !== "startups" ? hq.startupName(x.startup_id) : "",
      summaryText(r, x),
      resource === "projects" && Number(x.tasks_total) ? `${x.tasks_done}/${x.tasks_total} tasks done` : "",
      resource === "startups" ? `${x.open_tasks ?? 0} open tasks · ${x.open_projects ?? 0} open projects` : "",
      resource === "startups" && x.next_milestone ? `Next: ${(x.next_milestone as { title: string; due_on: string }).title} (${dateText((x.next_milestone as { due_on: string }).due_on)})` : "",
      resource === "startups" && x.last_activity_at ? `Last activity ${dateTimeText(x.last_activity_at)}` : "",
      resource === "metrics" ? latestText(x) : "",
    ]
      .filter(Boolean)
      .join(" · ")

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <input aria-label={`Filter ${r.plural.toLowerCase()}`} value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Filter ${r.plural.toLowerCase()}`} className={`${small} min-w-36 flex-1 sm:max-w-60`} />
        {statusField?.options ? <FilterSelect f={statusField} value={status} onChange={setStatus} /> : null}
        {extraField?.options ? <FilterSelect f={extraField} value={extra} onChange={setExtra} /> : null}
        {boardField && !deleted ? <Segmented label="View" value={view} onChange={setView} options={[["list", "List"], ["board", "Board"]]} /> : null}
        <label className="inline-flex items-center gap-1.5 text-sm text-ink-2">
          <input type="checkbox" checked={deleted} onChange={(e) => setDeleted(e.target.checked)} /> Deleted
        </label>
        <span className="ml-auto">{newButton}</span>
      </div>

      <Async state={state}>
        {(records) => {
          const rows = shown(records)
          if (!rows.length) return <Empty>{deleted ? "Nothing deleted." : records.length ? "Nothing matches that filter." : `No ${r.plural.toLowerCase()} yet.`}</Empty>
          return (
            <>
              {summary && !deleted ? summary(records) : null}
              {view === "board" && boardField?.options && !deleted ? (
                <div className="flex gap-3 overflow-x-auto pb-2">
                  {[...boardField.options, ...(rows.some((x) => !x[boardField.key]) ? [{ value: "", label: "Not set" }] : [])].map((column) => {
                    const cards = rows.filter((x) => (x[boardField.key] ?? "") === column.value)
                    return (
                      <div key={column.value} className="w-64 shrink-0 space-y-2">
                        <h3 className="text-xs font-semibold text-ink-2">
                          {column.label} <span className="text-ink-3">{cards.length}</span>
                        </h3>
                        {cards.map((x) => (
                          <div key={x.id} className={`${card} p-2.5`}>
                            <button type="button" onClick={() => openRow(x)} className="block w-full text-left">
                              <span className="block text-sm font-medium break-words hover:text-accent">{nameOf(r, x)}</span>
                              <span className="block text-xs text-ink-3">{meta(x)}</span>
                            </button>
                            <select aria-label={`Move ${nameOf(r, x)}`} value={String(x[boardField.key] ?? "")} onChange={(e) => change(x, { [boardField.key]: e.target.value || null, base_version: x.version })} className="mt-2 w-full rounded-lg border border-line bg-bg px-1.5 py-1 text-xs">
                              {!x[boardField.key] ? <option value="">Not set</option> : null}
                              {boardField.options!.map((o) => (
                                <option key={o.value} value={o.value}>
                                  {o.label}
                                </option>
                              ))}
                            </select>
                          </div>
                        ))}
                      </div>
                    )
                  })}
                </div>
              ) : (
                <ul className={`${card} divide-y divide-line`}>
                  {rows.map((x) => (
                    <li key={x.id} className="flex items-center gap-2 px-3 py-2">
                      {resource === "startups" ? <Logo startup={x} /> : null}
                      <button type="button" onClick={() => (deleted ? undefined : openRow(x))} disabled={deleted} className="min-w-0 flex-1 text-left">
                        <span className={`block truncate text-sm font-medium ${deleted ? "text-ink-3" : "hover:text-accent"}`}>{nameOf(r, x)}</span>
                        {resource === "startups" && x.description ? <span className="block truncate text-xs text-ink-2">{String(x.description)}</span> : null}
                        <span className={`block text-xs text-ink-3 ${resource === "startups" ? "" : "truncate"}`}>{meta(x)}</span>
                      </button>
                      {/* Stacked on a phone, so two chips do not squeeze the text beside them. */}
                      <span className="flex shrink-0 flex-col items-end gap-1 empty:hidden sm:flex-row sm:items-center sm:gap-2">
                        {resource === "startups" ? <Chip>{valueText(r.fields.find((f) => f.key === "stage"), x)}</Chip> : null}
                        {statusField && x[statusField.key] ? <Chip tone={toneOf(x[statusField.key])}>{valueText(statusField, x)}</Chip> : null}
                      </span>
                      {deleted ? (
                        <Button onClick={() => change(x, { deleted: false }, `${r.label} restored`)}>
                          <Icon.restore /> Restore
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )
        }}
      </Async>
    </div>
  )
}

/** The startup's picture, or its first letter. */
function Logo({ startup }: { startup: HqRecord }) {
  const id = startup.logo_item_id as string | null
  const url = useImageUrl(id)
  // eslint-disable-next-line @next/next/no-img-element -- a signed, short-lived address
  if (url.data) return <img src={url.data} alt="" className="h-9 w-9 shrink-0 rounded-lg border border-line object-cover" />
  return (
    <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-line bg-panel-2 text-sm font-semibold text-ink-2">
      {String(startup.name).trim().charAt(0).toUpperCase()}
    </span>
  )
}

const useImageUrl = (itemId: string | null) =>
  useLoad(itemId ? `image:${itemId}` : null, async () => {
    const { item } = await call<{ item: Item }>("GET", `/v1/items/${itemId}`)
    return item.files?.[0] ? (await api.fileUrls(item.files[0].id)).view_url : null
  })

function FilterSelect({ f, value, onChange }: { f: Field; value: string; onChange: (v: string) => void }) {
  return (
    <select aria-label={f.label} value={value} onChange={(e) => onChange(e.target.value)} className={small}>
      <option value="">All: {f.label.toLowerCase()}</option>
      {f.options!.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  )
}

type Reading = { value: number; recorded_on: string }
export function latestText(metric: HqRecord) {
  const latest = metric.latest as Reading | null | undefined
  if (!latest) return "No readings yet"
  const previous = metric.previous as Reading | null | undefined
  const change = previous ? latest.value - previous.value : null
  const unit = metric.unit ? ` ${metric.unit}` : ""
  return `Latest ${numberText(latest.value)}${unit} on ${dateText(latest.recorded_on)}${change ? ` (${change > 0 ? "+" : ""}${numberText(change)})` : ""}`
}

// ---------------------------------------------------------------------------- the form

type Values = Record<string, string>

const localDateTime = (iso: string) => {
  const d = new Date(iso)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

function toInput(f: Field, v: unknown): string {
  if (v === null || v === undefined) return ""
  if (f.type === "urls") return (v as string[]).join("\n")
  if (f.type === "datetime") return localDateTime(String(v))
  return String(v)
}

function toApi(f: Field, v: string): unknown {
  if (f.type === "urls") return v.split("\n").map((s) => s.trim()).filter(Boolean)
  if (v.trim() === "") return null
  if (f.type === "number" || f.type === "integer") return Number(v)
  if (f.type === "datetime") return new Date(v).toISOString()
  return v
}

/** "Today" and "now" by this device's clock: left to the database they would be UTC, which is yesterday before 05:30 IST. */
const nowFor = (f: Field) => (!f.notNull ? "" : f.type === "datetime" ? localDateTime(new Date().toISOString()) : f.type === "date" ? localDateTime(new Date().toISOString()).slice(0, 10) : "")

const initialValues = (r: Resource, record: HqRecord | null, preset: Record<string, unknown> = {}): Values =>
  Object.fromEntries(
    r.fields.map((f) => {
      if (record) return [f.key, toInput(f, record[f.key])]
      if (preset[f.key] !== undefined) return [f.key, toInput(f, preset[f.key])]
      return [f.key, f.default ?? nowFor(f)]
    }),
  )

export function RecordDialog({ target, onClose }: { target: RecordTarget; onClose: () => void }) {
  const r = RESOURCES[target.key]
  const state = useLoad(target.id ? `record:${target.key}:${target.id}` : null, () => hqApi.get(target.key, target.id!))
  const record = state.data
  return (
    <Modal title={target.id ? r.label : `New ${r.label.toLowerCase()}`} onClose={onClose} wide>
      {target.id && !record ? (
        <Async state={state}>{() => null}</Async>
      ) : (
        // Keyed by version, so a reload after a clash starts the form again from what is saved.
        <RecordForm key={record ? `${record.id}:${record.version}` : "new"} target={target} record={record} onReload={state.reload} onClose={onClose} />
      )}
    </Modal>
  )
}

function RecordForm({ target, record, onReload, onClose }: { target: RecordTarget; record: HqRecord | null; onReload: () => void; onClose: () => void }) {
  const hq = useHq()
  const r = RESOURCES[target.key]
  const [values, setValues] = useState<Values>(() => {
    const preset = { ...(target.preset ?? {}) }
    // With one startup there is nothing to choose.
    if (!preset.startup_id && hq.startups.length === 1 && r.fields.some((f) => f.key === "startup_id")) preset.startup_id = hq.startups[0].id
    return initialValues(r, record, preset)
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [stale, setStale] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  // A new record's id is fixed up front, so pressing Save again after a lost reply cannot make a second one.
  const [newId] = useState(() => crypto.randomUUID())
  const startupId = record?.startup_id ?? (record && target.key === "startups" ? record.id : values.startup_id) ?? ""

  const refKeys = [...new Set(r.fields.filter((f) => f.type === "ref" && f.ref !== "startups").map((f) => f.ref!))]
  const refs = useLoad(refKeys.length && startupId ? `refs:${target.key}:${startupId}` : null, async () =>
    Object.fromEntries(await Promise.all(refKeys.map(async (k) => [k, await hqApi.list(k, { startup_id: startupId })] as const))),
  )

  const set = (key: string, value: string) =>
    setValues((cur) => {
      const next = { ...cur, [key]: value }
      // Links to another startup's records do not carry over.
      if (key === "startup_id") for (const f of r.fields) if (f.type === "ref" && f.key !== "startup_id") next[f.key] = ""
      return next
    })

  const dirty = Boolean(record) && r.fields.some((f) => !f.fixed && values[f.key] !== toInput(f, record![f.key]))

  async function save() {
    const missing = r.fields.find((f) => f.required && !values[f.key]?.trim())
    if (missing) {
      setError(`${missing.label} is needed`)
      return
    }
    const body: Record<string, unknown> = {}
    if (record) {
      const before = initialValues(r, record)
      for (const f of r.fields) if (!f.fixed && values[f.key] !== before[f.key]) body[f.key] = toApi(f, values[f.key])
      if (!Object.keys(body).length) {
        onClose()
        return
      }
      body.base_version = record.version
    } else {
      body.id = newId
      for (const f of r.fields) if (values[f.key]?.trim()) body[f.key] = toApi(f, values[f.key])
    }
    setBusy(true)
    setError(null)
    try {
      const saved = record ? await hqApi.update(target.key, record.id, body) : await hqApi.create(target.key, body)
      hq.notify(record ? "Saved" : `${r.label} added`)
      hq.changed()
      if (target.key === "startups") void hq.planner.sync()
      onClose()
      if (!record && target.key === "startups") hq.go({ startup: saved.id, section: "home" })
    } catch (e) {
      setStale(e instanceof ApiFailure && e.status === 409)
      setError(failText(e))
      setBusy(false)
    }
  }

  async function remove() {
    setBusy(true)
    try {
      await hqApi.remove(target.key, record!.id)
      hq.notify(`${r.label} deleted. Tick "Deleted" on the list to restore it.`)
      void hq.planner.sync()
      hq.changed()
      onClose()
      if (target.key === "startups") hq.go({ startup: null, section: "portfolio" })
    } catch (e) {
      setError(failText(e))
      setBusy(false)
    }
  }

  const goesWith =
    target.key === "startups"
      ? " Its projects, tasks, customers and other records go with it."
      : target.key === "customers"
        ? " Its conversations go with it."
        : target.key === "metrics"
          ? " Its readings go with it."
          : ""

  return (
    <div className="space-y-5">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          {r.fields.map((f) => (
            <div key={f.key} className={f.type === "text" || f.type === "urls" || f.type === "image" || f.key === r.title ? "sm:col-span-2" : ""}>
              <label htmlFor={`hq-${f.key}`} className="mb-1 block text-xs font-medium text-ink-2">
                {f.label}
                {f.required ? <span className="text-danger"> *</span> : null}
              </label>
              <Input f={f} value={values[f.key] ?? ""} onChange={(v) => set(f.key, v)} locked={Boolean(record && f.fixed)} refs={refs.data?.[f.ref as string] ?? []} selfId={record?.id} />
            </div>
          ))}
        </div>
        {record ? <p className="text-xs text-ink-3">Added {dateTimeText(record.created_at)}</p> : null}
        {refs.error ? <p className="text-sm text-danger">{refs.error}</p> : null}
        {error ? (
          <div className="flex flex-wrap items-center gap-2 text-sm text-danger" role="alert">
            {error}
            {stale ? <Button onClick={onReload}>Load the saved version</Button> : null}
          </div>
        ) : null}
        {confirmDelete ? (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-danger p-3 text-sm" role="alertdialog" aria-label="Confirm delete">
            <span className="flex-1">
              Delete this {r.label.toLowerCase()}?{goesWith} You can restore it later.
            </span>
            <Button kind="danger" onClick={remove} disabled={busy}>Delete</Button>
            <Button onClick={() => setConfirmDelete(false)}>Cancel</Button>
          </div>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
          <div>
            {record ? (
              <Button kind="ghost" onClick={() => setConfirmDelete(true)} disabled={busy} className="text-danger">
                <Icon.trash /> Delete
              </Button>
            ) : null}
          </div>
          <div className="flex gap-2">
            <Button onClick={onClose}>Cancel</Button>
            <Button type="submit" kind="primary" disabled={busy}>
              Save
            </Button>
          </div>
        </div>
      </form>
      {record ? <Extras resource={target.key} record={record} dirty={dirty} onClose={onClose} /> : null}
    </div>
  )
}

function Input({ f, value, onChange, locked, refs, selfId }: { f: Field; value: string; onChange: (v: string) => void; locked: boolean; refs: HqRecord[]; selfId?: string }) {
  const hq = useHq()
  const id = `hq-${f.key}`
  if (f.type === "text") return <textarea id={id} value={value} onChange={(e) => onChange(e.target.value)} rows={3} maxLength={20000} placeholder={f.help} className={field} />
  if (f.type === "urls") return <textarea id={id} value={value} onChange={(e) => onChange(e.target.value)} rows={2} placeholder="https://… one per line" className={field} />
  if (f.type === "image") return <ImageInput id={id} value={value} onChange={onChange} />
  if (f.type === "select")
    return (
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={field}>
        {f.default === undefined && !f.required ? <option value="">—</option> : null}
        {f.options!.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    )
  if (f.type === "ref") {
    const options = f.ref === "startups" ? hq.startups : refs.filter((x) => x.id !== selfId)
    const target = RESOURCES[f.ref!]
    return (
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={field} disabled={locked}>
        <option value="">{f.required ? `Choose a ${target.label.toLowerCase()}` : "—"}</option>
        {options.map((x) => (
          <option key={x.id} value={x.id}>
            {nameOf(target, x)}
          </option>
        ))}
      </select>
    )
  }
  const type = f.type === "date" ? "date" : f.type === "datetime" ? "datetime-local" : f.type === "number" || f.type === "integer" ? "number" : f.type === "url" ? "url" : "text"
  const input = (
    <input
      list={f.suggestions ? `${id}-list` : undefined}
      id={id}
      type={type}
      value={value}
      onChange={(e) => onChange(f.type === "currency" ? e.target.value.toUpperCase() : e.target.value)}
      maxLength={f.type === "currency" ? 3 : f.type === "string" ? (f.max ?? 200) : undefined}
      min={f.type === "number" || f.type === "integer" ? f.min : undefined}
      max={f.type === "integer" ? f.max : undefined}
      step={f.type === "number" ? "any" : undefined}
      placeholder={f.type === "url" ? "https://" : f.help}
      className={field}
      disabled={locked}
    />
  )
  if (!f.suggestions) return input
  return (
    <>
      {input}
      <datalist id={`${id}-list`}>
        {f.suggestions.map((v) => (
          <option key={v} value={v} />
        ))}
      </datalist>
    </>
  )
}

/** The logo is an image capture; the record keeps which one. */
function ImageInput({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  const hq = useHq()
  const [busy, setBusy] = useState(false)
  const preview = useImageUrl(value || null)
  async function upload(file: File) {
    setBusy(true)
    try {
      const itemId = crypto.randomUUID()
      await api.createItem({ id: itemId, type: "image", title: "Startup logo", source: "web" })
      await uploadFile(itemId, file)
      onChange(itemId)
    } catch (e) {
      hq.notify(failText(e), "error")
    }
    setBusy(false)
  }
  return (
    <div className="flex flex-wrap items-center gap-3">
      {/* eslint-disable-next-line @next/next/no-img-element -- a signed, short-lived address */}
      {value && preview.data ? <img src={preview.data} alt="Logo" className="h-12 w-12 rounded-lg border border-line object-cover" /> : null}
      <input id={id} type="file" accept="image/*" disabled={busy} onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void upload(file) }} className="text-sm" />
      {busy ? <span className="text-sm text-ink-3">Uploading…</span> : null}
      {value ? <Button kind="ghost" onClick={() => onChange("")}>Remove logo</Button> : null}
    </div>
  )
}

// ---------------------------------------------------------------------------- what hangs off a record

/** What else points at this record, or what it points at: [heading, type, the field that filters it]. */
const RELATED: Partial<Record<ResourceKey, [string, ResourceKey, "project_id" | "customer_id"][]>> = {
  projects: [
    ["Milestones", "milestones", "project_id"],
    ["Experiments", "experiments", "project_id"],
    ["Decisions", "decisions", "project_id"],
  ],
  customers: [
    ["Opportunities", "opportunities", "customer_id"],
    ["Money", "finance", "customer_id"],
  ],
}

function Related({ resource, record, startupId, dirty }: { resource: ResourceKey; record: HqRecord; startupId: string; dirty: boolean }) {
  const hq = useHq()
  const state = useLoad(
    `related:${resource}:${record.id}`,
    async () => {
      const groups: { title: string; key: ResourceKey; rows: HqRecord[] }[] = []
      for (const [title, key, by] of RELATED[resource] ?? []) groups.push({ title, key, rows: await hqApi.list(key, { [by]: record.id }) })
      // The other direction: things this record names, and things that name it without a filter of their own.
      const named = async (title: string, key: ResourceKey, keep: (x: HqRecord) => boolean) =>
        groups.push({ title, key, rows: (await hqApi.list(key, { startup_id: startupId })).filter(keep) })
      if (record.project_id) await named("Project", "projects", (x) => x.id === record.project_id)
      if (resource !== "customers" && record.customer_id) await named("Customer", "customers", (x) => x.id === record.customer_id)
      if (record.experiment_id) await named("Evidence from", "experiments", (x) => x.id === record.experiment_id)
      if (record.opportunity_id) await named("Opportunity", "opportunities", (x) => x.id === record.opportunity_id)
      if (resource === "experiments") await named("Decisions", "decisions", (x) => x.experiment_id === record.id)
      if (resource === "opportunities") await named("Money", "finance", (x) => x.opportunity_id === record.id)
      return groups.filter((g) => g.rows.length)
    },
    hq.rev,
  )
  // Opening another record closes this one, so unsaved typing is saved or dropped first, on purpose.
  const open = (key: ResourceKey, id: string) => (dirty ? hq.notify("Save or cancel your changes first", "error") : hq.open({ key, id }))
  if (!state.data?.length) return state.error ? <p className="text-sm text-danger">{state.error}</p> : null
  return (
    <Block title="Connected">
      <ul className={`${card} divide-y divide-line`}>
        {state.data.flatMap((g) =>
          g.rows.map((x) => (
            <li key={`${g.title}:${x.id}`}>
              <button type="button" onClick={() => open(g.key, x.id)} className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-panel-2">
                <Chip>{g.title}</Chip>
                <span className="min-w-0 flex-1 truncate text-sm">{nameOf(RESOURCES[g.key], x)}</span>
              </button>
            </li>
          )),
        )}
      </ul>
    </Block>
  )
}

function Extras({ resource, record, dirty, onClose }: { resource: ResourceKey; record: HqRecord; dirty: boolean; onClose: () => void }) {
  const hq = useHq()
  const startupId = resource === "startups" ? record.id : record.startup_id!
  const linkKey: Partial<Record<ResourceKey, keyof LinkTarget>> = { projects: "project_id", customers: "customer_id", experiments: "experiment_id", decisions: "decision_id", finance: "finance_id" }
  const key = linkKey[resource]
  return (
    <div className="space-y-5 border-t border-line pt-4">
      {resource === "projects" ? (
        <Block
          title={Number(record.tasks_total) ? `Tasks: ${record.tasks_done} of ${record.tasks_total} done` : "Tasks"}
          action={
            <Button
              onClick={() => {
                onClose()
                hq.openEditor({ draft: { kind: "task", startup_id: startupId, project_id: record.id } })
              }}
            >
              <Icon.plus /> New task
            </Button>
          }
        >
          <ProjectTasks projectId={record.id} />
          <p className="text-xs text-ink-3">These are also on the startup’s Tasks tab and in your normal Tasks and Calendar.</p>
        </Block>
      ) : null}
      {resource === "customers" ? <Conversations customerId={record.id} /> : null}
      {resource === "metrics" ? <Readings metric={record} /> : null}
      {resource !== "startups" ? <Related resource={resource} record={record} startupId={startupId} dirty={dirty} /> : null}
      {key ? (
        <Block title={resource === "experiments" ? "Evidence" : "Documents"}>
          <Captures startupId={startupId} target={{ [key]: record.id }} embedded />
        </Block>
      ) : null}
      <History startupId={startupId} entity={ENTITY[resource]} entityId={record.id} />
    </div>
  )
}

function ProjectTasks({ projectId }: { projectId: string }) {
  const hq = useHq()
  const tasks = hq.planner.entries.filter((e) => e.kind === "task" && e.project_id === projectId)
  if (!tasks.length) return null
  return (
    <ul className={`${card} max-h-60 divide-y divide-line overflow-y-auto`}>
      {tasks.map((e) => (
        <li key={e.id} className="flex items-center gap-2 px-3 py-1.5">
          <input type="checkbox" aria-label={`Done: ${e.title}`} checked={Boolean(e.completed_at)} onChange={() => void hq.planner.update(e, { completed: !e.completed_at }).then(hq.changed)} />
          <span className={`min-w-0 flex-1 truncate text-sm ${e.completed_at ? "text-ink-3 line-through" : ""}`}>{e.title}</span>
          <Chip tone={toneOf(e.work_status)}>{optionLabel(TASK_STATUSES, e.work_status)}</Chip>
        </li>
      ))}
    </ul>
  )
}

/** Notes you write and the changes the app records, newest first. */
export function History({ startupId, entity, entityId }: { startupId: string; entity: string; entityId?: string }) {
  const hq = useHq()
  const [text, setText] = useState("")
  const [busy, setBusy] = useState(false)
  const state = useLoad(`activity:${startupId}:${entityId ?? ""}`, () => hqApi.activity({ startup_id: startupId, entity_id: entityId }), hq.rev)
  async function add() {
    if (!text.trim()) return
    setBusy(true)
    try {
      await hqApi.comment({ startup_id: startupId, entity, entity_id: entityId ?? startupId, summary: text.trim() })
      setText("")
      state.reload()
    } catch (e) {
      hq.notify(failText(e), "error")
    }
    setBusy(false)
  }
  return (
    <Block title={entityId ? "Notes and history" : "Activity"}>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void add() }}>
        <input aria-label="Add a note" value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} placeholder="Add a note" className={field} />
        <Button type="submit" disabled={busy || !text.trim()}>Add</Button>
      </form>
      <Async state={state}>{(rows) => <ActivityList rows={rows} />}</Async>
    </Block>
  )
}

const ENTITY_NAME: Record<string, string> = { interaction: "conversation", finance: "money record" }

export function ActivityList({ rows, withStartup }: { rows: HqActivity[]; withStartup?: boolean }) {
  const hq = useHq()
  if (!rows.length) return <Empty>Nothing yet.</Empty>
  return (
    <ul className={`${card} divide-y divide-line`}>
      {rows.map((a) => (
        <li key={a.id} className="px-3 py-2 text-sm">
          <span className="break-words">{a.action === "comment" ? a.summary : `${optionLabel(undefined, a.action)} ${ENTITY_NAME[a.entity] ?? a.entity}: ${a.summary}`}</span>
          <span className="block text-xs text-ink-3">
            {[withStartup ? hq.startupName(a.startup_id) : "", dateTimeText(a.created_at)].filter(Boolean).join(" · ")}
          </span>
        </li>
      ))}
    </ul>
  )
}

function Conversations({ customerId }: { customerId: string }) {
  return <Entries resource="interactions" parent={{ customer_id: customerId }} title="Conversations" addLabel="Log conversation" order="happened_at" />
}

function Readings({ metric }: { metric: HqRecord }) {
  return <Entries resource="metric-values" parent={{ metric_id: metric.id }} title="Readings" addLabel="Add reading" order="recorded_on" unit={String(metric.unit ?? "")} />
}

/** Conversations and readings: a short list with its form in place, so no dialog opens on top of a dialog. */
function Entries({ resource, parent, title, addLabel, order, unit }: { resource: "interactions" | "metric-values"; parent: { customer_id?: string; metric_id?: string }; title: string; addLabel: string; order: string; unit?: string }) {
  const hq = useHq()
  const r = RESOURCES[resource]
  const fields = r.fields.filter((f) => !f.fixed)
  const [deleted, setDeleted] = useState(false)
  const state = useLoad(`entries:${resource}:${Object.values(parent)[0]}:${deleted}`, () => hqApi.list(resource, { ...parent, deleted: deleted ? "1" : undefined }))
  const [editing, setEditing] = useState<{ id: string | null; newId: string; values: Values; version?: number } | null>(null)
  const [confirm, setConfirm] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const start = useCallback(
    (row?: HqRecord) => {
      setError(null)
      // The id of a new entry is fixed here, so pressing Save again after a lost reply cannot make two.
      setEditing({ id: row?.id ?? null, newId: crypto.randomUUID(), values: initialValues(r, row ?? null), version: row?.version })
    },
    [r],
  )

  async function save() {
    const missing = fields.find((f) => f.required && !editing!.values[f.key]?.trim())
    if (missing) {
      setError(`${missing.label} is needed`)
      return
    }
    setBusy(true)
    try {
      const body: Record<string, unknown> = {}
      for (const f of fields) body[f.key] = toApi(f, editing!.values[f.key] ?? "")
      if (editing!.id) await hqApi.update(resource, editing!.id, { ...body, base_version: editing!.version })
      else await hqApi.create(resource, { id: editing!.newId, ...body, ...parent })
      setEditing(null)
      state.reload()
      hq.changed()
    } catch (e) {
      setError(failText(e))
    }
    setBusy(false)
  }

  async function remove(id: string) {
    setConfirm(null)
    try {
      await hqApi.remove(resource, id)
      state.reload()
      hq.changed()
    } catch (e) {
      hq.notify(failText(e), "error")
    }
  }

  async function restore(id: string) {
    try {
      await hqApi.update(resource, id, { deleted: false })
      state.reload()
      hq.changed()
    } catch (e) {
      hq.notify(failText(e), "error")
    }
  }

  const sorted = (rows: HqRecord[]) => [...rows].sort((a, b) => String(b[order] ?? "").localeCompare(String(a[order] ?? "")))

  return (
    <Block
      title={title}
      action={
        !editing ? (
          <Button onClick={() => start()}>
            <Icon.plus /> {addLabel}
          </Button>
        ) : null
      }
    >
      {editing ? (
        <form className={`${card} space-y-2 p-3`} onSubmit={(e) => { e.preventDefault(); void save() }}>
          <div className="grid gap-2 sm:grid-cols-2">
            {fields.map((f) => (
              <div key={f.key} className={f.type === "text" ? "sm:col-span-2" : ""}>
                <label htmlFor={`hq-${f.key}`} className="mb-1 block text-xs font-medium text-ink-2">{f.label}</label>
                <Input f={f} value={editing.values[f.key] ?? ""} onChange={(v) => setEditing((cur) => cur && { ...cur, values: { ...cur.values, [f.key]: v } })} locked={false} refs={[]} />
              </div>
            ))}
          </div>
          {error ? <p className="text-sm text-danger" role="alert">{error}</p> : null}
          <div className="flex justify-end gap-2">
            <Button onClick={() => setEditing(null)}>Cancel</Button>
            <Button type="submit" kind="primary" disabled={busy}>Save</Button>
          </div>
        </form>
      ) : null}
      <label className="inline-flex items-center gap-1.5 text-xs text-ink-3">
        <input type="checkbox" checked={deleted} onChange={(e) => setDeleted(e.target.checked)} /> Deleted
      </label>
      <Async state={state}>
        {(rows) =>
          deleted ? (
            rows.length ? (
              <ul className={`${card} divide-y divide-line`}>
                {sorted(rows).map((x) => (
                  <li key={x.id} className="flex items-center gap-2 px-3 py-2">
                    <span className="min-w-0 flex-1 truncate text-sm text-ink-3">{nameOf(r, x)}</span>
                    <Button onClick={() => restore(x.id)}>
                      <Icon.restore /> Restore
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-ink-3">Nothing deleted.</p>
            )
          ) : rows.length ? (
            <>
            {resource === "metric-values" ? <Trend rows={rows} /> : null}
            <ul className={`${card} divide-y divide-line`}>
              {sorted(rows).map((x) => (
                <li key={x.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                  <button type="button" onClick={() => start(x)} className="min-w-0 flex-1 text-left">
                    <span className="block text-sm break-words hover:text-accent">
                      {nameOf(r, x)}
                      {unit ? ` ${unit}` : ""}
                    </span>
                    <span className="block text-xs text-ink-3">{[resource === "interactions" ? valueText(r.fields.find((f) => f.key === "type"), x) : "", summaryText(r, x)].filter(Boolean).join(" · ")}</span>
                  </button>
                  {confirm === x.id ? (
                    <>
                      <Button kind="danger" onClick={() => remove(x.id)}>Delete</Button>
                      <Button kind="ghost" onClick={() => setConfirm(null)}>Keep</Button>
                    </>
                  ) : (
                    <button type="button" aria-label="Delete" onClick={() => setConfirm(x.id)} className="rounded-lg p-1.5 text-ink-3 hover:bg-panel-2 hover:text-danger">
                      <Icon.trash />
                    </button>
                  )}
                </li>
              ))}
            </ul>
            </>
          ) : (
            <p className="text-sm text-ink-3">None yet.</p>
          )
        }
      </Async>
    </Block>
  )
}

/** The readings as one line, oldest on the left. */
function Trend({ rows }: { rows: HqRecord[] }) {
  const points = [...rows].sort((a, b) => String(a.recorded_on).localeCompare(String(b.recorded_on)) || String(a.created_at).localeCompare(String(b.created_at))).map((x) => Number(x.value))
  if (points.length < 2) return null
  const low = Math.min(...points)
  const span = Math.max(...points) - low || 1
  const line = points.map((v, i) => `${(i / (points.length - 1)) * 300},${44 - ((v - low) / span) * 40}`).join(" ")
  return (
    <svg viewBox="0 0 300 48" preserveAspectRatio="none" className="h-12 w-full text-accent" role="img" aria-label={`Trend from ${numberText(points[0])} to ${numberText(points[points.length - 1])}`}>
      <polyline points={line} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}
