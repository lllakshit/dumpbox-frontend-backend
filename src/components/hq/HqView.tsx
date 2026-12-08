"use client"
/**
 * Startup HQ: the sections across all ventures, and one workspace per startup. Where you are is kept in the address
 * (?hq=…) so Back, Forward, reload and bookmarks work.
 */
import { useCallback, useEffect, useState, type ReactNode } from "react"
import { hqApi, useLoad } from "@/lib/client/hq"
import type { Planner } from "@/lib/client/planner"
import { optionLabel, type HqRecord, type HqSearchHit, type ResourceKey } from "@/lib/hq/schema"
import type { EditorTarget } from "../planner/EntryEditor"
import { Button } from "../app/ui"
import { Icon } from "../app/icons"
import { Async, Chip, Empty, HqContext, Segmented, card, field, type HqContextValue, type HqNav, type RecordTarget } from "./parts"
import { History, RecordDialog, RecordList } from "./records"
import { Captures } from "./documents"
import { HqTasks } from "./tasks"
import { Overview, StartupHome } from "./overview"
import { CrmDashboard, ExperimentSummary, MoneySummary, OpportunitySummary, PipelineSummary, Timeline } from "./planning"

const SECTIONS: [string, string][] = [
  ["overview", "Overview"],
  ["portfolio", "Portfolio"],
  ["execution", "Projects & Execution"],
  ["crm", "Customers & CRM"],
  ["validation", "Validation Lab"],
  ["knowledge", "Knowledge & Documents"],
  ["decisions", "Decisions & Roadmaps"],
  ["numbers", "Metrics & Finance"],
]

const WORKSPACE: [string, string][] = [
  ["home", "Overview"],
  ["projects", "Projects"],
  ["tasks", "Tasks"],
  ["customers", "Customers"],
  ["experiments", "Experiments"],
  ["documents", "Documents"],
  ["decisions", "Decisions"],
  ["roadmap", "Roadmap"],
  ["metrics", "Metrics"],
  ["finance", "Finance"],
  ["activity", "Activity"],
]

const FOUND: Record<string, ResourceKey> = {
  project: "projects",
  milestone: "milestones",
  customer: "customers",
  opportunity: "opportunities",
  experiment: "experiments",
  decision: "decisions",
  metric: "metrics",
  finance: "finance",
}

function readAddress(): HqNav {
  const raw = new URLSearchParams(window.location.search).get("hq") ?? ""
  const [first, second] = raw.split(".")
  if (second && WORKSPACE.some(([k]) => k === second)) return { startup: first, section: second }
  return { startup: null, section: SECTIONS.some(([k]) => k === first) ? first : "overview" }
}

function writeAddress(nav: HqNav | null, push: boolean) {
  const url = new URL(window.location.href)
  if (nav) url.searchParams.set("hq", nav.startup ? `${nav.startup}.${nav.section}` : nav.section)
  else url.searchParams.delete("hq")
  window.history[push ? "pushState" : "replaceState"](null, "", `${url.pathname}${url.search}${url.hash}`)
}

type Props = {
  planner: Planner
  notify: (text: string, tone?: "ok" | "error") => void
  openEditor: (target: EditorTarget) => void
  openCalendar: () => void
}

