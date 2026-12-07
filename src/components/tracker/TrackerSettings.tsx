"use client"
import { useEffect, useState } from "react"
import { ago, trackerApi, type SyncKey } from "@/lib/client/tracker"
import { fillTrackerScript, sheetIdFrom } from "@/lib/tracker/script"
import { Button } from "../app/ui"

const SCRIPT_PATH = "/dumpbox-tracker.gs"
const SHEET_KEY = "dumpbox.tracker.sheet"

async function filledScript(key: string, apiUrl: string, sheet: string) {
  const res = await fetch(SCRIPT_PATH, { cache: "no-store" })
  if (!res.ok) throw new Error("Could not load the script")
  // No link: the script uses the sheet it is pasted into (Extensions → Apps Script).
  const id = sheet.trim() ? sheetIdFrom(sheet) : undefined
  if (id === null) throw new Error("That sheet link does not look right. Paste the link from the browser address bar.")
  return fillTrackerScript(await res.text(), key, apiUrl, id)
}

function readSheet() {
  try {
    return localStorage.getItem(SHEET_KEY) ?? ""
  } catch {
    return ""
  }
}

/** Settings → Applications: sync keys for the Google Sheet script and how to set it up. */
export function TrackerSettings({ notify }: { notify: (text: string, tone?: "ok" | "error") => void }) {
  const [keys, setKeys] = useState<SyncKey[] | null>(null)
  const [fresh, setFresh] = useState<{ key: string; api_url: string } | null>(null)
  const [label, setLabel] = useState("Job search sheet")
  const [sheet, setSheetState] = useState(readSheet)
  const [busy, setBusy] = useState(false)
  const setSheet = (v: string) => {
    setSheetState(v)
    try {
      localStorage.setItem(SHEET_KEY, v)
    } catch {
      // private window
    }
  }
  const load = () =>
    trackerApi
      .keys()
      .then((r) => setKeys(r.keys))
      .catch(() => setKeys([]))
  useEffect(() => {
    load()
  }, [])

  const make = async () => {
    setBusy(true)
    try {
      const r = await trackerApi.createKey(label.trim() || "Job search sheet")
      setFresh({ key: r.key, api_url: r.api_url })
      await load()
    } catch {
      notify("Could not make the key", "error")
    } finally {
      setBusy(false)
    }
  }
  const off = async (k: SyncKey) => {
    if (!window.confirm(`Turn off “${k.label}”? The sheet stops syncing with DumpBox until you set up a new key. Rows already here and in the sheet stay.`)) return
    setBusy(true)
    try {
      await trackerApi.deleteKey(k.id)
      notify("Key turned off", "ok")
      await load()
    } catch {
      notify("Could not turn it off", "error")
    } finally {
      setBusy(false)
    }
  }
  const copy = async () => {
    if (!fresh) return
    try {
      await navigator.clipboard.writeText(await filledScript(fresh.key, fresh.api_url, sheet))
      notify("Script copied with your key and sheet in it", "ok")
    } catch (e) {
      notify(e instanceof Error ? e.message : "Could not copy. Use Download instead.", "error")
    }
  }
  const download = async () => {
    if (!fresh) return
    try {
      const blob = new Blob([await filledScript(fresh.key, fresh.api_url, sheet)], { type: "text/plain" })
      const a = document.createElement("a")
      a.href = URL.createObjectURL(blob)
      a.download = "dumpbox-tracker.gs"
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 1000)
    } catch (e) {
      notify(e instanceof Error ? e.message : "Could not download the script", "error")
    }
  }

  return (
    <section id="tracker-settings" className="mx-auto w-full max-w-2xl space-y-4 px-3 pb-10 md:px-6">
      <h2 className="border-t border-line pt-6 text-base font-semibold">Applications (Google Sheet)</h2>
      <p className="text-sm text-ink-2">
        A script inside your job-search sheet keeps it and Applications in step: a row you edit in the sheet arrives here at once, and what you add or change
        here is written into the right tab within a few minutes. The Dashboard tab, headers, formulas and dropdowns are never touched.
      </p>
      <ol className="list-decimal space-y-1 pl-5 text-sm text-ink-2">
        <li>Check the sheet link below, make a sync key, then press <b>Copy script</b>.</li>
        <li>
          Open the sheet → <b>Extensions → Apps Script</b>, replace everything in <code>Code.gs</code> with the script, and save.
        </li>
        <li>
          Choose <code>installTriggers</code> → <b>Run</b> and allow access (it is your own script: Advanced → Go to project). It also brings every row in
          now.
        </li>
      </ol>

      <div className="rounded-xl border border-line p-3 text-sm">
        <label htmlFor="tracker-sheet" className="font-medium">
          Sheet link <span className="font-normal text-ink-3">(optional: without it the script uses the sheet you paste it into)</span>
        </label>
        <input id="tracker-sheet" placeholder="https://docs.google.com/spreadsheets/d/…" value={sheet} onChange={(e) => setSheet(e.target.value)} className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-1.5 font-mono text-xs" />
        {sheet && !sheetIdFrom(sheet) ? <p className="mt-1 text-xs text-danger">That does not look like a Google Sheet link.</p> : null}
        <a href={sheetIdFrom(sheet) ? `https://docs.google.com/spreadsheets/d/${sheetIdFrom(sheet)}/edit` : "https://docs.google.com/spreadsheets/"} target="_blank" rel="noopener noreferrer" className="mt-1 inline-block text-xs text-accent underline">
          Open the sheet
        </a>
      </div>

      <div className="rounded-xl border border-line p-3 text-sm">
        <p className="font-medium">Sync keys</p>
        <p className="mt-1 text-ink-2">A key can only read and write your Applications rows. Turn off any you no longer use.</p>
        {keys?.length ? (
          <ul className="mt-2 divide-y divide-line rounded-xl border border-line">
            {keys.map((k) => (
              <li key={k.id} className="flex items-center gap-2 px-3 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{k.label}</span>
                  <span className="block text-xs text-ink-3">
                    Made {k.created_at.slice(0, 10)} · sheet sent {ago(k.last_push_at ?? null)} · fetched {ago(k.last_pull_at ?? null)}
                  </span>
                </span>
                <Button kind="ghost" onClick={() => off(k)} disabled={busy}>
                  Turn off
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-xs text-ink-3">{keys ? "None yet." : "Loading…"}</p>
        )}
        {fresh ? (
          <div className="mt-3 rounded-xl bg-accent-soft p-3">
            <p className="text-xs font-medium">New key (shown only once)</p>
            <label htmlFor="tracker-key" className="sr-only">
              Sync key
            </label>
            <input id="tracker-key" readOnly value={fresh.key} onFocus={(e) => e.target.select()} className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-1.5 font-mono text-xs" />
            <div className="mt-2 flex flex-wrap gap-2">
              <Button kind="primary" onClick={copy}>
                Copy script
              </Button>
              <Button onClick={download}>Download script</Button>
            </div>
          </div>
        ) : null}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <label htmlFor="tracker-key-label" className="sr-only">
            Used by
          </label>
          <input id="tracker-key-label" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} className="min-w-0 flex-1 rounded-xl border border-line bg-bg px-3 py-1.5 text-sm" />
          <Button onClick={make} disabled={busy}>
            Make sync key
          </Button>
        </div>
      </div>
    </section>
  )
}
