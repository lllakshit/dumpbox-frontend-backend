/**
 * One monitor run: search → drop pages already seen → read the new ones → ask the AI whether anything really
 * changed → write a brief and proposals only if it did. A quiet day writes no brief and sends no notification.
 * Storage and AI are passed in, so the run is tested without a database or network.
 */
import { Agent, fetch as undiciFetch } from "undici"
import { safeLookup } from "../safe-lookup.ts"
import { localParts, nextRun } from "./cron.ts"
import { htmlToText, pageTitle } from "./extract.ts"
import { GroqError, type Diff, type Fetch, type ProposedAction, type Source } from "./groq.ts"
import type { PageForAi } from "./privacy.ts"
import { isPublicWebUrl, normalizeUrl } from "./urls.ts"

export const MAX_SOURCES = 15
export const MAX_NEW_PAGES = 6
const PAGE_BYTES = 1_500_000
const MIN_TEXT = 200

export type JobRow = { id: string; query_prompt: string; schedule_cron: string; timezone: string; last_summary: string | null }
export type RunStatus = "quiet" | "updated" | "failed"
/** `error` is private (saved on the run, owner-only); `publicError` is safe to print in public CI logs. */
export type RunResult = { status: RunStatus; urlsChecked: number; urlsNew: number; briefId: string | null; proposals: number; error: string | null; publicError: string | null }

export type Store = {
  startRun(jobId: string): Promise<string>
  finishRun(runId: string, r: { status: RunStatus; urls_checked: number; urls_new: number; delta_detected: boolean; error_message: string | null }): Promise<void>
  seen(jobId: string, urls: string[]): Promise<Set<string>>
  markSeen(jobId: string, rows: { normalized_url: string; title: string | null }[]): Promise<void>
  saveBrief(b: { job_id: string; run_id: string; title: string; summary_md: string; sources: { url: string; title: string | null }[] }): Promise<string>
  saveProposals(briefId: string, actions: ProposedAction[]): Promise<void>
  finishJob(jobId: string, patch: { last_summary?: string; last_run_at: string; next_run_at: string | null }): Promise<void>
}

export type Ai = {
  search(instruction: string, today: string): Promise<Source[]>
  compare(input: { instruction: string; today: string; previousSummary: string | null; pages: PageForAi[] }): Promise<Diff>
}

