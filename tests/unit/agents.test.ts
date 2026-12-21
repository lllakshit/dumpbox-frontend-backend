import { describe, expect, it } from "vitest"
import { describeCron, nextRun, parseCron, scheduleProblem } from "@/lib/agents/cron"
import { digestHeadline, fetchPage, runJob, type Ai, type JobRow, type Store } from "@/lib/agents/engine"
import { htmlToText, pageTitle } from "@/lib/agents/extract"
import { clip, GroqError, parseSources, validateDiff, type Diff } from "@/lib/agents/groq"
import { diffRequest, scrub, searchRequest } from "@/lib/agents/privacy"
import { isPublicWebUrl, normalizeUrl } from "@/lib/agents/urls"

describe("cron", () => {
  it("finds the next run in the agent's time zone", () => {
    // 07:00 IST = 01:30 UTC.
    expect(nextRun("0 7 * * *", "Asia/Kolkata", new Date("2026-12-21T00:00:00Z"))?.toISOString()).toBe("2026-12-21T01:30:00.000Z")
    expect(nextRun("0 7 * * *", "Asia/Kolkata", new Date("2026-12-21T01:30:00Z"))?.toISOString()).toBe("2026-12-22T01:30:00.000Z")
  })
  it("handles weekdays, lists, steps and Sunday as 0 or 7", () => {
    // 2026-12-26 is a Saturday.
    expect(nextRun("30 8 * * 1-5", "UTC", new Date("2026-12-26T00:00:00Z"))?.toISOString()).toBe("2026-12-28T08:30:00.000Z")
    expect(nextRun("0 9 * * 7", "UTC", new Date("2026-12-26T00:00:00Z"))?.toISOString()).toBe("2026-12-27T09:00:00.000Z")
    expect(nextRun("0 */6 * * *", "UTC", new Date("2026-12-26T07:00:00Z"))?.toISOString()).toBe("2026-12-26T12:00:00.000Z")
    expect([...parseCron("5,10 * * * *").minutes]).toEqual([5, 10])
  })
  it("refuses bad, never-running and too-frequent schedules", () => {
    expect(scheduleProblem("0 7 * *", "UTC")).toMatch(/5 parts/)
    expect(scheduleProblem("61 * * * *", "UTC")).toMatch(/out of range/)
    expect(scheduleProblem("0 0 31 2 *", "UTC")).toBe("This schedule never runs")
    expect(scheduleProblem("*/15 * * * *", "UTC")).toMatch(/once an hour/)
    expect(scheduleProblem("0 7 * * *", "Mars/Base")).toBe("Unknown time zone")
    expect(scheduleProblem("0 7 * * *", "Asia/Kolkata")).toBeNull()
  })
  it("describes common schedules", () => {
    expect(describeCron("0 7 * * *")).toBe("Every day at 07:00")
    expect(describeCron("30 8 * * 1-5")).toBe("Weekdays at 08:30")
    expect(describeCron("0 9 * * 1")).toBe("Every Mon at 09:00")
    expect(describeCron("0 */6 * * *")).toBe("Every 6 hours")
  })
})

describe("urls", () => {
  it("spells one page one way", () => {
    expect(normalizeUrl("https://WWW.Example.com/a/?utm_source=x&b=2&a=1#top")).toBe("https://example.com/a?a=1&b=2")
    expect(normalizeUrl("https://example.com/")).toBe("https://example.com")
    expect(normalizeUrl("javascript:alert(1)")).toBeNull()
    expect(normalizeUrl("https://user:pw@example.com")).toBeNull()
  })
  it("fetches public web pages only", () => {
    expect(isPublicWebUrl("https://startupindia.gov.in/grants")).toBe(true)
    for (const u of ["http://localhost:3000", "http://127.0.0.1", "http://10.0.0.5/x", "http://169.254.169.254/latest", "http://[::1]/", "http://intranet/", "http://printer.local", "https://example.com:8443", "file:///etc/passwd"])
      expect(isPublicWebUrl(u), u).toBe(false)
  })
})

describe("extract", () => {
  it("keeps the readable text and drops scripts, navigation and footers", () => {
    const html = `<html><head><title>Grants &amp; Funds</title><script>evil()</script></head><body><nav>Home | About</nav>
      <article><h1>Seed grant</h1><p>Apply by 15 Jan 2027.</p><ul><li>Up to ₹20 lakh</li></ul>${"<p>more text</p>".repeat(60)}</article><footer>© x</footer></body></html>`
    const text = htmlToText(html)
    expect(pageTitle(html)).toBe("Grants & Funds")
    expect(text).toContain("Apply by 15 Jan 2027.")
    expect(text).toContain("- Up to ₹20 lakh")
    expect(text).not.toMatch(/evil|Home \| About|© x/)
  })
})