export function HqView({ planner, notify, openEditor, openCalendar }: Props) {
  const [nav, setNav] = useState<HqNav>(readAddress)
  const [record, setRecord] = useState<RecordTarget | null>(null)
  const [rev, setRev] = useState(0)
  const [q, setQ] = useState("")
  const [term, setTerm] = useState("")
  // Task changes made in the planner's editor also change the counts on startup rows.
  const taskStamp = planner.entries.reduce((n, e) => (e.startup_id ? n + e.version : n), 0)
  const startups = useLoad("startups", () => hqApi.list("startups"), rev * 1_000_000 + taskStamp)
  const list = startups.data ?? []

  useEffect(() => {
    writeAddress(readAddress(), false)
    const back = () => {
      setNav(readAddress())
      setRecord(null)
      setTerm("")
    }
    window.addEventListener("popstate", back)
    return () => {
      window.removeEventListener("popstate", back)
      writeAddress(null, false)
    }
  }, [])

  const go = useCallback((next: HqNav) => {
    setNav(next)
    setTerm("")
    setQ("")
    writeAddress(next, true)
  }, [])
  const changed = useCallback(() => setRev((n) => n + 1), [])
  const closeRecord = useCallback(() => setRecord(null), [])

  const value: HqContextValue = {
    planner,
    notify,
    openEditor,
    openCalendar,
    startups: list,
    startupName: (id) => String(list.find((s) => s.id === id)?.name ?? ""),
    go,
    open: setRecord,
    rev,
    changed,
  }

  const startup = nav.startup ? list.find((s) => s.id === nav.startup) : undefined
  const tabs = nav.startup ? WORKSPACE : SECTIONS
  const sectionName = tabs.find(([k]) => k === nav.section)?.[1] ?? ""

  return (
    <HqContext.Provider value={value}>
      <div className="flex h-full min-h-0 flex-col">
        <div className="shrink-0 space-y-2 border-b border-line px-3 pt-2 md:px-4">
          <div className="flex flex-wrap items-center gap-2">
            <nav aria-label="Breadcrumb" className="flex min-w-0 flex-1 items-center gap-1.5 text-sm">
              <button type="button" onClick={() => go({ startup: null, section: "overview" })} className="shrink-0 text-ink-2 hover:text-accent">
                Startup HQ
              </button>
              {nav.startup ? (
                <>
                  <span className="text-ink-3">/</span>
                  <button type="button" onClick={() => go({ startup: nav.startup, section: "home" })} className="truncate text-ink-2 hover:text-accent">
                    {startup ? String(startup.name) : "Startup"}
                  </button>
                </>
              ) : null}
              <span className="text-ink-3">/</span>
              <span className="truncate font-medium">{term ? "Search" : sectionName}</span>
            </nav>
            {nav.startup ? (
              <select aria-label="Switch startup" value={nav.startup} onChange={(e) => go({ startup: e.target.value, section: nav.section })} className="max-w-40 rounded-xl border border-line bg-bg px-2 py-1 text-sm">
                {list.map((s) => (
                  <option key={s.id} value={s.id}>
                    {String(s.name)}
                  </option>
                ))}
              </select>
            ) : null}
            <form
              role="search"
              className="flex w-full gap-2 sm:w-72"
              onSubmit={(e) => {
                e.preventDefault()
                setTerm(q.trim())
              }}
            >
              <input aria-label="Search Startup HQ" value={q} onChange={(e) => { setQ(e.target.value); if (!e.target.value) setTerm("") }} maxLength={100} placeholder="Search Startup HQ" className={field} />
              <Button type="submit">
                <Icon.search />
                <span className="sr-only">Search</span>
              </Button>
            </form>
          </div>
          <div className="flex gap-1 overflow-x-auto md:flex-wrap md:overflow-visible" role="tablist" aria-label={nav.startup ? "Startup sections" : "Startup HQ sections"}>
            {tabs.map(([key, name]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={!term && nav.section === key}
                onClick={() => go({ startup: nav.startup, section: key })}
                className={`whitespace-nowrap border-b-2 px-2.5 py-1.5 text-sm ${!term && nav.section === key ? "border-accent font-medium text-ink" : "border-transparent text-ink-2 hover:text-ink"}`}
              >
                {name}
              </button>
            ))}
          </div>
        </div>

        <div className="scroll-thin min-h-0 flex-1 overflow-y-auto p-3 pb-24 md:p-4">
          <div className="mx-auto max-w-6xl">
            {term ? (
              <Results term={term} />
            ) : (
              <Async state={startups}>
                {() =>
                  nav.startup && !startup && startups.loading ? (
                    // Just made: the list has not caught up yet.
                    <p className="p-4 text-sm text-ink-3">Loading…</p>
                  ) : nav.startup && !startup ? (
                    <Empty action={<Button onClick={() => go({ startup: null, section: "portfolio" })}>Back to Portfolio</Button>}>
                      This startup is not here. It may have been deleted.
                    </Empty>
                  ) : startup ? (
                    // Keyed so filters do not carry from one startup to the next.
                    <Workspace key={`${startup.id}:${nav.section}`} startup={startup} section={nav.section} />
                  ) : (
                    <Section key={nav.section} section={nav.section} />
                  )
                }
              </Async>
            )}
          </div>
        </div>
      </div>
      {record ? <RecordDialog key={`${record.key}:${record.id ?? "new"}`} target={record} onClose={closeRecord} /> : null}
    </HqContext.Provider>
  )
}

function Tabbed({ label, tabs }: { label: string; tabs: [string, string, ReactNode][] }) {
  const [tab, setTab] = useState(tabs[0][0])
  return (
    <div className="space-y-3">
      <Segmented label={label} value={tab} onChange={setTab} options={tabs.map(([k, name]) => [k, name])} />
      <div key={tab}>{tabs.find(([k]) => k === tab)?.[2]}</div>
    </div>
  )
}

const crm = (startupId: string | null) => (
  <div className="space-y-4">
    <CrmDashboard startupId={startupId} />
    <Tabbed
      label="Customers or opportunities"
      tabs={[
        ["customers", "Customers", <RecordList key="c" resource="customers" startupId={startupId} boardBy="stage" summary={(r) => <PipelineSummary records={r} />} />],
        ["opportunities", "Opportunities", <RecordList key="o" resource="opportunities" startupId={startupId} boardBy="stage" summary={(r) => <OpportunitySummary records={r} />} />],
      ]}
    />
  </div>
)

