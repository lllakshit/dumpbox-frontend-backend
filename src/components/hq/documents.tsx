"use client"
/**
 * Knowledge and documents: captures from DumpBox linked to a startup or one of its records. The capture itself
 * stays in DumpBox; removing it here only removes the link.
 */
import { useState } from "react"
import { api, call, uploadFile } from "@/lib/client/api"
import { failText, hqApi, useLoad } from "@/lib/client/hq"
import { itemName, LINK_CATEGORIES, optionLabel, type HqLink, type LinkedItem } from "@/lib/hq/schema"
import type { Item } from "@/lib/client/types"
import { Button, Linkified, Modal } from "../app/ui"
import { Icon } from "../app/icons"
import { Async, Chip, Empty, card, field, small, useHq } from "./parts"

export type LinkTarget = Partial<Record<"project_id" | "customer_id" | "experiment_id" | "decision_id" | "finance_id" | "entry_id", string>>

type Mode = "note" | "upload" | "link" | "existing"

/** Only web addresses are ever opened; anything else is shown as text. */
const isWeb = (url: string | null | undefined): url is string => Boolean(url && /^https?:\/\//i.test(url))

const typeOfFile = (file: File) => (file.type.startsWith("image/") ? "image" : file.type.startsWith("audio/") ? "voice" : "file")

export function Captures({ startupId, target = {}, embedded }: { startupId: string | null; target?: LinkTarget; embedded?: boolean }) {
  const hq = useHq()
  const narrow = Object.keys(target).length > 0
  const [category, setCategory] = useState("")
  const [q, setQ] = useState("")
  const [adding, setAdding] = useState(false)
  const [reading, setReading] = useState<{ title: string; body: string } | null>(null)
  const [confirm, setConfirm] = useState<string | null>(null)
  const [tagging, setTagging] = useState<{ itemId: string; text: string } | null>(null)
  const projects = useLoad(narrow ? null : `link-projects:${startupId}`, () => hqApi.list("projects", { startup_id: startupId }), hq.rev)
  const projectName = (id: string | null) => String(projects.data?.find((p) => p.id === id)?.name ?? "")
  const params = narrow ? target : { startup_id: startupId }
  const state = useLoad(`links:${JSON.stringify(params)}`, () => hqApi.links(params), hq.rev)

  const act = async (run: () => Promise<unknown>, done?: string) => {
    try {
      await run()
      if (done) hq.notify(done)
      state.reload()
    } catch (e) {
      hq.notify(failText(e), "error")
    }
  }

  async function open(item: LinkedItem) {
    if (item.type === "link" && isWeb(item.url)) {
      window.open(item.url, "_blank", "noopener,noreferrer")
      return
    }
    const file = item.files?.[0]
    if (file) {
      // Opened before the request so the browser does not treat it as a pop-up.
      const tab = window.open("about:blank", "_blank")
      if (tab) tab.opener = null
      try {
        const { view_url } = await api.fileUrls(file.id)
        if (tab) tab.location.href = view_url
        else window.location.assign(view_url)
      } catch (e) {
        tab?.close()
        hq.notify(failText(e), "error")
      }
      return
    }
    try {
      const { item: full } = await call<{ item: Item }>("GET", `/v1/items/${item.id}`)
      setReading({ title: itemName(item), body: [full.body, full.url].filter(Boolean).join("\n\n") || "Nothing written here." })
    } catch (e) {
      hq.notify(failText(e), "error")
    }
  }

  /** The capture's own DumpBox tags, so they are the same everywhere. */
  async function editTags(itemId: string) {
    try {
      const { item } = await call<{ item: Item }>("GET", `/v1/items/${itemId}`)
      setTagging({ itemId, text: item.tags.map((t) => t.name).join(", ") })
    } catch (e) {
      hq.notify(failText(e), "error")
    }
  }

  const shown = (links: HqLink[]) => links.filter((l) => (!category || l.category === category) && (!q.trim() || `${itemName(l.item)} ${l.item.body ?? ""}`.toLowerCase().includes(q.trim().toLowerCase())))
  const where = (l: HqLink) => (l.project_id ? "Project" : l.customer_id ? "Customer" : l.experiment_id ? "Experiment" : l.decision_id ? "Decision" : l.finance_id ? "Money record" : l.entry_id ? "Task" : null)

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {!embedded ? (
          <>
            <input aria-label="Filter documents" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by name" className={`${small} min-w-0 flex-1 sm:max-w-60`} />
            <select aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)} className={small}>
              <option value="">All categories</option>
              {LINK_CATEGORIES.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </>
        ) : null}
        <Button kind={adding ? "ghost" : "primary"} onClick={() => setAdding(!adding)} className="ml-auto">
          {adding ? "Close" : (
            <>
              <Icon.plus /> Add document
            </>
          )}
        </Button>
      </div>

      {adding ? <AddCapture startupId={startupId} target={target} onDone={() => { setAdding(false); state.reload() }} /> : null}

      <Async state={state}>
        {(links) =>
          shown(links).length ? (
            <ul className={`${card} divide-y divide-line`}>
              {shown(links).map((l) => (
                <li key={l.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                  <button type="button" onClick={() => open(l.item)} className="min-w-0 flex-1 basis-48 text-left">
                    <span className="block truncate text-sm font-medium hover:text-accent">{itemName(l.item)}</span>
                    <span className="block truncate text-xs text-ink-3">
                      {[optionLabel(undefined, l.item.type), !startupId ? hq.startupName(l.startup_id) : null, !narrow && where(l) ? (projectName(l.project_id) ? `on project ${projectName(l.project_id)}` : `on a ${where(l)!.toLowerCase()}`) : null].filter(Boolean).join(" · ")}
                    </span>
                  </button>
                  {l.pinned ? <Chip tone="accent">Pinned</Chip> : null}
                  <select aria-label={`Category of ${itemName(l.item)}`} value={l.category} onChange={(e) => act(() => hqApi.updateLink(l.id, { category: e.target.value }))} className="rounded-lg border border-line bg-bg px-1.5 py-1 text-xs">
                    {LINK_CATEGORIES.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                  <button type="button" onClick={() => editTags(l.item_id)} className="rounded-lg px-1.5 py-1 text-xs text-ink-3 hover:bg-panel-2">
                    Tags
                  </button>
                  <button type="button" aria-label={l.pinned ? "Unpin" : "Pin"} title={l.pinned ? "Unpin" : "Pin"} onClick={() => act(() => hqApi.updateLink(l.id, { pinned: !l.pinned }))} className={`rounded-lg p-1.5 hover:bg-panel-2 ${l.pinned ? "text-accent" : "text-ink-3"}`}>
                    <Icon.pin />
                  </button>
                  {confirm === l.id ? (
                    <span className="flex items-center gap-2 text-xs">
                      Remove from here? It stays in DumpBox.
                      <Button kind="danger" onClick={() => { setConfirm(null); act(() => hqApi.removeLink(l.id), "Removed from Startup HQ") }}>Remove</Button>
                      <Button kind="ghost" onClick={() => setConfirm(null)}>Keep</Button>
                    </span>
                  ) : (
                    <button type="button" aria-label="Remove from here" title="Remove from here" onClick={() => setConfirm(l.id)} className="rounded-lg p-1.5 text-ink-3 hover:bg-panel-2 hover:text-danger">
                      <Icon.close />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <Empty>{links.length ? "Nothing matches that filter." : "No documents yet. Add a note, upload a file, save a web link or attach something you already captured."}</Empty>
          )
        }
      </Async>

      {tagging ? (
        <Modal title="Tags" onClose={() => setTagging(null)}>
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault()
              const tags = [...new Set(tagging.text.split(",").map((t) => t.trim()).filter(Boolean))]
              void act(() => api.setTags(tagging.itemId, tags), "Tags saved").then(() => setTagging(null))
            }}
          >
            <input aria-label="Tags, separated by commas" autoFocus value={tagging.text} onChange={(e) => setTagging({ ...tagging, text: e.target.value })} placeholder="Comma separated" className={field} />
            <Button type="submit" kind="primary">Save tags</Button>
          </form>
        </Modal>
      ) : null}
      {reading ? (
        <Modal title={reading.title} onClose={() => setReading(null)} wide>
          <p className="whitespace-pre-wrap break-words text-sm">
            <Linkified text={reading.body} />
          </p>
        </Modal>
      ) : null}
    </div>
  )
}

function AddCapture({ startupId, target, onDone }: { startupId: string | null; target: LinkTarget; onDone: () => void }) {
  const hq = useHq()
  const [mode, setMode] = useState<Mode>("note")
  const [category, setCategory] = useState("note")
  const [chosen, setChosen] = useState(startupId ?? (hq.startups.length === 1 ? hq.startups[0].id : ""))
  const [title, setTitle] = useState("")
  const [body, setBody] = useState("")
  const [url, setUrl] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const narrow = Object.keys(target).length > 0
  const to = narrow ? target : { startup_id: startupId ?? chosen }

  const attach = (itemId: string) => hqApi.addLink({ ...to, item_id: itemId, category })

  async function run(work: () => Promise<void>) {
    if (!narrow && !(startupId ?? chosen)) {
      setError("Choose a startup")
      return
    }
    setBusy(true)
    setError(null)
    try {
      await work()
      hq.notify("Added")
      onDone()
    } catch (e) {
      setError(failText(e))
    } finally {
      setBusy(false)
    }
  }

  const saveNote = () =>
    run(async () => {
      const id = crypto.randomUUID()
      await api.createItem({ id, type: "note", title: title.trim() || null, body: body.trim() || null, source: "web" })
      await attach(id)
    })
  const saveLink = () =>
    run(async () => {
      const id = crypto.randomUUID()
      await api.createItem({ id, type: "link", title: title.trim() || null, url: url.trim(), source: "web" })
      await attach(id)
    })
  const upload = (files: File[]) =>
    run(async () => {
      for (const file of files) {
        const id = crypto.randomUUID()
        await api.createItem({ id, type: typeOfFile(file), title: null, source: "web" })
        await uploadFile(id, file)
        await attach(id)
      }
    })

  return (
    <div className={`${card} space-y-3 p-3`}>
      <div className="flex flex-wrap gap-2">
        {(
          [
            ["note", "New note"],
            ["upload", "Upload file"],
            ["link", "Web link"],
            ["existing", "From DumpBox"],
          ] as [Mode, string][]
        ).map(([m, name]) => (
          <Button key={m} kind={mode === m ? "primary" : "secondary"} onClick={() => { setMode(m); setError(null) }}>
            {name}
          </Button>
        ))}
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {!startupId && !narrow ? (
          <select aria-label="Startup" value={chosen} onChange={(e) => setChosen(e.target.value)} className={field}>
            <option value="">Choose a startup</option>
            {hq.startups.map((s) => (
              <option key={s.id} value={s.id}>
                {String(s.name)}
              </option>
            ))}
          </select>
        ) : null}
        <select aria-label="Category for what you add" value={category} onChange={(e) => setCategory(e.target.value)} className={field}>
          {LINK_CATEGORIES.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </div>

      {mode === "note" ? (
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (title.trim() || body.trim()) saveNote(); else setError("Write something first") }}>
          <input aria-label="Note title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title" maxLength={500} className={field} />
          <textarea aria-label="Note text" value={body} onChange={(e) => setBody(e.target.value)} rows={5} maxLength={100000} placeholder="Write the note" className={field} />
          <Button type="submit" kind="primary" disabled={busy}>Save note</Button>
        </form>
      ) : mode === "link" ? (
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); saveLink() }}>
          <input aria-label="Web address" type="url" required value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" className={field} />
          <input aria-label="Link title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title (optional)" maxLength={500} className={field} />
          <Button type="submit" kind="primary" disabled={busy}>Save link</Button>
        </form>
      ) : mode === "upload" ? (
        <label className="block text-sm text-ink-2">
          <span className="mb-1 block">{busy ? "Uploading…" : "Choose one or more files"}</span>
          <input type="file" multiple disabled={busy} onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ""; if (files.length) upload(files) }} className="text-sm" />
        </label>
      ) : (
        <ExistingPicker busy={busy} onPick={(item) => run(async () => { await attach(item.id) })} />
      )}
      {error ? <p className="text-sm text-danger" role="alert">{error}</p> : null}
    </div>
  )
}