describe("privacy boundary", () => {
  it("removes contact and ID numbers from the instruction", () => {
    const s = scrub("Grants for founders; mail me at me@x.dev or +91 98765 43210, PAN ABCDE1234F, card 4111 1111 1111 1111, budget 2026-2027")
    expect(s).not.toMatch(/me@x\.dev|98765|ABCDE1234F|4111/)
    expect(s).toContain("budget 2026-2027")
  })
  it("sends only the instruction, the date, the previous summary and public pages", () => {
    const req = diffRequest({ instruction: "Grants, ping a@b.co", today: "2026-12-21", previousSummary: "Known: Grant A", pages: [{ url: "https://x.dev", title: "X", text: "Grant B opens" }] })
    const payload = JSON.parse(req.user)
    expect(Object.keys(payload).sort()).toEqual(["instruction", "new_pages", "previous_summary", "today"])
    expect(Object.keys(payload.new_pages[0]).sort()).toEqual(["text", "title", "url"])
    expect(req.user).not.toContain("a@b.co")
    expect(searchRequest("Grants, call 9876543210", "2026-12-21").user).not.toContain("9876543210")
  })
})

describe("AI replies", () => {
  it("reads sources from the asked-for JSON, tool results or bare links", () => {
    expect(parseSources({ content: 'Here: {"sources":[{"url":"https://a.dev/x","title":"A","snippet":"s"}]}' })).toEqual([{ url: "https://a.dev/x", title: "A", snippet: "s" }])
    expect(parseSources({ content: "", executed_tools: [{ search_results: { results: [{ url: "https://b.dev", title: "B", content: "c" }] } }] })[0].url).toBe("https://b.dev")
    expect(parseSources({ content: "see https://c.dev/page)." })[0].url).toBe("https://c.dev/page")
  })
  it("trusts nothing in the comparison reply", () => {
    const d = validateDiff({ has_real_change: true, brief_title: "New grant", summary_md: "- B", updated_rolling_summary: "A, B", proposed_actions: [
      { kind: "event", title: "Deadline", date: "2027-01-15", time: "25:00", notes: "src" },
      { kind: "email", title: "Send" },
      { kind: "task", title: "" },
    ] })
    expect(d.proposed_actions).toEqual([{ kind: "event", title: "Deadline", date: "2027-01-15", time: "", notes: "src" }])
    expect(validateDiff({ has_real_change: true, brief_title: "", summary_md: "" }).has_real_change).toBe(false)
    expect(validateDiff("nonsense").has_real_change).toBe(false)
  })
})

function fakeStore(seenUrls: string[] = []) {
  const calls = { runs: [] as Record<string, unknown>[], briefs: [] as Record<string, unknown>[], proposals: 0, seen: [] as string[], job: [] as Record<string, unknown>[] }
  const store: Store = {
    startRun: async () => "run-1",
    finishRun: async (_id, r) => void calls.runs.push(r),
    seen: async (_j, urls) => new Set(urls.filter((u) => seenUrls.includes(u))),
    markSeen: async (_j, rows) => void calls.seen.push(...rows.map((r) => r.normalized_url)),
    saveBrief: async (b) => (calls.briefs.push(b), "brief-1"),
    saveProposals: async (_b, a) => void (calls.proposals += a.length),
    finishJob: async (_j, p) => void calls.job.push(p),
  }
  return { store, calls }
}

const job: JobRow = { id: "job-1", query_prompt: "Startup grants in India", schedule_cron: "0 7 * * *", timezone: "Asia/Kolkata", last_summary: "Known: Grant A" }
const page = (body: string) => new Response(`<html><title>T</title><body><article>${body}${" filler".repeat(80)}</article></body></html>`, { headers: { "content-type": "text/html" } })
const quietDiff: Diff = { has_real_change: false, brief_title: "", summary_md: "", updated_rolling_summary: "Known: Grant A", proposed_actions: [] }

