"use client"
/** The roadmap timeline, and the totals shown above the pipeline, experiment and money lists. */
import { hqApi, useLoad } from "@/lib/client/hq"
import { EXPERIMENT_STATUSES, formatMoney, HORIZONS, MILESTONE_STATUSES, optionLabel, PIPELINE, type HqRecord } from "@/lib/hq/schema"
import { addDays, todayIn } from "@/lib/planner/time"
import { Button } from "../app/ui"
import { Icon } from "../app/icons"
import { Async, Chip, Empty, card, dateText, toneOf, useHq } from "./parts"

const monthText = (month: string) => new Date(`${month}-01T00:00:00`).toLocaleDateString(undefined, { month: "long", year: "numeric" })
const OVER = ["done", "dropped"]

/** Milestones and project target dates in the order they fall due, grouped by month. */
export function Timeline({ startupId }: { startupId: string | null }) {
  const hq = useHq()
  const today = todayIn(hq.planner.tz)
  const state = useLoad(
    `timeline:${startupId}`,
    async () => {
      const [milestones, projects] = await Promise.all([hqApi.list("milestones", { startup_id: startupId }), hqApi.list("projects", { startup_id: startupId })])
      return { milestones, projects }
    },
    hq.rev,
  )
  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <Button kind="primary" disabled={!hq.startups.length} onClick={() => hq.open({ key: "milestones", preset: startupId ? { startup_id: startupId } : undefined })}>
          <Icon.plus /> New milestone
        </Button>
      </div>
      <Async state={state}>
        {({ milestones, projects }) => {
          const title = (id: unknown) => String(milestones.find((m) => m.id === id)?.title ?? "")
          // A milestone's progress is its project's: the roadmap follows the real tasks.
          const progress = (id: unknown) => {
            const p = projects.find((x) => x.id === id)
            return p && Number(p.tasks_total) ? `${p.name}: ${p.tasks_done}/${p.tasks_total} tasks done` : ""
          }
          const rows = [
            ...milestones.map((m) => ({ key: "milestones" as const, record: m, name: String(m.title), on: m.due_on as string | null, status: String(m.status) })),
            ...projects.filter((p) => p.target_on).map((p) => ({ key: "projects" as const, record: p, name: `${p.name} (project target)`, on: p.target_on as string, status: String(p.status) })),
          ].sort((a, b) => (a.on ?? "9999").localeCompare(b.on ?? "9999") || a.name.localeCompare(b.name))
          if (!rows.length) return <Empty>No milestones or project target dates yet.</Empty>
          const months = [...new Set(rows.map((x) => x.on?.slice(0, 7) ?? ""))]
          return (
            <div className="space-y-4">
              {months.map((month) => (
                <section key={month || "none"}>
                  <h3 className="mb-1 text-xs font-semibold text-ink-2">{month ? monthText(month) : "No date"}</h3>
                  <ul className={`${card} divide-y divide-line`}>
                    {rows
                      .filter((x) => (x.on?.slice(0, 7) ?? "") === month)
                      .map((x) => (
                        <li key={x.record.id}>
                          <button type="button" onClick={() => hq.open({ key: x.key, id: x.record.id })} className="flex w-full flex-wrap items-center gap-2 px-3 py-2 text-left hover:bg-panel-2">
                            <span className={`w-14 shrink-0 text-xs ${x.on && x.on < today && !OVER.includes(x.status) && x.status !== "completed" && x.status !== "cancelled" ? "text-danger" : "text-ink-3"}`}>{x.on ? dateText(x.on).replace(/,? \d{4}$/, "") : "—"}</span>
                            <span className="min-w-0 flex-1 basis-40">
                              <span className="block truncate text-sm font-medium">{x.name}</span>
                              <span className="block truncate text-xs text-ink-3">
                                {[!startupId ? hq.startupName(x.record.startup_id) : "", x.record.depends_on_id ? `Blocked by ${title(x.record.depends_on_id)}` : "", progress(x.key === "projects" ? x.record.id : x.record.project_id)].filter(Boolean).join(" · ")}
                              </span>
                            </span>
                            {x.record.horizon ? <Chip>{optionLabel(HORIZONS, x.record.horizon)}</Chip> : null}
                            <Chip tone={toneOf(x.status)}>{x.key === "milestones" ? optionLabel(MILESTONE_STATUSES, x.status) : optionLabel(undefined, x.status)}</Chip>
                          </button>
                        </li>
                      ))}
                  </ul>
                </section>
              ))}
            </div>
          )
        }}
      </Async>
    </div>
  )
}

