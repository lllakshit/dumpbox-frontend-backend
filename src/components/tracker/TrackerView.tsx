"use client"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ApiFailure } from "@/lib/client/api"
import { browserSupabase, liveSupabase } from "@/lib/client/supabase"
import { ago, followLabel, localToday, statusTone, trackerApi, type TrackerRow, type TrackerSummary } from "@/lib/client/tracker"
import { formatSheetDate, parseSheetDate, TABS, type TabKey, type TrackerTab } from "@/lib/tracker/schema"
import { Button } from "../app/ui"
import { Icon } from "../app/icons"

type Notify = (text: string, tone?: "ok" | "error") => void
type Scope = TabKey | "due"
type Editing = { mode: "edit"; row: TrackerRow } | { mode: "new"; tab: TabKey } | null

const SCOPE_KEY = "dumpbox.tracker.scope"
const field = "w-full rounded-xl border border-line bg-bg px-3 py-1.5 text-sm"

const toneClass = { good: "bg-accent-soft text-accent", bad: "bg-panel-2 text-ink-3", plain: "border border-line text-ink-2" }
const followClass = { late: "text-danger font-medium", today: "text-warn font-medium", soon: "text-ink-2", later: "text-ink-3" }

function readScope(): Scope {
  try {
    const s = localStorage.getItem(SCOPE_KEY)
    if (s === "due" || TABS.some((t) => t.key === s)) return s as Scope
  } catch {
    // ignore
  }
  return "ai"
}