describe("a monitor run", () => {
  const sources = [{ url: "https://a.dev/1?utm_source=x", title: "A", snippet: null }, { url: "https://b.dev/2", title: "B", snippet: null }, { url: "http://localhost/x", title: "L", snippet: null }]

  it("is quiet when every page was seen before: no AI comparison, no brief", async () => {
    const { store, calls } = fakeStore(["https://a.dev/1", "https://b.dev/2"])
    let compared = false
    const ai: Ai = { search: async () => sources, compare: async () => ((compared = true), quietDiff) }
    const r = await runJob(job, { store, ai, fetchImpl: async () => page("x") })
    expect(r.status).toBe("quiet")
    expect(compared).toBe(false)
    expect(calls.briefs).toHaveLength(0)
    expect(calls.runs[0]).toMatchObject({ status: "quiet", urls_checked: 2, urls_new: 0 })
  })

  it("is quiet when the AI finds no real change, and still remembers the pages", async () => {
    const { store, calls } = fakeStore()
    const ai: Ai = { search: async () => sources, compare: async () => quietDiff }
    const r = await runJob(job, { store, ai, fetchImpl: async () => page("Grant A again") })
    expect(r.status).toBe("quiet")
    expect(calls.briefs).toHaveLength(0)
    expect(calls.seen.sort()).toEqual(["https://a.dev/1", "https://b.dev/2"])
    expect(calls.job[0]).not.toHaveProperty("last_summary")
  })

  it("writes a brief and suggestions only on a real change, and moves the summary on", async () => {
    const { store, calls } = fakeStore()
    const ai: Ai = {
      search: async () => sources,
      compare: async (input) => {
        expect(input.previousSummary).toBe("Known: Grant A")
        expect(input.pages.map((p) => p.url)).toEqual(["https://a.dev/1", "https://b.dev/2"])
        return { has_real_change: true, brief_title: "Grant B opens", summary_md: "- Grant B [https://b.dev/2]", updated_rolling_summary: "Known: Grant A, Grant B", proposed_actions: [{ kind: "event", title: "Grant B deadline", date: "2027-01-15", time: "", notes: "" }] }
      },
    }
    const r = await runJob(job, { store, ai, fetchImpl: async () => page("Grant B opens") })
    expect(r).toMatchObject({ status: "updated", briefId: "brief-1", proposals: 1 })
    expect(calls.briefs[0]).toMatchObject({ title: "Grant B opens", run_id: "run-1" })
    expect(calls.job[0]).toMatchObject({ last_summary: "Known: Grant A, Grant B" })
    expect(calls.job[0].next_run_at).toBeTruthy()
  })

  it("logs a failure, moves to the next scheduled time and keeps no key in the message", async () => {
    const { store, calls } = fakeStore()
    const ai: Ai = { search: async () => { throw new Error("AI request failed: 401 bad key gsk_abc123") }, compare: async () => quietDiff }
    const r = await runJob(job, { store, ai })
    expect(r.status).toBe("failed")
    expect(calls.runs[0].error_message).not.toContain("gsk_abc123")
    expect(calls.job[0].next_run_at).toBeTruthy()
    expect(calls.seen).toHaveLength(0)
  })

  it("never throws on a schedule it cannot read: the run fails and the agent waits a day", async () => {
    const { store, calls } = fakeStore()
    const ai: Ai = { search: async () => sources, compare: async () => quietDiff }
    const now = new Date("2026-12-21T10:00:00Z")
    for (const bad of [{ ...job, schedule_cron: "99 * * * *" }, { ...job, timezone: "Nope/Nope" }]) {
      const r = await runJob(bad, { store, ai, now })
      expect(r.status).toBe("failed")
    }
    expect(calls.job.map((j) => j.next_run_at)).toEqual(["2026-12-22T10:00:00.000Z", "2026-12-22T10:00:00.000Z"])
  })

  it("does not mark pages seen when saving the update fails, so the next run reports it", async () => {
    const { store, calls } = fakeStore()
    store.saveBrief = async () => {
      throw new Error("save brief: value too long")
    }
    const ai: Ai = { search: async () => sources, compare: async () => ({ ...quietDiff, has_real_change: true, brief_title: "New", summary_md: "- new" }) }
    const r = await runJob(job, { store, ai, fetchImpl: async () => page("new") })
    expect(r.status).toBe("failed")
    expect(calls.seen).toHaveLength(0)
  })

  it("gives public logs only the AI error kind, never the reply text", async () => {
    const { store } = fakeStore()
    const ai: Ai = { search: async () => { throw new GroqError("AI request failed: 400 {failed_generation: secret plan}", "AI request failed: 400 tool_use_failed") }, compare: async () => quietDiff }
    const r = await runJob(job, { store, ai })
    expect(r.publicError).toBe("AI request failed: 400 tool_use_failed")
    expect(r.error).toContain("failed_generation")
  })
})

describe("byte limits", () => {
  it("trims by bytes as well as letters, so Hindi text fits the database check", () => {
    const hindi = "क".repeat(10_000)
    expect(Buffer.byteLength(clip(hindi, 12_000, 19_000))).toBeLessThanOrEqual(19_000)
    expect(clip("abc", 2)).toBe("ab")
    const d = validateDiff({ has_real_change: true, brief_title: "t", summary_md: "क".repeat(12_000), updated_rolling_summary: "😀".repeat(6000), proposed_actions: [{ kind: "task", title: "x", notes: "क".repeat(1000) }] })
    expect(Buffer.byteLength(d.summary_md)).toBeLessThanOrEqual(19_000)
    expect(Buffer.byteLength(d.updated_rolling_summary)).toBeLessThanOrEqual(19_000)
    expect(Buffer.byteLength(d.proposed_actions[0].notes)).toBeLessThanOrEqual(1000)
  })
})

describe("page fetch", () => {
  it("does not follow a redirect to a private address", async () => {
    const f = async () => new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest/meta-data" } })
    expect(await fetchPage("https://a.dev/x", f)).toBeNull()
  })
  it("skips files that are not pages", async () => {
    expect(await fetchPage("https://a.dev/x.pdf", async () => new Response("%PDF", { headers: { "content-type": "application/pdf" } }))).toBeNull()
  })
})

describe("digest headline", () => {
  it("says what is waiting", () => {
    expect(digestHeadline({ briefs: 2, proposals: 1 })).toBe("2 new updates, 1 suggestion to approve")
    expect(digestHeadline({ briefs: 0, proposals: 0 })).toBe("Nothing new from your agents")
  })
})
