/** Groq chat calls for agents: find sources (browser search), then compare them (strict JSON). */
import { DIFF_SCHEMA, diffRequest, searchRequest, type PageForAi } from "./privacy.ts"

export const SEARCH_MODEL = "openai/gpt-oss-120b"
export const DIFF_MODEL = "openai/gpt-oss-120b"
const ENDPOINT = "https://api.groq.com/openai/v1/chat/completions"

export type Fetch = typeof fetch
export type Source = { url: string; title: string | null; snippet: string | null }
export type ProposedAction = { kind: "task" | "event"; title: string; date: string; time: string; notes: string }
export type Diff = {
  has_real_change: boolean
  brief_title: string
  summary_md: string
  updated_rolling_summary: string
  proposed_actions: ProposedAction[]
}

/** `publicReason` is safe for public CI logs (status and error code only); `message` may quote the reply and stays private. */
export class GroqError extends Error {
  readonly publicReason: string
  constructor(message: string, publicReason = "AI request failed") {
    super(message)
    this.publicReason = publicReason
  }
}

/** Trims to a character limit and a byte limit (database checks count bytes; Hindi text is 3 bytes a letter). */
export function clip(s: string, maxChars: number, maxBytes = maxChars * 4): string {
  let out = s.slice(0, maxChars)
  while (Buffer.byteLength(out, "utf8") > maxBytes) out = out.slice(0, Math.floor(out.length * 0.9))
  return out
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function chat(apiKey: string, body: Record<string, unknown>, fetchImpl: Fetch): Promise<Record<string, unknown>> {
  let last = ""
  let reason = "AI request failed"
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetchImpl(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(120_000),
    })
    if (res.ok) return (await res.json()) as Record<string, unknown>
    // The error text never contains the key; keep a short piece for the run log.
    const errText = await res.text()
    last = `${res.status} ${errText.slice(0, 200)}`
    let code = ""
    try {
      const c = (JSON.parse(errText) as { error?: { code?: unknown } }).error?.code
      if (typeof c === "string" && /^[a-z_]{1,40}$/.test(c)) code = ` ${c}`
    } catch {
      // not JSON
    }
    reason = `AI request failed: ${res.status}${code}`
    if (res.status !== 429 && res.status < 500) break
    const wait = Number(res.headers.get("retry-after"))
    await sleep(Number.isFinite(wait) && wait > 0 ? Math.min(wait, 30) * 1000 : 2000 * (attempt + 1))
  }
  throw new GroqError(`AI request failed: ${last}`, reason)
}

function messageOf(r: Record<string, unknown>) {
  const choice = (r.choices as { message?: Record<string, unknown> }[] | undefined)?.[0]
  return choice?.message ?? {}
}

/** Pulls {url,title,snippet} out of a browser-search reply: the JSON it was asked for, the tool results, or bare links. */
export function parseSources(message: Record<string, unknown>): Source[] {
  const found = new Map<string, Source>()
  const add = (url: unknown, title?: unknown, snippet?: unknown) => {
    if (typeof url !== "string" || !/^https?:\/\//i.test(url)) return
    const clean = url.replace(/[)\]}>.,;'"]+$/, "")
    if (!found.has(clean)) found.set(clean, { url: clean, title: typeof title === "string" ? title.slice(0, 500) : null, snippet: typeof snippet === "string" ? snippet.slice(0, 1000) : null })
  }
  const content = typeof message.content === "string" ? message.content : ""
  const json = content.match(/\{[\s\S]*"sources"[\s\S]*\}/)?.[0]
  if (json) {
    try {
      for (const s of (JSON.parse(json) as { sources?: unknown[] }).sources ?? []) {
        const o = s as Record<string, unknown>
        add(o.url, o.title, o.snippet)
      }
    } catch {
      // fall through to the other shapes
    }
  }
  for (const tool of (message.executed_tools as Record<string, unknown>[] | undefined) ?? []) {
    const results = (tool.search_results as { results?: unknown[] } | undefined)?.results ?? []
    for (const r of results) {
      const o = r as Record<string, unknown>
      add(o.url, o.title, o.content)
    }
    if (typeof tool.output === "string") for (const m of tool.output.matchAll(/https?:\/\/[^\s"'<>)\]]+/g)) add(m[0])
  }
  if (!found.size) for (const m of content.matchAll(/https?:\/\/[^\s"'<>)\]]+/g)) add(m[0])
  return [...found.values()].slice(0, 15)
}

export async function searchSources(apiKey: string, instruction: string, today: string, fetchImpl: Fetch = fetch): Promise<Source[]> {
  const req = searchRequest(instruction, today)
  const r = await chat(
    apiKey,
    {
      model: SEARCH_MODEL,
      messages: [
        { role: "system", content: req.system },
        { role: "user", content: req.user },
      ],
      tools: [{ type: "browser_search" }],
      tool_choice: "required",
      reasoning_effort: "low",
      temperature: 0.3,
      max_completion_tokens: 4096,
    },
    fetchImpl,
  )
  return parseSources(messageOf(r))
}

const DATE = /^\d{4}-\d{2}-\d{2}$/
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

/** Checks the model's reply against the contract; anything off is dropped or trimmed, never trusted as-is. */
export function validateDiff(raw: unknown): Diff {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>
  const text = (v: unknown, max: number, maxBytes?: number) => (typeof v === "string" ? clip(v.trim(), max, maxBytes) : "")
  const actions = Array.isArray(o.proposed_actions) ? o.proposed_actions : []
  const diff: Diff = {
    has_real_change: o.has_real_change === true,
    brief_title: text(o.brief_title, 200),
    summary_md: text(o.summary_md, 12_000, 19_000),
    updated_rolling_summary: text(o.updated_rolling_summary, 6000, 19_000),
    proposed_actions: actions
      .map((a) => a as Record<string, unknown>)
      .filter((a) => (a.kind === "task" || a.kind === "event") && text(a.title, 300))
      .slice(0, 3)
      .map((a) => ({
        kind: a.kind as "task" | "event",
        title: text(a.title, 300),
        date: DATE.test(text(a.date, 10)) ? text(a.date, 10) : "",
        time: TIME.test(text(a.time, 5)) ? text(a.time, 5) : "",
        notes: text(a.notes, 1000, 1000),
      })),
  }
  if (diff.has_real_change && (!diff.brief_title || !diff.summary_md)) diff.has_real_change = false
  return diff
}

export async function compareFindings(
  apiKey: string,
  input: { instruction: string; today: string; previousSummary: string | null; pages: PageForAi[] },
  fetchImpl: Fetch = fetch,
): Promise<Diff> {
  const req = diffRequest(input)
  const r = await chat(
    apiKey,
    {
      model: DIFF_MODEL,
      messages: [
        { role: "system", content: req.system },
        { role: "user", content: req.user },
      ],
      response_format: { type: "json_schema", json_schema: { name: "monitor_diff", strict: true, schema: DIFF_SCHEMA } },
      reasoning_effort: "medium",
      temperature: 0.2,
      max_completion_tokens: 8192,
    },
    fetchImpl,
  )
  const content = messageOf(r).content
  try {
    return validateDiff(JSON.parse(typeof content === "string" ? content : "{}"))
  } catch {
    throw new GroqError("AI reply was not valid JSON")
  }
}