const experiments = (startupId: string | null) => <RecordList resource="experiments" startupId={startupId} boardBy="status" summary={(r) => <ExperimentSummary records={r} startupId={startupId} />} />
const money = (startupId: string | null) => <RecordList resource="finance" startupId={startupId} summary={(r) => <MoneySummary records={r} />} />
const roadmap = (startupId: string | null) => (
  <Tabbed
    label="Roadmap view"
    tabs={[
      ["timeline", "Timeline", <Timeline key="t" startupId={startupId} />],
      ["milestones", "Milestones", <RecordList key="m" resource="milestones" startupId={startupId} boardBy="horizon" />],
    ]}
  />
)

function Section({ section }: { section: string }) {
  switch (section) {
    case "portfolio":
      return <RecordList resource="startups" startupId={null} boardBy="stage" extraFilter="stage" />
    case "execution":
      return (
        <Tabbed
          label="Execution view"
          tabs={[
            ["projects", "Projects", <RecordList key="p" resource="projects" startupId={null} boardBy="status" />],
            ["tasks", "Tasks", <HqTasks key="t" startupId={null} />],
            ["timeline", "Timeline", <Timeline key="l" startupId={null} />],
          ]}
        />
      )
    case "crm":
      return crm(null)
    case "validation":
      return experiments(null)
    case "knowledge":
      return <Captures startupId={null} />
    case "decisions":
      return (
        <Tabbed
          label="Decisions or roadmaps"
          tabs={[
            ["decisions", "Decisions", <RecordList key="d" resource="decisions" startupId={null} />],
            ["roadmap", "Roadmaps", <div key="r">{roadmap(null)}</div>],
          ]}
        />
      )
    case "numbers":
      return (
        <Tabbed
          label="Metrics or money"
          tabs={[
            ["metrics", "Metrics", <RecordList key="m" resource="metrics" startupId={null} />],
            ["money", "Money", <div key="f">{money(null)}</div>],
          ]}
        />
      )
    default:
      return <Overview />
  }
}

function Workspace({ startup, section }: { startup: HqRecord; section: string }) {
  const id = startup.id
  switch (section) {
    case "projects":
      return <RecordList resource="projects" startupId={id} boardBy="status" />
    case "tasks":
      return <HqTasks startupId={id} />
    case "customers":
      return crm(id)
    case "experiments":
      return experiments(id)
    case "documents":
      return <Captures startupId={id} />
    case "decisions":
      return <RecordList resource="decisions" startupId={id} />
    case "roadmap":
      return roadmap(id)
    case "metrics":
      return <RecordList resource="metrics" startupId={id} />
    case "finance":
      return money(id)
    case "activity":
      return <History startupId={id} entity="startup" />
    default:
      return <StartupHome startup={startup} />
  }
}

function Results({ term }: { term: string }) {
  return <SearchList key={term} term={term} />
}

function SearchList({ term }: { term: string }) {
  const state = useLoad(`search:${term}`, () => hqApi.search(term))
  return (
    <Async state={state}>
      {(hits) =>
        hits.length ? (
          <HqContext.Consumer>
            {(hq) => (
              <ul className={`${card} divide-y divide-line`}>
                {hits.map((h) => (
                  <li key={`${h.entity}:${h.id}:${h.startup_id}`}>
                    <button type="button" onClick={() => openHit(hq!, h)} className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-panel-2">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{h.title}</span>
                        <span className="block truncate text-xs text-ink-3">{[hq!.startupName(h.startup_id), h.snippet].filter(Boolean).join(" · ")}</span>
                      </span>
                      <Chip>{h.entity === "interaction" ? "Conversation" : optionLabel(undefined, h.entity)}</Chip>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </HqContext.Consumer>
        ) : (
          <Empty>Nothing in Startup HQ matches “{term}”.</Empty>
        )
      }
    </Async>
  )
}

function openHit(hq: HqContextValue, h: HqSearchHit) {
  if (h.entity === "startup") return hq.go({ startup: h.id, section: "home" })
  if (h.entity === "document") return hq.go({ startup: h.startup_id, section: "documents" })
  if (h.entity === "interaction") return hq.go({ startup: h.startup_id, section: "customers" })
  if (h.entity === "task") {
    const entry = hq.planner.entries.find((e) => e.id === h.id)
    return entry ? hq.openEditor({ entry }) : hq.go({ startup: h.startup_id, section: "tasks" })
  }
  if (FOUND[h.entity]) hq.open({ key: FOUND[h.entity], id: h.id })
}