function Counts({ records, by, options, note }: { records: HqRecord[]; by: string; options: { value: string; label: string }[]; note?: string }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((o) => {
        const n = records.filter((r) => r[by] === o.value).length
        return n ? (
          <Chip key={o.value} tone={toneOf(o.value)}>
            {o.label}: {n}
          </Chip>
        ) : null
      })}
      {note ? <Chip tone="warn">{note}</Chip> : null}
    </div>
  )
}

export function PipelineSummary({ records }: { records: HqRecord[] }) {
  const hq = useHq()
  const today = todayIn(hq.planner.tz)
  const due = records.filter((r) => r.next_follow_up_on && String(r.next_follow_up_on) <= today && !["won", "lost", "not_interested"].includes(String(r.stage))).length
  return <Counts records={records} by="stage" options={PIPELINE} note={due ? `Follow-ups due: ${due}` : undefined} />
}

export function ExperimentSummary({ records, startupId }: { records: HqRecord[]; startupId: string | null }) {
  const hq = useHq()
  const state = useLoad(
    `evidence:${startupId}`,
    async () => {
      const [decisions, links] = await Promise.all([hqApi.list("decisions", { startup_id: startupId }), hqApi.links({ startup_id: startupId })])
      return { decided: new Set(decisions.map((d) => d.experiment_id)), evidence: links.filter((l) => l.experiment_id).length }
    },
    hq.rev,
  )
  const waiting = state.data ? records.filter((r) => ["failed", "inconclusive"].includes(String(r.status)) && !state.data!.decided.has(r.id)).length : 0
  return (
    <div className="space-y-1.5">
      <Counts records={records} by="status" options={EXPERIMENT_STATUSES} note={waiting ? `Needs a decision: ${waiting}` : undefined} />
      {state.data ? <p className="text-xs text-ink-3">Evidence collected: {state.data.evidence}</p> : null}
    </div>
  )
}

/** Is finding customers moving? Everyone who reached a step counts at that step. */
export function CrmDashboard({ startupId }: { startupId: string | null }) {
  const hq = useHq()
  const today = todayIn(hq.planner.tz)
  const state = useLoad(
    `crm:${startupId}`,
    async () => {
      const [customers, opportunities] = await Promise.all([hqApi.list("customers", { startup_id: startupId }), hqApi.list("opportunities", { startup_id: startupId })])
      return { customers, opportunities }
    },
    hq.rev,
  )
  if (!state.data) return state.error ? <p className="text-sm text-danger">{state.error}</p> : null
  const { customers, opportunities } = state.data
  const order = PIPELINE.map((o) => o.value)
  const closed = ["won", "lost", "not_interested"]
  // Lost and not-interested people were contacted, but how far they got before that is not known.
  const reached = (step: string, andClosed = false) =>
    customers.filter((c) => {
      const stage = String(c.stage)
      if (stage === "lost" || stage === "not_interested") return andClosed
      return order.indexOf(stage) >= order.indexOf(step)
    }).length
  const month = addDays(today, -30)
  const numbers: [string, number][] = [
    ["Leads", customers.length],
    ["New, 30 days", customers.filter((c) => String(c.created_at) >= month).length],
    ["Contacted", reached("contacted", true)],
    ["Responded", reached("responded")],
    ["Discovery calls", reached("discovery_scheduled")],
    ["Active opportunities", opportunities.filter((o) => !closed.includes(String(o.stage))).length],
    ["Won opportunities", opportunities.filter((o) => o.stage === "won").length],
    ["Lost opportunities", opportunities.filter((o) => o.stage === "lost" || o.stage === "not_interested").length],
    ["Follow-ups due", customers.filter((c) => c.next_follow_up_on && String(c.next_follow_up_on) <= today && !closed.includes(String(c.stage))).length],
  ]
  return (
    <dl className={`${card} grid grid-cols-3 gap-px overflow-hidden bg-line sm:grid-cols-5 lg:grid-cols-9`}>
      {numbers.map(([name, n]) => (
        <div key={name} className="flex flex-col-reverse justify-end bg-panel p-2">
          <dt className="text-xs text-ink-3">{name}</dt>
          <dd className="text-lg font-semibold tabular-nums">{n}</dd>
        </div>
      ))}
    </dl>
  )
}

