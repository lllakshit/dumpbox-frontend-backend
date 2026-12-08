"use client"
/** The Overview of everything, and the front page of one startup. Every number comes from the saved records. */
import type { ReactNode } from "react"
import { hqApi, useLoad } from "@/lib/client/hq"
import { formatMoney, optionLabel, PRIORITIES, RESOURCES, type HqOverview, type HqRecord, type ResourceKey } from "@/lib/hq/schema"
import { todayIn } from "@/lib/planner/time"
import { Button } from "../app/ui"
import { Icon } from "../app/icons"
import { Async, Block, Chip, Empty, card, dateText, summaryText, toneOf, useHq, valueText } from "./parts"
import { ActivityList } from "./records"

const RESOURCE_OF: Record<string, ResourceKey> = {
  customer: "customers",
  milestone: "milestones",
  experiment: "experiments",
  decision: "decisions",
  project: "projects",
  opportunity: "opportunities",
}

function useOverview(startupId?: string) {
  const hq = useHq()
  const today = todayIn(hq.planner.tz)
  // Task changes made through the planner also move these numbers.
  const stamp = hq.planner.entries.reduce((n, e) => (e.startup_id ? n + e.version : n), 0)
  return useLoad(`overview:${today}:${startupId ?? ""}`, () => hqApi.overview(today, hq.planner.tz, startupId), hq.rev * 1_000_000 + stamp)
}

function Tile({ label, value, detail, onClick }: { label: string; value: ReactNode; detail?: ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={`${card} p-3 text-left hover:bg-panel-2`}>
      <span className="block text-xs text-ink-3">{label}</span>
      <span className="block text-xl font-semibold tabular-nums">{value}</span>
      {detail ? <span className="block text-xs text-ink-3">{detail}</span> : null}
    </button>
  )
}

function useOpenItem() {
  const hq = useHq()
  return (entity: string, id: string, startupId: string) => {
    if (entity === "task") {
      const entry = hq.planner.entries.find((e) => e.id === id)
      if (entry) hq.openEditor({ entry })
      else hq.go({ startup: startupId, section: "tasks" })
    } else if (RESOURCE_OF[entity]) hq.open({ key: RESOURCE_OF[entity], id })
  }
}

function Attention({ items, withStartup }: { items: HqOverview["attention"]; withStartup?: boolean }) {
  const hq = useHq()
  const openItem = useOpenItem()
  if (!items.length) return <Empty>Nothing overdue or blocked.</Empty>
  return (
    <ul className={`${card} divide-y divide-line`}>
      {items.map((a) => (
        <li key={`${a.entity}:${a.id}:${a.reason}`}>
          <button type="button" onClick={() => openItem(a.entity, a.id, a.startup_id)} className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-panel-2">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{a.title}</span>
              <span className="block truncate text-xs text-ink-3">{[withStartup ? hq.startupName(a.startup_id) : "", a.due_on ? dateText(a.due_on) : ""].filter(Boolean).join(" · ")}</span>
            </span>
            <Chip tone="warn">{a.reason}</Chip>
          </button>
        </li>
      ))}
    </ul>
  )
}

function Priorities({ items, withStartup }: { items: HqOverview["priorities"]; withStartup?: boolean }) {
  const hq = useHq()
  const openItem = useOpenItem()
  if (!items.length) return <Empty>No open startup tasks.</Empty>
  return (
    <ul className={`${card} divide-y divide-line`}>
      {items.map((t) => (
        <li key={t.id}>
          <button type="button" onClick={() => openItem("task", t.id, t.startup_id)} className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-panel-2">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{t.title}</span>
              <span className="block truncate text-xs text-ink-3">{[withStartup ? hq.startupName(t.startup_id) : "", t.due_on ? `Due ${dateText(t.due_on)}` : ""].filter(Boolean).join(" · ")}</span>
            </span>
            <Chip tone={toneOf(t.priority)}>{optionLabel(PRIORITIES, t.priority)}</Chip>
          </button>
        </li>
      ))}
    </ul>
  )
}

