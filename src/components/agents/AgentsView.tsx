"use client"
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react"
import { describeCron, scheduleProblem } from "@/lib/agents/cron"
import { ApiFailure } from "@/lib/client/api"
import { agentsApi, safeHref, SCHEDULES, type Brief, type Digest, type Job, type JobInput, type Proposal, type Run } from "@/lib/client/agents"
import type { Planner } from "@/lib/client/planner"
import { occurrences } from "@/lib/planner/recurrence"
import { todayIn } from "@/lib/planner/time"
import { Button, dayLabel, Modal, timeLabel } from "../app/ui"
import { Icon } from "../app/icons"

type Notify = (text: string, tone?: "ok" | "error") => void
type Tab = "today" | "updates" | "agents"
const TAB_KEY = "dumpbox.agents.tab"
const field = "w-full rounded-xl border border-line bg-bg px-3 py-1.5 text-sm"
const card = "rounded-2xl border border-line bg-panel p-3 md:p-4"

const message = (e: unknown) => (e instanceof ApiFailure ? e.message : "Something went wrong")

function when(iso: string | null) {
  return iso ? `${dayLabel(iso)} ${timeLabel(iso)}` : "—"
}

/** Agent replies are markdown-ish text: bullets, **bold** and links. Rendered as text, never as HTML. */
function Summary({ text }: { text: string }) {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean)
  const inline = (s: string, key: number) => {
    const parts = s.split(/(\*\*[^*]+\*\*|https?:\/\/[^\s<>"')\]]+)/g)
    return (
      <span key={key}>
        {parts.map((p, i) => {
          if (/^\*\*[^*]+\*\*$/.test(p)) return <strong key={i}>{p.slice(2, -2)}</strong>
          const href = /^https?:\/\//.test(p) ? safeHref(p) : null
          if (href)
            return (
              <a key={i} href={href} target="_blank" rel="noopener noreferrer nofollow" className="break-all text-accent underline">
                {new URL(href).hostname}
              </a>
            )
          return <span key={i}>{p}</span>
        })}
      </span>
    )
  }
  return (
    <div className="space-y-1 text-sm text-ink-2">
      {lines.map((l, i) =>
        /^[-*•]\s+/.test(l) ? (
          <p key={i} className="flex gap-2">
            <span className="text-ink-3">•</span>
            {inline(l.replace(/^[-*•]\s+/, ""), i)}
          </p>
        ) : /^#{1,4}\s+/.test(l) ? (
          <p key={i} className="font-medium text-ink">
            {inline(l.replace(/^#{1,4}\s+/, ""), i)}
          </p>
        ) : (
          <p key={i}>{inline(l, i)}</p>
        ),
      )}
    </div>
  )
}

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-ink-2">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  )
}

/** One suggested task/event: nothing is added until Approve. The person can fix the title, type, date and time. */
function ProposalRow({ p, tz, onDone, notify }: { p: Proposal; tz: string; onDone: () => void; notify: Notify }) {
  const [kind, setKind] = useState(p.kind)
  const [title, setTitle] = useState(p.title)
  const [date, setDate] = useState(p.payload.date ?? "")
  const [time, setTime] = useState(p.payload.time ?? "")
  const [busy, setBusy] = useState(false)
  if (p.status !== "pending")
    return <p className="text-xs text-ink-3">{p.status === "approved" ? "✓ Added" : "Dismissed"}: {p.title}</p>
  const act = async (approve: boolean) => {
    if (busy) return
    if (approve && kind === "event" && !date) return notify("Pick a date for this event", "error")
    setBusy(true)
    try {
      if (approve) {
        await agentsApi.approve(p.id, { kind, title: title.trim() || p.title, date: date || null, time: time || null, time_zone: tz })
        notify(kind === "event" ? "Added to your calendar" : "Added to your tasks")
      } else {
        await agentsApi.dismiss(p.id)
      }
      onDone()
    } catch (e) {
      notify(message(e), "error")
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-2 rounded-xl border border-line bg-bg p-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Type" value={kind} onChange={(e) => setKind(e.target.value as "task" | "event")} className="rounded-lg border border-line bg-panel px-2 py-1 text-xs">
          <option value="task">Task</option>
          <option value="event">Event</option>
        </select>
        <input aria-label="Title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} className={`${field} min-w-40 flex-1`} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input aria-label="Date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className="rounded-lg border border-line bg-panel px-2 py-1 text-xs" />
        <input aria-label="Time" type="time" value={time} onChange={(e) => setTime(e.target.value)} className="rounded-lg border border-line bg-panel px-2 py-1 text-xs" />
        <span className="flex-1" />
        <Button kind="ghost" disabled={busy} onClick={() => act(false)}>
          Dismiss
        </Button>
        <Button kind="primary" disabled={busy} onClick={() => act(true)}>
          <Icon.check /> Approve
        </Button>
      </div>
      {p.payload.notes ? <p className="text-xs text-ink-3">{p.payload.notes}</p> : null}
    </div>
  )
}

function BriefCard({ b, jobName, tz, notify, changed }: { b: Brief; jobName: string; tz: string; notify: Notify; changed: () => void }) {
  const toggleRead = async () => {
    try {
      await agentsApi.markBrief(b.id, !b.is_read)
      changed()
    } catch (e) {
      notify(message(e), "error")
    }
  }
  const remove = async () => {
    if (!window.confirm(`Delete the update “${b.title}”? Its pending suggestions go too. Tasks already added stay.`)) return
    try {
      await agentsApi.removeBrief(b.id)
      changed()
    } catch (e) {
      notify(message(e), "error")
    }
  }
  return (
    <article className={`${card} space-y-3 ${b.is_read ? "" : "border-accent/50"}`}>
      <header className="flex items-start gap-2">
        {!b.is_read ? <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-accent" aria-label="Unread" /> : null}
        <div className="min-w-0 flex-1">
          <h3 className="font-medium">{b.title}</h3>
          <p className="text-xs text-ink-3">
            {jobName} · {when(b.created_at)}
          </p>
        </div>
        <Button kind="ghost" onClick={toggleRead}>
          {b.is_read ? "Mark unread" : "Mark read"}
        </Button>
        <Button kind="ghost" onClick={remove}>
          <Icon.trash />
          <span className="sr-only">Delete update</span>
        </Button>
      </header>
      <Summary text={b.summary_md} />
      {b.sources.length ? (
        <div className="flex flex-wrap gap-1.5">
          {b.sources.map((s) => {
            const href = safeHref(s.url)
            return href ? (
              <a key={s.url} href={href} target="_blank" rel="noopener noreferrer nofollow" className="max-w-64 truncate rounded-full border border-line px-2 py-0.5 text-xs text-ink-2 hover:text-accent" title={s.title ?? s.url}>
                {s.title || new URL(href).hostname}
              </a>
            ) : null
          })}
        </div>
      ) : null}
      {b.proposals.length ? (
        <div className="space-y-2">
          <p className="text-xs font-medium uppercase tracking-wide text-ink-3">Suggestions</p>
          {b.proposals.map((p) => (
            <ProposalRow key={p.id} p={p} tz={tz} notify={notify} onDone={changed} />
          ))}
        </div>
      ) : null}
    </article>
  )
}

const EMPTY_JOB: JobInput = { name: "", query_prompt: "", schedule_cron: "0 7 * * *", timezone: "Asia/Kolkata" }

function JobEditor({ job, tz, onClose, onSaved, notify }: { job: Job | null; tz: string; onClose: () => void; onSaved: () => void; notify: Notify }) {
  const [v, setV] = useState<JobInput>(job ? { name: job.name, query_prompt: job.query_prompt, schedule_cron: job.schedule_cron, timezone: job.timezone } : { ...EMPTY_JOB, timezone: tz })
  const timeMatch = /^(\d{1,2}) (\d{1,2}) /.exec(v.schedule_cron)
  const [time, setTime] = useState(timeMatch ? `${timeMatch[2].padStart(2, "0")}:${timeMatch[1].padStart(2, "0")}` : "07:00")
  const preset = SCHEDULES.findIndex((s) => s.cron(time) === v.schedule_cron)
  const [custom, setCustom] = useState(preset < 0)
  const [busy, setBusy] = useState(false)
  const problem = scheduleProblem(v.schedule_cron, v.timezone)

  const save = async () => {
    if (!v.name.trim() || v.query_prompt.trim().length < 3) return notify("Give the agent a name and an instruction", "error")
    if (problem) return notify(problem, "error")
    setBusy(true)
    try {
      if (job) await agentsApi.update(job.id, { ...v, version: job.version })
      else await agentsApi.create(v)
      notify(job ? "Agent saved" : "Agent created. It runs at its next scheduled time.")
      onSaved()
    } catch (e) {
      notify(message(e), "error")
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title={job ? "Edit agent" : "New agent"} onClose={onClose} wide>
      <div className="space-y-3">
        <label className="block space-y-1 text-sm">
          <span className="text-ink-2">Name</span>
          <input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} maxLength={120} placeholder="Startup grants" className={field} />
        </label>
        <label className="block space-y-1 text-sm">
          <span className="text-ink-2">What should it watch?</span>
          <textarea
            value={v.query_prompt}
            onChange={(e) => setV({ ...v, query_prompt: e.target.value })}
            maxLength={2000}
            rows={4}
            placeholder="New government grants for early-stage startups in India, with deadlines"
            className={field}
          />
        </label>
        <p className="rounded-xl bg-panel-2 p-2.5 text-xs text-ink-2">
          🔒 Only this instruction and public web pages are sent to the AI. Your notes, tasks, calendar, email and other data never are.
          E-mail addresses and phone or ID numbers typed here are removed before sending.
        </p>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block space-y-1 text-sm">
            <span className="text-ink-2">How often</span>
            <select
              value={custom ? "custom" : String(Math.max(preset, 0))}
              onChange={(e) => {
                if (e.target.value === "custom") return setCustom(true)
                setCustom(false)
                setV({ ...v, schedule_cron: SCHEDULES[Number(e.target.value)].cron(time) })
              }}
              className={field}
            >
              {SCHEDULES.map((s, i) => (
                <option key={s.label} value={i}>
                  {s.label}
                </option>
              ))}
              <option value="custom">Custom (cron)</option>
            </select>
          </label>
          {custom ? (
            <label className="block space-y-1 text-sm">
              <span className="text-ink-2">Cron (min hour day month weekday)</span>
              <input value={v.schedule_cron} onChange={(e) => setV({ ...v, schedule_cron: e.target.value })} maxLength={100} className={`${field} font-mono`} />
            </label>
          ) : (
            <label className="block space-y-1 text-sm">
              <span className="text-ink-2">At</span>
              <input
                type="time"
                value={time}
                disabled={!/ \* \* (\*|1-5|1)$/.test(v.schedule_cron) || v.schedule_cron.includes("*/")}
                onChange={(e) => {
                  setTime(e.target.value)
                  setV({ ...v, schedule_cron: SCHEDULES[Math.max(preset, 0)].cron(e.target.value) })
                }}
                className={field}
              />
            </label>
          )}
          <label className="block space-y-1 text-sm">
            <span className="text-ink-2">Time zone</span>
            <input value={v.timezone} onChange={(e) => setV({ ...v, timezone: e.target.value })} maxLength={64} className={field} />
          </label>
        </div>
        <p className={`text-xs ${problem ? "text-danger" : "text-ink-3"}`}>{problem ?? `${describeCron(v.schedule_cron)} (${v.timezone}). Runs start within about 30 minutes of that time.`}</p>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button kind="primary" disabled={busy} onClick={save}>
            {job ? "Save" : "Create agent"}
          </Button>
        </div>
      </div>
    </Modal>
  )
}

function JobRow({ job, notify, changed, edit }: { job: Job; notify: Notify; changed: () => void; edit: () => void }) {
  const [runs, setRuns] = useState<Run[] | null>(null)
  const [open, setOpen] = useState(false)
  const act = async (fn: () => Promise<unknown>, done?: string) => {
    try {
      await fn()
      if (done) notify(done)
      changed()
    } catch (e) {
      notify(message(e), "error")
    }
  }
  const showRuns = async () => {
    setOpen(!open)
    if (!open)
      try {
        setRuns((await agentsApi.runs(job.id)).runs)
      } catch (e) {
        notify(message(e), "error")
      }
  }
  const tone: Record<Run["status"], string> = { updated: "text-accent", quiet: "text-ink-3", failed: "text-danger", running: "text-warn" }
  return (
    <article className={`${card} space-y-2`}>
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="font-medium">
            {job.name} {!job.is_active ? <span className="ml-1 rounded-full bg-panel-2 px-2 py-0.5 text-xs text-ink-3">Paused</span> : null}
          </h3>
          <p className="line-clamp-2 text-sm text-ink-2">{job.query_prompt}</p>
          <p className="text-xs text-ink-3">
            {describeCron(job.schedule_cron)} · last run {when(job.last_run_at)} · {job.is_active ? `next ${job.run_requested_at ? "soon (asked to run now)" : when(job.next_run_at)}` : "not running"}
          </p>
        </div>
        <div className="flex flex-wrap gap-1">
          <Button kind="ghost" disabled={!job.is_active || Boolean(job.run_requested_at)} onClick={() => act(() => agentsApi.runNow(job.id), "It will run within about 30 minutes")}>
            Run now
          </Button>
          <Button kind="ghost" onClick={() => act(() => agentsApi.update(job.id, { is_active: !job.is_active }), job.is_active ? "Paused" : "Resumed")}>
            {job.is_active ? "Pause" : "Resume"}
          </Button>
          <Button kind="ghost" onClick={edit}>
            <Icon.edit /> Edit
          </Button>
          <Button
            kind="ghost"
            onClick={() => {
              if (window.confirm("Forget what this agent already knows? Its next run reports everything it finds again.")) act(() => agentsApi.update(job.id, { reset_summary: true }), "Memory cleared")
            }}
          >
            Reset memory
          </Button>
          <Button
            kind="ghost"
            onClick={() => {
              if (window.confirm(`Delete “${job.name}” with its history, updates and pending suggestions? Tasks already added stay.`)) act(() => agentsApi.remove(job.id), "Agent deleted")
            }}
          >
            <Icon.trash />
            <span className="sr-only">Delete agent</span>
          </Button>
        </div>
      </div>
      {job.last_summary ? (
        <details className="text-sm">
          <summary className="cursor-pointer text-xs text-ink-3">What it knows so far</summary>
          <p className="mt-1 whitespace-pre-wrap text-ink-2">{job.last_summary}</p>
        </details>
      ) : null}
      <button type="button" onClick={showRuns} className="text-xs text-ink-3 hover:text-accent">
        {open ? "Hide history" : "Show history"}
      </button>
      {open ? (
        runs === null ? (
          <p className="text-xs text-ink-3">Loading…</p>
        ) : runs.length ? (
          <ul className="space-y-1 text-xs">
            {runs.map((r) => (
              <li key={r.id} className="flex flex-wrap gap-x-3">
                <span className="text-ink-3">{when(r.started_at)}</span>
                <span className={tone[r.status]}>{r.status === "quiet" ? "Quiet: nothing new" : r.status === "updated" ? "Update" : r.status === "failed" ? "Failed" : "Running"}</span>
                <span className="text-ink-3">
                  {r.urls_checked} pages checked, {r.urls_new} new
                </span>
                {r.error_message ? <span className="text-danger">{r.error_message}</span> : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-ink-3">No runs yet.</p>
        )
      ) : null}
    </article>
  )
}

function readTab(): Tab {
  try {
    const t = localStorage.getItem(TAB_KEY)
    if (t === "today" || t === "updates" || t === "agents") return t
  } catch {
    // ignore
  }
  return "today"
}

/** Agents: scheduled web monitors, their updates, and the morning approval loop. */
export function AgentsView({ planner, notify, openCalendar, openTasks }: { planner: Planner; notify: Notify; openCalendar: () => void; openTasks: () => void }) {
  const [tab, setTabState] = useState<Tab>(readTab)
  const [jobs, setJobs] = useState<Job[] | null>(null)
  const [briefs, setBriefs] = useState<Brief[] | null>(null)
  const [digest, setDigest] = useState<Digest | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<Job | "new" | null>(null)
  const [rev, setRev] = useState(0)
  const tz = planner.tz
  const changed = useCallback(() => {
    setRev((n) => n + 1)
    planner.sync()
  }, [planner])
  const setTab = (t: Tab) => {
    setTabState(t)
    try {
      localStorage.setItem(TAB_KEY, t)
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    let live = true
    Promise.all([agentsApi.jobs(), agentsApi.briefs(), agentsApi.digest(tz)])
      .then(([j, b, d]) => {
        if (!live) return
        setJobs(j.jobs)
        setBriefs(b.briefs)
        setDigest(d)
        setError(null)
      })
      .catch((e) => live && setError(message(e)))
    return () => {
      live = false
    }
  }, [rev, tz])

  // Seeing the digest on screen counts as reading it.
  useEffect(() => {
    if (tab === "today" && digest?.digest && !digest.digest.is_read) agentsApi.digestSeen(digest.digest.id).catch(() => undefined)
  }, [tab, digest])

  const today = todayIn(tz)
  const dueTasks = useMemo(
    () =>
      planner.entries
        .filter((e) => e.kind === "task" && !e.completed_at && !e.parent_id)
        .filter((e) => (e.start_date && e.start_date <= today) || (e.start_at && todayIn(tz, new Date(e.start_at)) <= today))
        .slice(0, 20),
    [planner.entries, today, tz],
  )
  const events = useMemo(
    () =>
      planner.entries
        .filter((e) => e.kind === "event")
        .flatMap((e) => occurrences(e, today, today, tz, 5))
        .sort((a, b) => a.start.getTime() - b.start.getTime())
        .slice(0, 20),
    [planner.entries, today, tz],
  )
  const jobName = (id: string) => jobs?.find((j) => j.id === id)?.name ?? "Agent"
  const pending = (briefs ?? []).flatMap((b) => b.proposals.filter((p) => p.status === "pending"))
  const unread = (briefs ?? []).filter((b) => !b.is_read)
  const tabs: [Tab, string, number][] = [
    ["today", "Today", pending.length],
    ["updates", "Updates", unread.length],
    ["agents", "Agents", jobs?.length ?? 0],
  ]

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 border-b border-line px-3 pt-2 md:px-4">
        <div className="flex items-center gap-2">
          <div className="scroll-thin flex min-w-0 flex-1 gap-1 overflow-x-auto" role="tablist" aria-label="Agents sections">
            {tabs.map(([key, name, n]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                onClick={() => setTab(key)}
                className={`whitespace-nowrap border-b-2 px-2.5 py-1.5 text-sm ${tab === key ? "border-accent font-medium text-ink" : "border-transparent text-ink-2 hover:text-ink"}`}
              >
                {name}
                {n ? <span className="ml-1.5 rounded-full bg-panel-2 px-1.5 text-xs text-ink-2">{n}</span> : null}
              </button>
            ))}
          </div>
          <Button kind="primary" onClick={() => setEditing("new")}>
            <Icon.plus />
            <span className="whitespace-nowrap">
              New<span className="max-sm:sr-only"> agent</span>
            </span>
          </Button>
        </div>
      </div>

      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto p-3 pb-24 md:p-4">
        <div className="mx-auto max-w-4xl space-y-5">
          {error ? (
            <p className="text-sm text-danger">
              {error}{" "}
              <button className="underline" onClick={() => setRev((n) => n + 1)}>
                Try again
              </button>
            </p>
          ) : null}
          {!error && (jobs === null || briefs === null) ? <p className="text-sm text-ink-3">Loading…</p> : null}

          {jobs && briefs && tab === "today" ? (
            <>
              <div className={`${card} flex items-start gap-3`}>
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">
                  <Icon.bell />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="font-medium">Good morning</p>
                  <p className="text-sm text-ink-2">
                    {digest?.digest?.digest_date === today ? digest.digest.headline : unread.length || pending.length ? `${unread.length} new update${unread.length === 1 ? "" : "s"}, ${pending.length} suggestion${pending.length === 1 ? "" : "s"} to approve` : "Nothing new from your agents"}
                    {` · ${dueTasks.length} task${dueTasks.length === 1 ? "" : "s"} due, ${events.length} event${events.length === 1 ? "" : "s"} today`}
                  </p>
                  <p className="text-xs text-ink-3">The digest is written every morning at 08:00 IST. Nothing goes on your calendar or task list until you approve it.</p>
                </div>
              </div>

              <Section title={`Suggestions to approve (${pending.length})`}>
                {pending.length ? (
                  pending.map((p) => {
                    const b = briefs.find((x) => x.id === p.brief_id)
                    return (
                      <div key={p.id} className="space-y-1">
                        <p className="text-xs text-ink-3">From “{b?.title}” · {b ? jobName(b.job_id) : ""}</p>
                        <ProposalRow p={p} tz={tz} notify={notify} onDone={changed} />
                      </div>
                    )
                  })
                ) : (
                  <p className="text-sm text-ink-3">No suggestions waiting.</p>
                )}
              </Section>

              <Section title={`New updates (${unread.length})`} action={unread.length ? <Button kind="ghost" onClick={() => setTab("updates")}>Open all</Button> : null}>
                {unread.length ? (
                  unread.slice(0, 5).map((b) => (
                    <button key={b.id} type="button" onClick={() => setTab("updates")} className={`${card} block w-full text-left hover:border-accent`}>
                      <p className="font-medium">{b.title}</p>
                      <p className="text-xs text-ink-3">
                        {jobName(b.job_id)} · {when(b.created_at)}
                      </p>
                    </button>
                  ))
                ) : (
                  <p className="text-sm text-ink-3">{jobs.length ? "All caught up. Quiet days write nothing." : "No agents yet. Create one to watch the web for you."}</p>
                )}
              </Section>

              <div className="grid gap-5 md:grid-cols-2">
                <Section title={`Tasks due (${dueTasks.length})`} action={<Button kind="ghost" onClick={openTasks}>Tasks</Button>}>
                  {dueTasks.length ? (
                    <ul className="space-y-1 text-sm">
                      {dueTasks.map((t) => (
                        <li key={t.id} className="truncate">
                          ○ {t.title}
                          {t.start_date && t.start_date < today ? <span className="ml-1 text-xs text-danger">overdue</span> : null}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-ink-3">Nothing due.</p>
                  )}
                </Section>
                <Section title={`Today's events (${events.length})`} action={<Button kind="ghost" onClick={openCalendar}>Calendar</Button>}>
                  {events.length ? (
                    <ul className="space-y-1 text-sm">
                      {events.map((o) => (
                        <li key={`${o.entry.id}-${o.key}`} className="truncate">
                          <span className="text-ink-3">{o.allDay ? "All day" : timeLabel(o.start.toISOString())}</span> {o.entry.title}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-ink-3">No events today.</p>
                  )}
                </Section>
              </div>
            </>
          ) : null}

          {jobs && briefs && tab === "updates" ? (
            <Section title={`Updates (${briefs.length})`} action={unread.length ? <Button kind="ghost" onClick={() => agentsApi.markAllRead().then(changed, (e) => notify(message(e), "error"))}>Mark all read</Button> : null}>
              {briefs.length ? briefs.map((b) => <BriefCard key={b.id} b={b} jobName={jobName(b.job_id)} tz={tz} notify={notify} changed={changed} />) : <p className="text-sm text-ink-3">No updates yet. Agents only write one when something really changed.</p>}
            </Section>
          ) : null}

          {jobs && tab === "agents" ? (
            <Section title={`Agents (${jobs.length} of 20)`}>
              {jobs.length ? (
                jobs.map((j) => <JobRow key={j.id} job={j} notify={notify} changed={changed} edit={() => setEditing(j)} />)
              ) : (
                <div className={`${card} space-y-2 text-sm text-ink-2`}>
                  <p>An agent searches the web on a schedule and tells you only when something really changed: a new grant, a price change, a deadline.</p>
                  <Button kind="primary" onClick={() => setEditing("new")}>
                    <Icon.plus /> Create your first agent
                  </Button>
                </div>
              )}
            </Section>
          ) : null}
        </div>
      </div>

      {editing ? (
        <JobEditor
          job={editing === "new" ? null : editing}
          tz={tz}
          notify={notify}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            setTab("agents")
            changed()
          }}
        />
      ) : null}
    </div>
  )
}