function ExistingPicker({ onPick, busy }: { onPick: (item: Item) => void; busy: boolean }) {
  const [q, setQ] = useState("")
  const [term, setTerm] = useState("")
  const state = useLoad(`pick:${term}`, async () =>
    term ? (await api.search(new URLSearchParams({ q: term }))).results.map((r) => r.item) : (await api.listItems("view=feed")).items,
  )
  return (
    <div className="space-y-2">
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setTerm(q.trim()) }}>
        <input aria-label="Search your captures" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your captures" maxLength={200} className={field} />
        <Button type="submit">Search</Button>
      </form>
      <Async state={state}>
        {(items) =>
          items.length ? (
            <ul className="max-h-60 divide-y divide-line overflow-y-auto rounded-xl border border-line">
              {items.slice(0, 40).map((i) => (
                <li key={i.id} className="flex items-center gap-2 px-3 py-1.5">
                  <span className="min-w-0 flex-1 truncate text-sm">{itemName({ ...i, link_title: i.link?.title ?? null, files: i.files ?? [] })}</span>
                  <Chip>{optionLabel(undefined, i.type)}</Chip>
                  <Button disabled={busy} onClick={() => onPick(i)}>Attach</Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-ink-3">No captures found.</p>
          )
        }
      </Async>
    </div>
  )
}
