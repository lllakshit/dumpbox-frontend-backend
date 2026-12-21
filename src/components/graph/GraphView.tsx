"use client"
import dynamic from "next/dynamic"
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { ApiFailure } from "@/lib/client/api"
import { agentsApi, type GraphData, type GraphNode } from "@/lib/client/agents"
import type { Planner } from "@/lib/client/planner"
import { Button } from "../app/ui"
import { Icon } from "../app/icons"
import type { GLink, GNode, GraphRef } from "./GraphCanvas"

const GraphCanvas = dynamic(() => import("./GraphCanvas"), { ssr: false, loading: () => <p className="p-4 text-sm text-ink-3">Loading graph…</p> })

type Notify = (text: string, tone?: "ok" | "error") => void
type NodeType = GraphNode["type"]
type Settings = {
  showTags: boolean
  showAttachments: boolean
  existingOnly: boolean
  showOrphans: boolean
  groups: Record<NodeType, { on: boolean; color: string }>
  labels: "zoom" | "always" | "hover"
  labelZoom: number
  arrows: boolean
  sizeByLinks: boolean
  center: number
  repel: number
  linkStrength: number
  linkDistance: number
}

const GROUP_NAMES: Record<NodeType, string> = {
  note: "Notes & dumps",
  tag: "Tags",
  event: "Events",
  task: "Tasks",
  brief: "Agent updates",
  attachment: "Attachments",
  ghost: "Not written yet",
}
const DEFAULTS: Settings = {
  showTags: true,
  showAttachments: true,
  existingOnly: false,
  showOrphans: true,
  groups: {
    note: { on: true, color: "#4c8df6" },
    tag: { on: true, color: "#3fb950" },
    event: { on: true, color: "#f59e0b" },
    task: { on: true, color: "#14b8a6" },
    brief: { on: true, color: "#f472b6" },
    attachment: { on: true, color: "#9ca3af" },
    ghost: { on: true, color: "#6b7280" },
  },
  labels: "zoom",
  labelZoom: 1.6,
  arrows: false,
  sizeByLinks: true,
  center: 0.08,
  repel: 60,
  linkStrength: 0.6,
  linkDistance: 40,
}
const KEY = "dumpbox.graph.settings"

function readSettings(): Settings {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<Settings> | null
    if (s && typeof s === "object") return { ...DEFAULTS, ...s, groups: { ...DEFAULTS.groups, ...(s.groups ?? {}) } }
  } catch {
    // ignore
  }
  return DEFAULTS
}

type Node = GNode & GraphNode & { degree: number }
const endId = (e: string | GNode) => (typeof e === "string" ? e : e.id)

/** Pulls every node gently towards the middle (the "center force"). */
function gravity(strength: number) {
  let nodes: Node[] = []
  const f = (alpha: number) => {
    for (const n of nodes) {
      n.vx = (n.vx ?? 0) - (n.x ?? 0) * strength * alpha
      n.vy = (n.vy ?? 0) - (n.y ?? 0) * strength * alpha
    }
  }
  f.initialize = (ns: Node[]) => {
    nodes = ns
  }
  return f
}

function Toggle({ label, on, set }: { label: string; on: boolean; set: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-2 py-1 text-sm">
      <span>{label}</span>
      <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} className="h-4 w-4 accent-[var(--accent)]" />
    </label>
  )
}

function Slider({ label, value, min, max, step, set }: { label: string; value: number; min: number; max: number; step: number; set: (v: number) => void }) {
  return (
    <label className="block py-1 text-sm">
      <span className="flex justify-between">
        <span>{label}</span>
        <span className="text-xs text-ink-3">{value}</span>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => set(Number(e.target.value))} className="w-full accent-[var(--accent)]" />
    </label>
  )
}

function Panel({ title, children, open: startOpen = true }: { title: string; children: ReactNode; open?: boolean }) {
  const [open, setOpen] = useState(startOpen)
  return (
    <section className="border-b border-line py-2">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center justify-between text-xs font-semibold uppercase tracking-wide text-ink-3">
        {title}
        <span>{open ? "−" : "+"}</span>
      </button>
      {open ? <div className="pt-1">{children}</div> : null}
    </section>
  )
}

type Props = {
  planner: Planner
  notify: Notify
  openItem: (id: string) => void
  openTag: (id: string, name: string) => void
  openEntry: (id: string) => void
  openAgents: () => void
  openCalendar: () => void
}

