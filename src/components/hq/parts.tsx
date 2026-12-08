"use client"
/** Small pieces every Startup HQ screen shares: the context, states, chips and how a value is written. */
import { createContext, useContext, type ReactNode } from "react"
import type { Planner } from "@/lib/client/planner"
import type { Loaded } from "@/lib/client/hq"
import { formatMoney, optionLabel, type Field, type HqRecord, type Resource, type ResourceKey } from "@/lib/hq/schema"
import type { EditorTarget } from "../planner/EntryEditor"
import { Button } from "../app/ui"

export type HqNav = { startup: string | null; section: string }

export type RecordTarget = {
  key: ResourceKey
  /** Missing for a new record. */
  id?: string
  /** Values a new record starts with. */
  preset?: Record<string, unknown>
}

export type HqContextValue = {
  planner: Planner
  notify: (text: string, tone?: "ok" | "error") => void
  openEditor: (target: EditorTarget) => void
  openCalendar: () => void
  /** Startups that are not deleted. */
  startups: HqRecord[]
  startupName: (id: string | null | undefined) => string
  go: (nav: HqNav) => void
  open: (target: RecordTarget) => void
  /** Goes up after every change so lists and counts load again. */
  rev: number
  changed: () => void
}

export const HqContext = createContext<HqContextValue | null>(null)
export function useHq() {
  const value = useContext(HqContext)
  if (!value) throw new Error("Startup HQ context is missing")
  return value
}

export const field = "w-full rounded-xl border border-line bg-bg px-3 py-1.5 text-sm outline-none focus:border-accent"
export const small = "rounded-xl border border-line bg-bg px-2.5 py-1.5 text-sm outline-none focus:border-accent"
export const card = "rounded-xl border border-line bg-panel"

export function Chip({ children, tone }: { children: ReactNode; tone?: "ok" | "warn" | "danger" | "accent" }) {
  const color = tone === "ok" ? "text-ok" : tone === "warn" ? "text-warn" : tone === "danger" ? "text-danger" : tone === "accent" ? "text-accent" : "text-ink-2"
  return <span className={`inline-flex shrink-0 items-center rounded-full border border-line bg-panel-2 px-2 py-0.5 text-xs ${color}`}>{children}</span>
}

const OK = ["completed", "done", "won", "passed", "accepted", "active", "revenue"]
const BAD = ["blocked", "lost", "failed", "rejected", "urgent"]
const WARN = ["paused", "inconclusive", "under_review", "review", "high", "negotiation"]
export const toneOf = (value: unknown) => (OK.includes(String(value)) ? "ok" : BAD.includes(String(value)) ? "danger" : WARN.includes(String(value)) ? "warn" : undefined)

export function Empty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-ink-3">
      <p>{children}</p>
      {action ? <div className="mt-3 flex justify-center">{action}</div> : null}
    </div>
  )
}

/** Loading and error states for a loader; renders the children once there is data. */
export function Async<T>({ state, children }: { state: Loaded<T>; children: (data: T) => ReactNode }) {
  return (
    <>
      {state.error ? (
        <div className="mb-3 flex items-center justify-between gap-3 rounded-xl border border-line bg-panel-2 px-3 py-2 text-sm" role="alert">
          <span className="text-danger">{state.error}</span>
          <Button onClick={state.reload}>Retry</Button>
        </div>
      ) : null}
      {state.data !== null ? children(state.data) : state.error ? null : <p className="p-4 text-sm text-ink-3">Loading…</p>}
    </>
  )
}

export function Block({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <div className="flex min-h-8 items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-ink-2">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  )
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="inline-flex max-w-full overflow-x-auto rounded-xl border border-line p-0.5 text-sm" role="tablist" aria-label={label}>
      {options.map(([v, name]) => (
        <button key={v} type="button" role="tab" aria-selected={value === v} onClick={() => onChange(v)} className={`whitespace-nowrap rounded-lg px-3 py-1 ${value === v ? "bg-accent text-accent-ink" : "text-ink-2"}`}>
          {name}
        </button>
      ))}
    </div>
  )
}

/**
 * A date as this device writes it. A calendar date (YYYY-MM-DD) is not shifted through a time zone;
 * a timestamp is an instant, so it is shown as the day it was here.
 */
export function dateText(value: unknown) {
  if (typeof value !== "string" || !value) return ""
  const d = new Date(value.length === 10 ? `${value}T00:00:00` : value)
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" })
}

export const dateTimeText = (value: unknown) =>
  typeof value === "string" && value ? new Date(value).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : ""

export const numberText = (n: number) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(n)

/** One value of a record as text, for lists and cards. */
export function valueText(f: Field | undefined, record: HqRecord): string {
  if (!f) return ""
  const v = record[f.key]
  if (v === null || v === undefined || v === "") return ""
  if (f.type === "select") return optionLabel(f.options, v)
  if (f.type === "date") return dateText(v)
  if (f.type === "datetime") return dateTimeText(v)
  if (f.type === "number") {
    if (f.key === "value" || f.key === "amount") return typeof record.currency === "string" ? formatMoney(Number(v), record.currency) : numberText(Number(v))
    return numberText(Number(v))
  }
  return String(v)
}

/** The line under a record's name: its summary fields, each labelled when the value alone is unclear. */
export function summaryText(r: Resource, record: HqRecord) {
  return r.summary
    .map((key) => {
      const f = r.fields.find((x) => x.key === key)
      const text = valueText(f, record)
      if (!text) return ""
      return f && ["date", "number", "integer"].includes(f.type) && !["amount", "happened_on", "recorded_on", "value"].includes(key) ? `${f.label}: ${text}` : text
    })
    .filter(Boolean)
    .join(" · ")
}

export const nameOf = (r: Resource, record: HqRecord) => valueText(r.fields.find((f) => f.key === r.title), record) || r.label