function Milestones({ items, withStartup }: { items: HqOverview["upcoming_milestones"]; withStartup?: boolean }) {
  const hq = useHq()
  if (!items.length) return <Empty>No upcoming milestones.</Empty>
  return (
    <ul className={`${card} divide-y divide-line`}>
      {items.map((m) => (
        <li key={m.id}>
          <button type="button" onClick={() => hq.open({ key: "milestones", id: m.id })} className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-panel-2">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{m.title}</span>
              {withStartup ? <span className="block truncate text-xs text-ink-3">{hq.startupName(m.startup_id)}</span> : null}
            </span>
            <span className="text-xs text-ink-2">{dateText(m.due_on)}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}

export function Overview() {
  const hq = useHq()
  const state = useOverview()
  const to = (section: string) => () => hq.go({ startup: null, section })

  return (
    <Async state={state}>
      {(o) =>
        !o.startups.total ? (
          <Empty
            action={
              <Button kind="primary" onClick={() => hq.open({ key: "startups" })}>
                <Icon.plus /> New startup
              </Button>
            }
          >
            Startup HQ keeps each venture with its projects, tasks, customers, experiments, decisions, numbers and documents. Add your first startup to begin.
          </Empty>
        ) : (
          <div className="space-y-6">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
              <Tile label="Startups" value={o.startups.total} detail={`${o.startups.active} active · ${o.startups.validation} in validation`} onClick={to("portfolio")} />
              <Tile label="Not started / paused" value={`${o.startups.not_started} / ${o.startups.paused}`} detail={`${o.startups.archived} archived`} onClick={to("portfolio")} />
              <Tile label="Projects open" value={o.projects.open} detail={`${o.projects.total} in all`} onClick={to("execution")} />
              <Tile label="Tasks open" value={o.tasks.open} detail={`${o.tasks.overdue} overdue · ${o.tasks.blocked} blocked`} onClick={to("execution")} />
              <Tile label="Milestones open" value={o.milestones.open} detail={`${o.milestones.done} done`} onClick={to("decisions")} />
              <Tile label="Experiments running" value={o.experiments.running} detail={`${o.experiments.passed} passed · ${o.experiments.failed} failed · ${o.experiments.total} in all`} onClick={to("validation")} />
              <Tile label="Customers" value={o.customers.total} detail={`${o.customers.won} won`} onClick={to("crm")} />
              <Tile label="Conversations, 30 days" value={o.conversations.last_30_days} detail={`${o.conversations.total} in all`} onClick={to("crm")} />
              <Tile
                label="Open opportunities"
                value={o.opportunities.open}
                detail={Object.entries(o.opportunities.value).map(([currency, v]) => formatMoney(v, currency)).join(" · ") || "No value entered"}
                onClick={to("crm")}
              />
            </div>

            <Block title="Money">
              {o.money.length ? (
                <div className={`${card} overflow-x-auto`}>
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-xs text-ink-3">
                        <th className="px-3 py-2 font-medium">Currency</th>
                        <th className="px-3 py-2 text-right font-medium">Revenue</th>
                        <th className="px-3 py-2 text-right font-medium">Expenses</th>
                        <th className="px-3 py-2 text-right font-medium">Investment</th>
                        <th className="px-3 py-2 text-right font-medium">This month in / out</th>
                      </tr>
                    </thead>
                    <tbody className="tabular-nums">
                      {o.money.map((m) => (
                        <tr key={m.currency} className="border-t border-line">
                          <td className="px-3 py-2">{m.currency}</td>
                          <td className="px-3 py-2 text-right">{formatMoney(m.revenue, m.currency)}</td>
                          <td className="px-3 py-2 text-right">{formatMoney(m.expense, m.currency)}</td>
                          <td className="px-3 py-2 text-right">{formatMoney(m.investment, m.currency)}</td>
                          <td className="px-3 py-2 text-right">
                            {formatMoney(m.month_revenue, m.currency)} / {formatMoney(m.month_expense, m.currency)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <Empty>No money recorded.</Empty>
              )}
            </Block>

            <div className="grid gap-6 lg:grid-cols-2">
              <Block title="Attention required">
                <Attention items={o.attention} withStartup />
              </Block>
              <Block title="Priorities">
                <Priorities items={o.priorities} withStartup />
              </Block>
              <Block title="Upcoming milestones">
                <Milestones items={o.upcoming_milestones} withStartup />
              </Block>
              <Block title="Portfolio" action={<Button kind="ghost" onClick={to("portfolio")}>All startups</Button>}>
                <ul className={`${card} divide-y divide-line`}>
                  {hq.startups.map((s) => (
                    <li key={s.id}>
                      <button type="button" onClick={() => hq.go({ startup: s.id, section: "home" })} className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-panel-2">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">{String(s.name)}</span>
                          <span className="block truncate text-xs text-ink-3">{`${s.open_tasks ?? 0} open tasks · ${s.open_projects ?? 0} open projects`}</span>
                        </span>
                        <Chip>{valueText(RESOURCES.startups.fields.find((f) => f.key === "stage"), s)}</Chip>
                        <Chip tone={toneOf(s.status)}>{valueText(RESOURCES.startups.fields.find((f) => f.key === "status"), s)}</Chip>
                      </button>
                    </li>
                  ))}
                </ul>
              </Block>
            </div>

            <Block title="Recent activity">
              <ActivityList rows={o.activity} withStartup />
            </Block>
          </div>
        )
      }
    </Async>
  )
}

const DETAILS = ["description", "problem", "solution", "industry", "target_market", "target_customer", "business_model", "founders", "notes"]

export function StartupHome({ startup }: { startup: HqRecord }) {
  const hq = useHq()
  const state = useOverview(startup.id)
  const r = RESOURCES.startups
  const to = (section: string) => () => hq.go({ startup: startup.id, section })
  const links = [typeof startup.website === "string" ? startup.website : "", ...((startup.github_links as string[] | null) ?? [])].filter((u) => /^https?:\/\//i.test(u))
  const filled = DETAILS.filter((k) => startup[k])

  return (
    <div className="space-y-6">
      <div className={`${card} space-y-2 p-3`}>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="mr-auto text-lg font-semibold break-words">{String(startup.name)}</h2>
          {["stage", "status", "priority"].map((k) => (
            <Chip key={k} tone={toneOf(startup[k])}>
              {r.fields.find((f) => f.key === k)!.label}: {valueText(r.fields.find((f) => f.key === k), startup)}
            </Chip>
          ))}
          <Button onClick={() => hq.open({ key: "startups", id: startup.id })}>
            <Icon.edit /> Edit
          </Button>
        </div>
        {summaryText({ ...r, summary: ["industry"] }, startup) && !filled.includes("industry") ? <p className="text-sm text-ink-2">{summaryText({ ...r, summary: ["industry"] }, startup)}</p> : null}
        {filled.length ? (
          <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
            {filled.map((k) => (
              <div key={k}>
                <dt className="text-xs text-ink-3">{r.fields.find((f) => f.key === k)!.label}</dt>
                <dd className="text-sm whitespace-pre-wrap break-words">{String(startup[k])}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="text-sm text-ink-3">No details yet. Press Edit to describe the problem, the solution and who it is for.</p>
        )}
        <p className="text-xs text-ink-3">Created {dateText(String(startup.created_at))}</p>
        {links.length ? (
          <p className="flex flex-wrap gap-3 text-sm">
            {links.map((u) => (
              <a key={u} href={u} target="_blank" rel="noopener noreferrer nofollow" className="break-all text-accent underline">
                {u}
              </a>
            ))}
          </p>
        ) : null}
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Tile label="Tasks open" value={Number(startup.open_tasks ?? 0)} detail={`${startup.done_tasks ?? 0} completed`} onClick={to("tasks")} />
        <Tile label="Projects open" value={Number(startup.open_projects ?? 0)} onClick={to("projects")} />
        <Tile label="Add" value="+ Task" detail="Shows in Tasks and Calendar" onClick={() => hq.openEditor({ draft: { kind: "task", startup_id: startup.id } })} />
      </div>

      <Async state={state}>
        {(o) => (
          <div className="grid gap-6 lg:grid-cols-2">
            <Block title="Attention required">
              <Attention items={o.attention} />
            </Block>
            <Block title="Priorities">
              <Priorities items={o.priorities} />
            </Block>
            <Block title="Upcoming milestones" action={<Button kind="ghost" onClick={to("roadmap")}>Roadmap</Button>}>
              <Milestones items={o.upcoming_milestones} />
            </Block>
            <Block title="Recent activity" action={<Button kind="ghost" onClick={to("activity")}>All activity</Button>}>
              <ActivityList rows={o.activity.slice(0, 8)} />
            </Block>
          </div>
        )}
      </Async>
    </div>
  )
}