export function todayIn(tz: string, now: Date) {
  const p = localParts(now, tz)
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`
}

/**
 * Page fetches resolve DNS through `safeLookup`, so a public-looking name that points at a private, loopback or
 * metadata address is refused at connect time (the address checked is the address used: no rebinding gap).
 */
const pageAgent = new Agent({ connect: { lookup: safeLookup, timeout: 10_000 } })
export const safePageFetch: Fetch = ((url: string | URL | Request, init?: RequestInit) =>
  undiciFetch(url as string, { ...(init as object), dispatcher: pageAgent })) as unknown as Fetch

/** Reads a public page as text. Follows up to 3 redirects, each checked; HTML or plain text only; size-capped. */
export async function fetchPage(url: string, fetchImpl: Fetch = safePageFetch): Promise<{ title: string | null; text: string } | null> {
  let current = url
  for (let hop = 0; hop < 4; hop++) {
    if (!isPublicWebUrl(current)) return null
    const res = await fetchImpl(current, {
      redirect: "manual",
      headers: { "User-Agent": "DumpBoxAgent/1.0 (+personal monitor)", Accept: "text/html,text/plain;q=0.9" },
      signal: AbortSignal.timeout(15_000),
    })
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get("location")
      if (!next) return null
      current = new URL(next, current).toString()
      continue
    }
    if (!res.ok || !res.body) return null
    const type = res.headers.get("content-type") ?? ""
    if (!/text\/html|text\/plain|application\/xhtml/i.test(type)) return null
    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    while (size < PAGE_BYTES) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value)
      size += value.byteLength
    }
    await reader.cancel().catch(() => undefined)
    const raw = new TextDecoder().decode(Buffer.concat(chunks.map((c) => Buffer.from(c))))
    return /text\/plain/i.test(type) ? { title: null, text: raw.slice(0, 12_000) } : { title: pageTitle(raw), text: htmlToText(raw) }
  }
  return null
}

function plainError(e: unknown) {
  const msg = e instanceof Error ? e.message : String(e)
  // Never keep anything that looks like a key in the run log.
  return msg.replace(/(gsk|sb_secret|sbp|ghp|vcp)_[A-Za-z0-9_-]+/g, "[key]").slice(0, 900)
}

export async function runJob(
  job: JobRow,
  deps: { store: Store; ai: Ai; fetchImpl?: Fetch; now?: Date },
): Promise<RunResult> {
  const now = deps.now ?? new Date()
  let runId: string | null = null
  let checked = 0
  let fresh: { url: string; source: Source }[] = []
  // If the schedule cannot be read (bad cron or zone written past the API), try again in a day instead of every pass.
  let next: string | null = new Date(now.getTime() + 24 * 3600_000).toISOString()
  try {
    next = nextRun(job.schedule_cron, job.timezone, now)?.toISOString() ?? null
    const today = todayIn(job.timezone, now)
    const run = await deps.store.startRun(job.id)
    runId = run
    const sources = await deps.ai.search(job.query_prompt, today)
    const unique = new Map<string, Source>()
    for (const s of sources) {
      const n = normalizeUrl(s.url)
      if (n && isPublicWebUrl(n) && !unique.has(n)) unique.set(n, s)
      if (unique.size >= MAX_SOURCES) break
    }
    checked = unique.size
    const seen = await deps.store.seen(job.id, [...unique.keys()])
    fresh = [...unique].filter(([u]) => !seen.has(u)).slice(0, MAX_NEW_PAGES).map(([url, source]) => ({ url, source }))

    if (!fresh.length) {
      await deps.store.finishRun(run, { status: "quiet", urls_checked: checked, urls_new: 0, delta_detected: false, error_message: null })
      await deps.store.finishJob(job.id, { last_run_at: now.toISOString(), next_run_at: next })
      return { status: "quiet", urlsChecked: checked, urlsNew: 0, briefId: null, proposals: 0, error: null, publicError: null }
    }

    const pages: PageForAi[] = []
    await Promise.all(
      fresh.map(async ({ url, source }) => {
        const page = await fetchPage(url, deps.fetchImpl).catch(() => null)
        const text = page && page.text.length >= MIN_TEXT ? page.text : (source.snippet ?? "")
        if (text.trim()) pages.push({ url, title: page?.title ?? source.title, text })
      }),
    )
    pages.sort((a, b) => fresh.findIndex((f) => f.url === a.url) - fresh.findIndex((f) => f.url === b.url))

    const diff = pages.length
      ? await deps.ai.compare({ instruction: job.query_prompt, today, previousSummary: job.last_summary, pages })
      : null
    // Pages count as seen only once whatever they produced is saved, so a failed save is retried next run.
    const markSeen = () =>
      deps.store.markSeen(
        job.id,
        fresh.map(({ url, source }) => ({ normalized_url: url, title: (pages.find((p) => p.url === url)?.title ?? source.title)?.slice(0, 500) ?? null })),
      )

    if (!diff || !diff.has_real_change) {
      await markSeen()
      await deps.store.finishRun(run, { status: "quiet", urls_checked: checked, urls_new: fresh.length, delta_detected: false, error_message: null })
      await deps.store.finishJob(job.id, { last_run_at: now.toISOString(), next_run_at: next })
      return { status: "quiet", urlsChecked: checked, urlsNew: fresh.length, briefId: null, proposals: 0, error: null, publicError: null }
    }

    const briefId = await deps.store.saveBrief({
      job_id: job.id,
      run_id: run,
      title: diff.brief_title,
      summary_md: diff.summary_md,
      sources: pages.map((p) => ({ url: p.url, title: p.title })).slice(0, 20),
    })
    if (diff.proposed_actions.length) await deps.store.saveProposals(briefId, diff.proposed_actions)
    await markSeen()
    await deps.store.finishRun(run, { status: "updated", urls_checked: checked, urls_new: fresh.length, delta_detected: true, error_message: null })
    await deps.store.finishJob(job.id, { last_summary: diff.updated_rolling_summary || job.last_summary || "", last_run_at: now.toISOString(), next_run_at: next })
    return { status: "updated", urlsChecked: checked, urlsNew: fresh.length, briefId, proposals: diff.proposed_actions.length, error: null, publicError: null }
  } catch (e) {
    const error = plainError(e)
    const publicError = e instanceof GroqError ? e.publicReason : e instanceof Error ? e.name : "Error"
    // Recording the failure must not fail the batch: each step is tried on its own.
    if (runId)
      await deps.store
        .finishRun(runId, { status: "failed", urls_checked: checked, urls_new: fresh.length, delta_detected: false, error_message: error })
        .catch(() => undefined)
    // Move on to the next scheduled time, so a failing agent does not retry every half hour.
    await deps.store.finishJob(job.id, { last_run_at: now.toISOString(), next_run_at: next }).catch(() => undefined)
    return { status: "failed", urlsChecked: checked, urlsNew: fresh.length, briefId: null, proposals: 0, error, publicError }
  }
}

/** The one line the morning digest leads with. */
export function digestHeadline(c: { briefs: number; proposals: number }): string {
  const parts: string[] = []
  if (c.briefs) parts.push(`${c.briefs} new update${c.briefs === 1 ? "" : "s"}`)
  if (c.proposals) parts.push(`${c.proposals} suggestion${c.proposals === 1 ? "" : "s"} to approve`)
  return parts.length ? parts.join(", ") : "Nothing new from your agents"
}