/** Open opportunities per currency: the full value, and the value weighted by each one's probability. */
export function OpportunitySummary({ records }: { records: HqRecord[] }) {
  const open = records.filter((r) => r.value !== null && !["won", "lost", "not_interested"].includes(String(r.stage)))
  const currencies = [...new Set(open.map((r) => String(r.currency)))].sort()
  return (
    <div className="space-y-2">
      <Counts records={records} by="stage" options={PIPELINE} />
      {currencies.map((currency) => {
        const mine = open.filter((r) => r.currency === currency)
        const total = mine.reduce((n, r) => n + Number(r.value), 0)
        const weighted = mine.reduce((n, r) => n + (Number(r.value) * Number(r.probability ?? 0)) / 100, 0)
        return (
          <p key={currency} className="text-sm text-ink-2">
            Open value {formatMoney(total, currency)}
            {weighted ? ` · weighted by probability ${formatMoney(weighted, currency)}` : ""}
          </p>
        )
      })}
    </div>
  )
}

/**
 * Totals, the last six months and (across startups) each startup, one table per currency; currencies are never added
 * together. Net cash movement is money in (revenue and investment) less money out.
 */
export function MoneySummary({ records }: { records: HqRecord[] }) {
  const hq = useHq()
  const currencies = [...new Set(records.map((r) => String(r.currency)))].sort()
  const months = [...new Set(records.map((r) => String(r.happened_on).slice(0, 7)))].sort().reverse().slice(0, 6)
  const sum = (list: HqRecord[], kind: string) => list.filter((r) => r.kind === kind).reduce((n, r) => n + Math.round(Number(r.amount) * 100), 0) / 100
  return (
    <div className="space-y-3">
      {currencies.map((currency) => {
        const mine = records.filter((r) => r.currency === currency)
        const startups = [...new Set(mine.map((r) => String(r.startup_id)))]
        const rows = [
          { name: "All time", list: mine },
          ...months.map((m) => ({ name: monthText(m), list: mine.filter((r) => String(r.happened_on).startsWith(m)) })).filter((x) => x.list.length),
          ...(startups.length > 1 ? startups.map((id) => ({ name: hq.startupName(id), list: mine.filter((r) => r.startup_id === id) })) : []),
        ]
        return (
          <div key={currency} className={`${card} overflow-x-auto`}>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-ink-3">
                  <th className="px-3 py-2 font-medium">{currency}</th>
                  <th className="px-3 py-2 text-right font-medium">Revenue</th>
                  <th className="px-3 py-2 text-right font-medium">Expenses</th>
                  <th className="px-3 py-2 text-right font-medium">Revenue − expenses</th>
                  <th className="px-3 py-2 text-right font-medium">Investment</th>
                  <th className="px-3 py-2 text-right font-medium">Net cash movement</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {rows.map((row) => (
                  <tr key={row.name} className="border-t border-line">
                    <td className="px-3 py-1.5">{row.name}</td>
                    <td className="px-3 py-1.5 text-right">{formatMoney(sum(row.list, "revenue"), currency)}</td>
                    <td className="px-3 py-1.5 text-right">{formatMoney(sum(row.list, "expense"), currency)}</td>
                    <td className="px-3 py-1.5 text-right">{formatMoney(Math.round((sum(row.list, "revenue") - sum(row.list, "expense")) * 100) / 100, currency)}</td>
                    <td className="px-3 py-1.5 text-right">{formatMoney(sum(row.list, "investment"), currency)}</td>
                    <td className="px-3 py-1.5 text-right">{formatMoney(Math.round((sum(row.list, "revenue") + sum(row.list, "investment") - sum(row.list, "expense")) * 100) / 100, currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      })}
    </div>
  )
}