/** Graph: every capture, tag, task, event and agent update, and how they connect. Built by code only (no AI). */
export function GraphView({ planner, notify, openItem, openTag, openEntry, openAgents, openCalendar }: Props) {
  const [data, setData] = useState<GraphData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [settings, setSettingsState] = useState<Settings>(readSettings)
  // Open beside the graph on wide screens; on a phone it would cover the graph, so it starts closed there.
  const [drawer, setDrawer] = useState(() => typeof window === "undefined" || window.matchMedia("(min-width: 768px)").matches)
  const [query, setQuery] = useState("")
  const [hover, setHover] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [size, setSize] = useState({ w: 800, h: 600 })
  const [rev, setRev] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  const fg = useRef<GraphRef | undefined>(undefined)
  const fitted = useRef(false)
  const [ink, setInk] = useState({ text: "#888", line: "rgba(140,140,140,0.35)", bg: "#fff" })

  const setSettings = (patch: Partial<Settings>) =>
    setSettingsState((s) => {
      const next = { ...s, ...patch }
      try {
        localStorage.setItem(KEY, JSON.stringify(next))
      } catch {
        // ignore
      }
      return next
    })

  useEffect(() => {
    let live = true
    agentsApi
      .graph()
      .then((d) => {
        if (!live) return
        fitted.current = false
        setData(d)
        setError(null)
      })
      .catch((e) => live && setError(e instanceof ApiFailure ? e.message : "Could not load the graph"))
    return () => {
      live = false
    }
  }, [rev])

  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.max(200, e.contentRect.width), h: Math.max(200, e.contentRect.height) }))
    ro.observe(el)
    const css = getComputedStyle(document.documentElement)
    const v = (n: string, f: string) => css.getPropertyValue(n).trim() || f
    setInk({ text: v("--ink-2", "#888"), line: v("--line", "rgba(140,140,140,0.35)"), bg: v("--bg", "#fff") })
    return () => ro.disconnect()
  }, [])

  // One object per node for each load: the canvas keeps positions on these, so toggling a filter does not reshuffle.
  const base = useMemo(() => new Map((data?.nodes ?? []).map((n) => [n.id, { ...n, degree: 0 } as Node])), [data])

  // What is shown: groups and filters first, then links between what is left, then orphans.
  const view = useMemo(() => {
    if (!data) return { nodes: [] as Node[], links: [] as GLink[] }
    const s = settings
    const keep = (n: GraphNode) => {
      if (!s.groups[n.type]?.on) return false
      if (n.type === "tag" && !s.showTags) return false
      if (n.type === "attachment" && !s.showAttachments) return false
      if (s.existingOnly && (n.type === "ghost" || n.archived || n.done)) return false
      return true
    }
    const shown = data.nodes.filter(keep)
    const ids = new Set(shown.map((n) => n.id))
    const raw = data.links.filter((l) => ids.has(l.source) && ids.has(l.target))
    const degree = new Map<string, number>()
    for (const l of raw) {
      degree.set(l.source, (degree.get(l.source) ?? 0) + 1)
      degree.set(l.target, (degree.get(l.target) ?? 0) + 1)
    }
    const nodes: Node[] = []
    const fresh = new Map<string, Node>()
    for (const n of shown) {
      const d = degree.get(n.id) ?? 0
      if (!s.showOrphans && d === 0) continue
      const node = base.get(n.id)!
      node.degree = d
      fresh.set(n.id, node)
      nodes.push(node)
    }
    const links: GLink[] = raw.filter((l) => fresh.has(l.source) && fresh.has(l.target)).map((l) => ({ source: l.source, target: l.target, relation: l.relation }))
    return { nodes, links }
  }, [data, base, settings])

  const neighbours = useMemo(() => {
    const m = new Map<string, Set<string>>()
    for (const l of view.links) {
      const a = endId(l.source)
      const b = endId(l.target)
      if (!m.has(a)) m.set(a, new Set())
      if (!m.has(b)) m.set(b, new Set())
      m.get(a)!.add(b)
      m.get(b)!.add(a)
    }
    return m
  }, [view])

  const q = query.trim().toLowerCase()
  const hits = useMemo(() => (q ? new Set(view.nodes.filter((n) => n.label.toLowerCase().includes(q)).map((n) => n.id)) : null), [q, view])

  // Live search: centre on the first match.
  useEffect(() => {
    if (!hits?.size) return
    const first = view.nodes.find((n) => hits.has(n.id))
    if (first?.x !== undefined && first.y !== undefined) {
      fg.current?.centerAt(first.x, first.y, 600)
      fg.current?.zoom(3, 600)
    }
  }, [hits, view])

  // Forces, straight into the d3 engine.
  useEffect(() => {
    const g = fg.current
    if (!g) return
    const charge = g.d3Force("charge")
    charge?.strength?.(-settings.repel)
    const link = g.d3Force("link")
    link?.distance?.(settings.linkDistance)
    link?.strength?.(settings.linkStrength)
    g.d3Force("center", null)
    g.d3Force("gravity", gravity(settings.center) as never)
    g.d3ReheatSimulation()
  }, [settings.repel, settings.linkDistance, settings.linkStrength, settings.center, view])

  const radius = useCallback((n: Node) => 3 + (settings.sizeByLinks ? Math.sqrt(n.degree) * 1.8 : 1), [settings.sizeByLinks])
  const focus = hover ?? selected
  const lit = (id: string) => !focus || id === focus || neighbours.get(focus)?.has(id)

  const draw = useCallback(
    (raw: GNode, ctx: CanvasRenderingContext2D, scale: number) => {
      const n = raw as Node
      const r = radius(n)
      // A search decides what stands out; otherwise the hovered or selected node and its neighbours do.
      const dim = hits ? !hits.has(n.id) : !lit(n.id)
      ctx.globalAlpha = dim ? 0.15 : n.done || n.archived ? 0.55 : 1
      ctx.beginPath()
      ctx.arc(n.x ?? 0, n.y ?? 0, r, 0, 2 * Math.PI)
      ctx.fillStyle = n.type === "tag" && n.color ? n.color : settings.groups[n.type].color
      if (n.type === "ghost") {
        ctx.strokeStyle = ctx.fillStyle
        ctx.lineWidth = 1 / scale
        ctx.stroke()
      } else ctx.fill()
      if (n.id === selected) {
        ctx.strokeStyle = ink.text
        ctx.lineWidth = 2 / scale
        ctx.stroke()
      }
      const showLabel = settings.labels === "always" || (settings.labels === "zoom" && scale >= settings.labelZoom) || n.id === focus || hits?.has(n.id)
      if (showLabel && !dim) {
        const size = Math.max(10 / scale, 2)
        ctx.font = `${size}px system-ui, sans-serif`
        ctx.textAlign = "center"
        ctx.textBaseline = "top"
        ctx.fillStyle = ink.text
        ctx.fillText(n.label.length > 40 ? `${n.label.slice(0, 39)}…` : n.label, n.x ?? 0, (n.y ?? 0) + r + 1.5)
      }
      ctx.globalAlpha = 1
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [radius, hits, focus, selected, settings.labels, settings.labelZoom, settings.groups, ink, neighbours],
  )

  const node = selected ? view.nodes.find((n) => n.id === selected) ?? null : null
  const near = node ? [...(neighbours.get(node.id) ?? [])].map((id) => view.nodes.find((n) => n.id === id)).filter(Boolean).slice(0, 12) as Node[] : []
  const rawId = (id: string) => id.slice(id.indexOf(":") + 1)
  const entry = node && (node.type === "task" || node.type === "event") ? planner.all.get(rawId(node.id)) : undefined

  const counts = useMemo(() => {
    const c: Partial<Record<NodeType, number>> = {}
    for (const n of data?.nodes ?? []) c[n.type] = (c[n.type] ?? 0) + 1
    return c
  }, [data])

  return (
    <div className="flex h-full min-h-0">
      <div ref={box} className="relative min-w-0 flex-1 overflow-hidden" style={{ background: ink.bg }}>
        {error ? (
          <p className="p-4 text-sm text-danger">
            {error}{" "}
            <button className="underline" onClick={() => setRev((n) => n + 1)}>
              Try again
            </button>
          </p>
        ) : !data ? (
          <p className="p-4 text-sm text-ink-3">Loading graph…</p>
        ) : !data.nodes.length ? (
          <p className="p-4 text-sm text-ink-3">Nothing to show yet. Captures, tags, tasks and agent updates appear here. Link notes by writing [[a note title]].</p>
        ) : (
          <GraphCanvas
            graphRef={fg}
            width={size.w}
            height={size.h}
            graphData={view}
            nodeId="id"
            nodeLabel={() => ""}
            nodeCanvasObject={draw}
            nodePointerAreaPaint={(n, color, ctx) => {
              ctx.fillStyle = color
              ctx.beginPath()
              ctx.arc(n.x ?? 0, n.y ?? 0, radius(n as Node) + 2, 0, 2 * Math.PI)
              ctx.fill()
            }}
            linkColor={(l) => (focus && endId(l.source as GNode) !== focus && endId(l.target as GNode) !== focus ? "rgba(140,140,140,0.08)" : ink.line)}
            linkWidth={(l) => (focus && (endId(l.source as GNode) === focus || endId(l.target as GNode) === focus) ? 1.5 : 0.6)}
            linkDirectionalArrowLength={settings.arrows ? 3.5 : 0}
            linkDirectionalArrowRelPos={1}
            onNodeHover={(n) => setHover(n ? String(n.id) : null)}
            onNodeClick={(n) => setSelected(String(n.id))}
            onBackgroundClick={() => setSelected(null)}
            cooldownTicks={200}
            onEngineStop={() => {
              // Frame everything once after each load; later moves are the person's.
              if (fitted.current) return
              fitted.current = true
              fg.current?.zoomToFit(400, 40)
            }}
            enableNodeDrag
          />
        )}
        <div className="absolute left-3 top-3 flex gap-2">
          <input aria-label="Search the graph" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search" className="w-44 rounded-xl border border-line bg-panel px-3 py-1.5 text-sm shadow-sm" />
          <Button onClick={() => fg.current?.zoomToFit(500, 40)}>Fit</Button>
          <Button onClick={() => setRev((n) => n + 1)}>Reload</Button>
        </div>
        <button type="button" onClick={() => setDrawer(!drawer)} className="absolute right-3 top-3 rounded-xl border border-line bg-panel px-2.5 py-1.5 text-sm shadow-sm" aria-expanded={drawer}>
          <Icon.settings />
          <span className="sr-only">Graph settings</span>
        </button>
        {data?.truncated ? <p className="absolute bottom-3 left-3 rounded-lg bg-panel px-2 py-1 text-xs text-ink-3">Showing your 1,500 most recent captures.</p> : null}

        {node ? (
          <div className="absolute bottom-3 left-3 right-3 max-w-sm rounded-2xl border border-line bg-panel p-3 shadow-lg md:right-auto">
            <div className="flex items-start gap-2">
              <span className="mt-1 h-3 w-3 shrink-0 rounded-full" style={{ background: node.type === "tag" && node.color ? node.color : settings.groups[node.type].color }} />
              <div className="min-w-0 flex-1">
                <p className="font-medium">{node.label}</p>
                <p className="text-xs text-ink-3">
                  {GROUP_NAMES[node.type]}
                  {node.subtype && node.subtype !== "note" ? ` · ${node.subtype}` : ""} · {node.degree} link{node.degree === 1 ? "" : "s"}
                  {node.date ? ` · ${node.date}` : ""}
                  {node.done ? " · done" : ""}
                </p>
              </div>
              <button type="button" onClick={() => setSelected(null)} className="text-ink-3" aria-label="Close">
                <Icon.close />
              </button>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {node.type === "note" || node.type === "attachment" ? <Button onClick={() => openItem(rawId(node.id))}>Open</Button> : null}
              {node.type === "tag" ? <Button onClick={() => openTag(rawId(node.id), node.label.replace(/^#/, ""))}>Show items</Button> : null}
              {node.type === "brief" ? <Button onClick={openAgents}>Open update</Button> : null}
              {node.type === "task" || node.type === "event" ? <Button onClick={() => openEntry(rawId(node.id))}>Open</Button> : null}
              {(node.type === "task" || node.type === "event") && node.date ? <Button onClick={openCalendar}>Calendar</Button> : null}
              {node.type === "task" && entry ? (
                <Button
                  kind="primary"
                  onClick={async () => {
                    const r = await planner.update(entry, { completed: !entry.completed_at })
                    if (r) {
                      notify(r.completed_at ? "Task done" : "Task reopened")
                      setRev((n) => n + 1)
                    }
                  }}
                >
                  <Icon.check /> {entry.completed_at ? "Reopen" : "Mark done"}
                </Button>
              ) : null}
            </div>
            {near.length ? (
              <div className="mt-2 flex flex-wrap gap-1">
                {near.map((n) => (
                  <button key={n.id} type="button" onClick={() => setSelected(n.id)} className="max-w-40 truncate rounded-full border border-line px-2 py-0.5 text-xs text-ink-2 hover:text-accent">
                    {n.label}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {drawer ? (
        <aside aria-label="Graph settings" className="scroll-thin w-64 shrink-0 overflow-y-auto border-l border-line bg-panel px-3 pb-6 max-md:absolute max-md:inset-y-0 max-md:right-0 max-md:z-10 max-md:shadow-xl">
          <div className="sticky top-0 z-10 -mx-3 flex items-center justify-between border-b border-line bg-panel px-3 py-2">
            <span className="text-sm font-semibold">Graph settings</span>
            <button type="button" onClick={() => setDrawer(false)} className="rounded-lg p-1 text-ink-3 hover:bg-panel-2" aria-label="Close graph settings">
              <Icon.close />
            </button>
          </div>
          <Panel title="Filters">
            <input aria-label="Search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search nodes" className="my-1 w-full rounded-xl border border-line bg-bg px-3 py-1.5 text-sm" />
            <Toggle label="Tags" on={settings.showTags} set={(v) => setSettings({ showTags: v })} />
            <Toggle label="Attachments" on={settings.showAttachments} set={(v) => setSettings({ showAttachments: v })} />
            <Toggle label="Existing / active only" on={settings.existingOnly} set={(v) => setSettings({ existingOnly: v })} />
            <Toggle label="Orphans" on={settings.showOrphans} set={(v) => setSettings({ showOrphans: v })} />
          </Panel>
          <Panel title="Groups">
            {(Object.keys(GROUP_NAMES) as NodeType[]).map((t) => (
              <div key={t} className="flex items-center gap-2 py-1 text-sm">
                <input
                  type="color"
                  aria-label={`${GROUP_NAMES[t]} colour`}
                  value={settings.groups[t].color}
                  onChange={(e) => setSettings({ groups: { ...settings.groups, [t]: { ...settings.groups[t], color: e.target.value } } })}
                  className="h-5 w-5 cursor-pointer rounded border-0 bg-transparent p-0"
                />
                <span className="flex-1">
                  {GROUP_NAMES[t]} <span className="text-xs text-ink-3">{counts[t] ?? 0}</span>
                </span>
                <input
                  type="checkbox"
                  aria-label={`Show ${GROUP_NAMES[t]}`}
                  checked={settings.groups[t].on}
                  onChange={(e) => setSettings({ groups: { ...settings.groups, [t]: { ...settings.groups[t], on: e.target.checked } } })}
                  className="h-4 w-4 accent-[var(--accent)]"
                />
              </div>
            ))}
          </Panel>
          <Panel title="Display">
            <label className="block py-1 text-sm">
              <span>Labels</span>
              <select value={settings.labels} onChange={(e) => setSettings({ labels: e.target.value as Settings["labels"] })} className="mt-1 w-full rounded-xl border border-line bg-bg px-2 py-1 text-sm">
                <option value="zoom">When zoomed in</option>
                <option value="hover">On hover only</option>
                <option value="always">Always</option>
              </select>
            </label>
            {settings.labels === "zoom" ? <Slider label="Label zoom" value={settings.labelZoom} min={0.5} max={4} step={0.1} set={(v) => setSettings({ labelZoom: v })} /> : null}
            <Toggle label="Arrows" on={settings.arrows} set={(v) => setSettings({ arrows: v })} />
            <Toggle label="Size by links" on={settings.sizeByLinks} set={(v) => setSettings({ sizeByLinks: v })} />
          </Panel>
          <Panel title="Forces">
            <Slider label="Center force" value={settings.center} min={0} max={0.5} step={0.01} set={(v) => setSettings({ center: v })} />
            <Slider label="Repel force" value={settings.repel} min={0} max={400} step={5} set={(v) => setSettings({ repel: v })} />
            <Slider label="Link force" value={settings.linkStrength} min={0} max={1} step={0.05} set={(v) => setSettings({ linkStrength: v })} />
            <Slider label="Link distance" value={settings.linkDistance} min={5} max={200} step={5} set={(v) => setSettings({ linkDistance: v })} />
          </Panel>
          <div className="pt-3">
            <Button kind="ghost" onClick={() => setSettings(DEFAULTS)}>
              Reset settings
            </Button>
          </div>
        </aside>
      ) : null}
    </div>
  )
}