/** Applications: the job-search sheet's 5 tabs, kept in step with the Google Sheet both ways. */
export function TrackerView({ notify, onSetup }: { notify: Notify; onSetup: () => void }) {
  const [scope, setScopeState] = useState<Scope>(readScope)
  const [typed, setTyped] = useState("")
  const [query, setQuery] = useState("")
  const [status, setStatus] = useState("")
  const [rows, setRows] = useState<TrackerRow[] | null>(null)
  const [summary, setSummary] = useState<TrackerSummary | null>(null)
  const [editing, setEditing] = useState<Editing>(null)
  const [error, setError] = useState<string | null>(null)
  const seq = useRef(0)
  const today = summary?.today ?? localToday()
  const tab = scope === "due" ? null : TABS.find((t) => t.key === scope)!

  const setScope = (s: Scope) => {
    setScopeState(s)
    setRows(null)
    setStatus("")
    setEditing(null)
    try {
      localStorage.setItem(SCOPE_KEY, s)
    } catch {
      // ignore
    }
  }

  const load = useCallback(async () => {
    const mine = ++seq.current
    try {
      const r = scope === "due" ? await trackerApi.due(query) : await trackerApi.rows(scope, query, status)
      if (mine !== seq.current) return
      setRows(r.rows)
      setError(null)
    } catch (e) {
      if (mine === seq.current) setError(e instanceof ApiFailure && e.offline ? "You are offline." : "Could not load applications.")
    }
  }, [scope, query, status])
  const loadSummary = useCallback(async () => {
    try {
      setSummary(await trackerApi.summary())
    } catch {
      // the counts are a nice-to-have
    }
  }, [])

  // Calls go through a ref so an effect only says *when* to load (scope, search, status), not how.
  const loaders = useRef({ load, loadSummary })
  useEffect(() => {
    loaders.current = { load, loadSummary }
  }, [load, loadSummary])
  useEffect(() => {
    loaders.current.load()
  }, [scope, query, status])
  useEffect(() => {
    loaders.current.loadSummary()
  }, [])
  useEffect(() => {
    const t = setTimeout(() => setQuery(typed), 300)
    return () => clearTimeout(t)
  }, [typed])

  // Live: a change from the sheet (or the phone) refreshes the list; a slow check covers networks without live events.
  const refreshRef = useRef(() => {})
  useEffect(() => {
    refreshRef.current = () => {
      load()
      loadSummary()
    }
  }, [load, loadSummary])
  useEffect(() => {
    let live = false
    let timer: ReturnType<typeof setTimeout> | null = null
    const refresh = () => {
      if (document.visibilityState === "visible") refreshRef.current()
    }
    const nudge = () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(refresh, 500)
    }
    const live$ = liveSupabase()
    let channel: ReturnType<typeof live$.channel> | null = null
    let closed = false
    browserSupabase()
      .auth.getSession()
      .then(({ data }) => {
        if (!data.session || closed) return
        live$.realtime.setAuth(data.session.access_token)
        channel = live$
          .channel(`tracker:${data.session.user.id}`)
          .on("postgres_changes", { event: "*", schema: "public", table: "tracker_rows", filter: `user_id=eq.${data.session.user.id}` }, nudge)
          .subscribe((s) => {
            live = s === "SUBSCRIBED"
          })
      })
    let ticks = 0
    const interval = setInterval(() => {
      ticks++
      if (!live || ticks % 6 === 0) refresh()
    }, 20_000)
    document.addEventListener("visibilitychange", refresh)
    return () => {
      closed = true
      clearInterval(interval)
      if (timer) clearTimeout(timer)
      document.removeEventListener("visibilitychange", refresh)
      if (channel) live$.removeChannel(channel)
    }
  }, [])

  const countOf = (k: TabKey) => summary?.tabs.find((t) => t.tab === k)
  const dueTotal = summary?.tabs.reduce((n, t) => n + t.due, 0) ?? 0
  const pendingTotal = summary?.tabs.reduce((n, t) => n + t.pending_sheet, 0) ?? 0

  const saved = (row: TrackerRow) => {
    setRows((list) => (list ? (list.some((r) => r.id === row.id) ? list.map((r) => (r.id === row.id ? row : r)) : [row, ...list]) : list))
    setEditing({ mode: "edit", row })
    loadSummary()
  }

  const list = (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
        <label htmlFor="tracker-search" className="sr-only">
          Search applications
        </label>
        <input id="tracker-search" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Search company, role, notes…" className="min-w-0 flex-1 rounded-xl border border-line bg-bg px-3 py-1.5 text-sm" />
        {tab ? (
          <>
            <label htmlFor="tracker-status" className="sr-only">
              Status
            </label>
            <select id="tracker-status" value={status} onChange={(e) => setStatus(e.target.value)} className="rounded-xl border border-line bg-bg px-2 py-1.5 text-sm">
              <option value="">All statuses</option>
              {tab.dropdowns[tab.status].map((s) => (
                <option key={s} value={s}>
                  {s} {countOf(tab.key)?.by_status[s] ? `(${countOf(tab.key)!.by_status[s]})` : ""}
                </option>
              ))}
            </select>
            <Button kind="primary" onClick={() => setEditing({ mode: "new", tab: tab.key })}>
              New
            </Button>
          </>
        ) : null}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
        {error && !rows ? (
          <p className="p-6 text-center text-sm text-ink-3">
            {error}{" "}
            <button className="text-accent underline" onClick={() => load()}>
              Try again
            </button>
          </p>
        ) : !rows ? (
          <p className="p-6 text-center text-sm text-ink-3">Loading…</p>
        ) : !rows.length ? (
          <div className="p-8 text-center text-sm text-ink-3">
            {summary && !summary.sheet.connected && !summary.tabs.some((t) => t.total) ? (
              <>
                <p className="font-medium text-ink">Connect your Google Sheet</p>
                <p className="mt-1">Your job-search sheet comes in here and stays in step both ways.</p>
                <Button kind="primary" className="mt-3" onClick={onSetup}>
                  Set up the sheet
                </Button>
              </>
            ) : scope === "due" ? (
              "No follow-ups due. Nice."
            ) : query || status ? (
              "Nothing matches."
            ) : (
              "Nothing here yet."
            )}
          </div>
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((r) => {
              const t = TABS.find((x) => x.key === r.tab)!
              const f = r.follow_up_on ? followLabel(r.follow_up_on, today) : null
              const active = editing?.mode === "edit" && editing.row.id === r.id
              const extra = [r.data["Fit %"] ? `Fit ${r.data["Fit %"].replace(/%$/, "")}%` : "", r.data.Priority ? `Priority ${r.data.Priority}` : "", r.data["Opportunity Type"] ?? "", r.data.Location ?? ""].filter(Boolean)
              return (
                <li key={r.id}>
                  <button onClick={() => setEditing({ mode: "edit", row: r })} className={`flex w-full items-start gap-3 px-3 py-2.5 text-left hover:bg-panel-2 ${active ? "bg-accent-soft/60" : ""}`}>
                    <span className="mt-0.5 w-16 shrink-0 font-mono text-xs text-ink-3">{r.record_id}</span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline gap-2">
                        <span className="truncate font-medium">{r.company || "(no company)"}</span>
                        {scope === "due" ? <span className="shrink-0 text-xs text-ink-3">{t.short}</span> : null}
                      </span>
                      <span className="block truncate text-sm text-ink-2">{r.role || "—"}</span>
                      {extra.length ? <span className="block truncate text-xs text-ink-3">{extra.join(" · ")}</span> : null}
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      {r.status ? <span className={`rounded-full px-2 py-0.5 text-xs ${toneClass[statusTone(r.status)]}`}>{r.status}</span> : null}
                      {f ? <span className={`text-xs ${followClass[f.tone]}`}>Follow up · {f.text}</span> : null}
                      {r.pending_sheet ? (
                        <span className="text-[11px] text-ink-3" title="Saved here; the sheet script writes it on its next run">
                          ↻ to sheet
                        </span>
                      ) : null}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-1 overflow-x-auto border-b border-line px-2 py-1.5 scroll-thin" role="tablist" aria-label="Sheet tabs">
        <button
          role="tab"
          aria-selected={scope === "due"}
          onClick={() => setScope("due")}
          className={`shrink-0 rounded-lg px-2.5 py-1 text-sm ${scope === "due" ? "bg-accent-soft font-medium text-accent" : "text-ink-2 hover:bg-panel-2"}`}
        >
          Follow-ups {dueTotal ? <span className="ml-1 rounded-full bg-warn px-1.5 text-[11px] text-white">{dueTotal}</span> : null}
        </button>
        {TABS.map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={scope === t.key}
            title={t.name}
            onClick={() => setScope(t.key)}
            className={`shrink-0 rounded-lg px-2.5 py-1 text-sm ${scope === t.key ? "bg-accent-soft font-medium text-accent" : "text-ink-2 hover:bg-panel-2"}`}
          >
            {t.short} <span className="text-xs text-ink-3">{countOf(t.key)?.total ?? ""}</span>
          </button>
        ))}
        <span className="ml-auto shrink-0 pl-2 text-xs text-ink-3">
          {summary?.sheet.connected ? (
            <span title={`Sheet sent changes ${ago(summary.sheet.last_push_at)} · fetched DumpBox changes ${ago(summary.sheet.last_pull_at)}`}>
              Sheet · {ago(summary.sheet.last_push_at ?? summary.sheet.last_pull_at)}
              {pendingTotal ? ` · ${pendingTotal} waiting` : ""}
            </span>
          ) : (
            <button className="text-accent underline" onClick={onSetup}>
              Connect sheet
            </button>
          )}
        </span>
      </div>
      <div className="flex min-h-0 flex-1">
        <div className={`${editing ? "hidden xl:flex" : "flex"} min-h-0 flex-1 flex-col xl:max-w-[44rem] xl:border-r xl:border-line`}>{list}</div>
        {editing ? (
          <RowEditor
            key={editing.mode === "edit" ? `${editing.row.id}:${editing.row.version}` : `new:${editing.tab}`}
            editing={editing}
            today={today}
            notify={notify}
            onClose={() => setEditing(null)}
            onSaved={saved}
            onReload={async (id) => {
              try {
                const r = await trackerApi.row(id)
                saved(r.row)
              } catch {
                setEditing(null)
                load()
              }
            }}
          />
        ) : (
          <div className="hidden flex-1 items-center justify-center text-sm text-ink-3 xl:flex">Pick a row to see or change it.</div>
        )}
      </div>
    </div>
  )
}

/** Date field value: sheet text (07-Dec-2026) ↔ the date picker's YYYY-MM-DD. */
const toPicker = (v: string) => parseSheetDate(v) ?? ""

function RowEditor({
  editing,
  today,
  notify,
  onClose,
  onSaved,
  onReload,
}: {
  editing: NonNullable<Editing>
  today: string
  notify: Notify
  onClose: () => void
  onSaved: (row: TrackerRow) => void
  onReload: (id: string) => void
}) {
  const tab: TrackerTab = TABS.find((t) => t.key === (editing.mode === "edit" ? editing.row.tab : editing.tab))!
  const start = useMemo(() => (editing.mode === "edit" ? { ...editing.row.data } : {}), [editing])
  const [form, setForm] = useState<Record<string, string>>(start)
  const [busy, setBusy] = useState(false)
  const changed = tab.headers.filter((h) => (form[h] ?? "") !== (start[h] ?? ""))

  const set = (h: string, v: string) =>
    setForm((f) => {
      const next = { ...f, [h]: v }
      // Choosing "Applied" is the confirmation: fill today's Date Applied if it is empty (still editable before saving).
      if (h === tab.status && v === "Applied" && tab.headers.includes("Date Applied") && !next["Date Applied"]) next["Date Applied"] = formatSheetDate(today)
      return next
    })

  const save = async () => {
    if (!(form[tab.title] ?? "").trim()) {
      notify(`${tab.title} is required`, "error")
      return
    }
    setBusy(true)
    try {
      if (editing.mode === "new") {
        const data = Object.fromEntries(Object.entries(form).filter(([, v]) => v.trim()))
        const r = await trackerApi.create(tab.key, data)
        notify(r.duplicate_of ? `Already there as ${r.duplicate_of}: filled its empty fields, nothing else changed` : `Added as ${r.row.record_id}`, "ok")
        onSaved(r.row)
      } else {
        const patch = Object.fromEntries(changed.map((h) => [h, form[h] ?? ""]))
        const r = await trackerApi.update(editing.row.id, patch, editing.row.version)
        notify("Saved · goes to the sheet on its next run", "ok")
        onSaved(r.row)
      }
    } catch (e) {
      if (e instanceof ApiFailure && e.status === 409 && editing.mode === "edit") {
        notify("It changed in the sheet meanwhile. Showing the latest; make your change again.", "error")
        onReload(editing.row.id)
      } else notify(e instanceof ApiFailure ? e.message : "Could not save", "error")
    } finally {
      setBusy(false)
    }
  }

  const row = editing.mode === "edit" ? editing.row : null
  const ordered = [tab.title, tab.subtitle, tab.status, tab.followUp, ...tab.headers.filter((h) => ![tab.title, tab.subtitle, tab.status, tab.followUp].includes(h))]

  return (
    <section className="flex min-h-0 flex-1 flex-col" aria-label={row ? `${row.record_id} ${row.company}` : `New in ${tab.name}`}>
      <header className="flex items-center gap-2 border-b border-line px-3 py-2">
        <button onClick={onClose} className="rounded-lg p-1.5 text-ink-2 hover:bg-panel-2 xl:hidden" aria-label="Back to the list">
          <Icon.back />
        </button>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{row ? `${row.record_id} · ${row.company || "(no company)"}` : `New · ${tab.name}`}</p>
          <p className="text-xs text-ink-3">
            {row ? (row.pending_sheet ? "Saved here · waiting for the sheet script" : row.sheet_row ? `In the sheet, row ${row.sheet_row}` : "In the sheet") : "Gets the next ID and goes to the sheet"}
          </p>
        </div>
        {row && tab.url && row.data[tab.url] ? (
          <a href={/^https?:/i.test(row.data[tab.url]) ? row.data[tab.url] : `https://${row.data[tab.url]}`} target="_blank" rel="noopener noreferrer" className="rounded-lg px-2 py-1 text-sm text-accent hover:bg-panel-2">
            Open link
          </a>
        ) : null}
        <Button kind="primary" onClick={save} disabled={busy || (row !== null && !changed.length)}>
          {busy ? "Saving…" : row ? "Save" : "Add"}
        </Button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3 scroll-thin">
        <div className="grid gap-3 sm:grid-cols-2">
          {ordered.map((h) => {
            const id = `tr-${h.replace(/[^a-z0-9]+/gi, "-")}`
            const value = form[h] ?? ""
            const options = tab.dropdowns[h]
            const isDate = tab.dates.includes(h)
            const isLong = tab.long.includes(h)
            const wide = isLong || h === tab.title || h === tab.subtitle
            return (
              <div key={h} className={wide ? "sm:col-span-2" : ""}>
                <label htmlFor={id} className="block text-xs font-medium text-ink-2">
                  {h}
                  {(form[h] ?? "") !== (start[h] ?? "") ? <span className="ml-1 text-accent">•</span> : null}
                </label>
                {options ? (
                  <select id={id} value={options.includes(value) ? value : value ? "__other" : ""} onChange={(e) => set(h, e.target.value === "__other" ? value : e.target.value)} className={`${field} mt-1`}>
                    <option value="">—</option>
                    {options.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                    {value && !options.includes(value) ? <option value="__other">{value} (from the sheet)</option> : null}
                  </select>
                ) : isDate ? (
                  <div className="mt-1 flex items-center gap-2">
                    <input id={id} type="date" value={toPicker(value)} onChange={(e) => set(h, e.target.value ? formatSheetDate(e.target.value) : "")} className={field} />
                    {value && !toPicker(value) ? <span className="shrink-0 text-xs text-warn">sheet: {value}</span> : null}
                  </div>
                ) : isLong ? (
                  <textarea id={id} rows={h === "Notes" || h === "Proposal / Message" ? 4 : 2} value={value} onChange={(e) => set(h, e.target.value)} className={`${field} mt-1`} />
                ) : (
                  <input id={id} value={value} onChange={(e) => set(h, e.target.value)} className={`${field} mt-1`} inputMode={/%|Hours|Rate|Income|#/.test(h) ? "decimal" : undefined} />
                )}
              </div>
            )
          })}
        </div>
        {row ? <p className="mt-4 text-xs text-ink-3">Updated {new Date(row.updated_at).toLocaleString()}</p> : null}
      </div>
    </section>
  )
}
