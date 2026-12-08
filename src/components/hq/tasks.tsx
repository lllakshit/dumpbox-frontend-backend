"use client"
/**
 * Startup tasks are ordinary planner tasks with a startup on them, so this reads the planner's copy: the same task
 * is in Tasks, in the Calendar and rings its reminders. Editing opens the planner's own editor.
 */
import { useState } from "react"
import { hqApi, useLoad } from "@/lib/client/hq"
import { optionLabel, PRIORITIES, TASK_STATUSES } from "@/lib/hq/schema"
import type { Entry } from "@/lib/planner/types"
import { todayIn, toWall } from "@/lib/planner/time"
import { Button } from "../app/ui"
import { Icon } from "../app/icons"
import { Chip, Empty, Segmented, card, dateText, small, toneOf, useHq } from "./parts"

const ORDER = ["in_progress", "blocked", "review", "todo", "backlog", "completed", "cancelled"]
const statusOf = (e: Entry) => e.work_status ?? (e.completed_at ? "completed" : "todo")

export function dueOf(e: Entry, tz: string) {
  return e.start_date ?? (e.start_at ? toWall(new Date(e.start_at), tz).date : null)
}

export function HqTasks({ startupId }: { startupId: string | null }) {
  const hq = useHq()
  const { planner } = hq
  const [view, setView] = useState<"list" | "board">("list")
  const [project, setProject] = useState("")
  const [status, setStatus] = useState("")
  const [closed, setClosed] = useState(false)
  const projects = useLoad(`task-projects:${startupId}`, () => hqApi.list("projects", { startup_id: startupId }), hq.rev)
  const projectName = (id: string | null | undefined) => String(projects.data?.find((p) => p.id === id)?.name ?? "")
  const today = todayIn(planner.tz)

  const all = planner.entries.filter((e) => e.kind === "task" && e.startup_id && (!startupId || e.startup_id === startupId) && (!project || e.project_id === project))
  const tasks = all
    .filter((e) => !status || statusOf(e) === status)
    .sort((a, b) => ORDER.indexOf(statusOf(a)) - ORDER.indexOf(statusOf(b)) || (dueOf(a, planner.tz) ?? "9999").localeCompare(dueOf(b, planner.tz) ?? "9999"))
  // The list hides finished work until asked for; the board always has its columns.
  const listed = tasks.filter((e) => closed || status || !e.completed_at)

  const add = () => {
    const chosen = projects.data?.find((p) => p.id === project)
    hq.openEditor({ fromHq: true, draft: { kind: "task", startup_id: startupId ?? chosen?.startup_id, project_id: project || undefined } })
  }
  const addSubtask = (e: Entry) => hq.openEditor({ fromHq: true, draft: { kind: "task", parent_id: e.id, startup_id: e.startup_id, project_id: e.project_id ?? undefined } })
  // Subtasks sit under their task; one whose task is filtered out stands on its own.
  const inList = new Set(listed.map((e) => e.id))
  const nested = listed.filter((e) => !e.parent_id || !inList.has(e.parent_id)).flatMap((e) => [e, ...listed.filter((c) => c.parent_id === e.id)])

  const meta = (e: Entry) => {
    const due = dueOf(e, planner.tz)
    return (
      <>
        {[!startupId ? hq.startupName(e.startup_id) : "", projectName(e.project_id), ...(e.labels ?? []).map((l) => `#${l}`)].filter(Boolean).join(" · ")}
        {due ? <span className={!e.completed_at && due < today ? "text-danger" : ""}> · Due {dateText(due)}</span> : null}
        {e.completed_at ? <span> · {statusOf(e) === "cancelled" ? "Cancelled" : "Done"} {dateText(toWall(new Date(e.completed_at), planner.tz).date)}</span> : null}
      </>
    )
  }

  const statusSelect = (e: Entry) => (
    <select aria-label={`Status of ${e.title}`} value={statusOf(e)} onChange={(ev) => void planner.update(e, { work_status: ev.target.value }).then(hq.changed)} className="rounded-lg border border-line bg-bg px-1.5 py-1 text-xs">
      {TASK_STATUSES.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  )

  const priority = (e: Entry) => (e.priority && e.priority !== "medium" ? <Chip tone={toneOf(e.priority)}>{optionLabel(PRIORITIES, e.priority)}</Chip> : null)

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Project" value={project} onChange={(e) => setProject(e.target.value)} className={small}>
          <option value="">All projects</option>
          {(projects.data ?? []).map((p) => (
            <option key={p.id} value={p.id}>
              {String(p.name)}
            </option>
          ))}
        </select>
        <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className={small}>
          <option value="">All: status</option>
          {TASK_STATUSES.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <Segmented label="View" value={view} onChange={setView} options={[["list", "List"], ["board", "Board"]]} />
        {view === "list" ? (
          <label className="inline-flex items-center gap-1.5 text-sm text-ink-2">
            <input type="checkbox" checked={closed} onChange={(e) => setClosed(e.target.checked)} /> Finished
          </label>
        ) : null}
        <Button onClick={hq.openCalendar}>
          <Icon.calendar /> Calendar
        </Button>
        <Button kind="primary" onClick={add} disabled={!hq.startups.length} className="ml-auto">
          <Icon.plus /> New task
        </Button>
      </div>

      {planner.syncError ? <p className="text-sm text-danger">{planner.syncError}</p> : null}

      {!planner.ready ? (
        <p className="p-4 text-sm text-ink-3">Loading…</p>
      ) : view === "board" ? (
        <div className="flex gap-3 overflow-x-auto pb-2">
          {TASK_STATUSES.map((column) => {
            const cards = tasks.filter((e) => statusOf(e) === column.value)
            return (
              <div key={column.value} className="w-60 shrink-0 space-y-2">
                <h3 className="text-xs font-semibold text-ink-2">
                  {column.label} <span className="text-ink-3">{cards.length}</span>
                </h3>
                {cards.map((e) => (
                  <div key={e.id} className={`${card} space-y-2 p-2.5`}>
                    <button type="button" onClick={() => hq.openEditor({ entry: e })} className="block w-full text-left">
                      <span className="block text-sm font-medium break-words hover:text-accent">{e.title}</span>
                      <span className="block text-xs text-ink-3">{meta(e)}</span>
                    </button>
                    <div className="flex items-center justify-between gap-2">
                      {statusSelect(e)}
                      {priority(e)}
                    </div>
                  </div>
                ))}
              </div>
            )
          })}
        </div>
      ) : listed.length ? (
        <ul className={`${card} divide-y divide-line`}>
          {nested.map((e) => (
            <li key={e.id} className={`flex items-center gap-2 px-3 py-2 ${e.parent_id && inList.has(e.parent_id) ? "pl-9" : ""}`}>
              <input type="checkbox" aria-label={`Done: ${e.title}`} checked={Boolean(e.completed_at)} onChange={() => void planner.update(e, { completed: !e.completed_at }).then(hq.changed)} />
              <button type="button" onClick={() => hq.openEditor({ entry: e })} className="min-w-0 flex-1 text-left">
                <span className={`block truncate text-sm font-medium hover:text-accent ${e.completed_at ? "text-ink-3 line-through" : ""}`}>{e.title}</span>
                <span className="block truncate text-xs text-ink-3">{meta(e)}</span>
              </button>
              {priority(e)}
              {statusSelect(e)}
              {!e.parent_id ? (
                <button type="button" aria-label={`Add subtask to ${e.title}`} title="Add subtask" onClick={() => addSubtask(e)} className="rounded-lg p-1.5 text-ink-3 hover:bg-panel-2 hover:text-accent">
                  <Icon.plus />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <Empty>{all.length ? "No open tasks. Tick “Finished” to see done ones." : "No startup tasks yet."}</Empty>
      )}
    </div>
  )
}
