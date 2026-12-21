/**
 * End-to-end tests for /v1/agents and /v1/graph. Same setup as api.test.ts (running app + local Supabase).
 * The runner's writes (briefs, suggestions) are made here with the secret key, the way the GitHub runner makes them.
 */
import { randomUUID } from "node:crypto"
import { createClient } from "@supabase/supabase-js"
import { beforeAll, describe, expect, it } from "vitest"

const BASE = process.env.API_BASE ?? "http://localhost:3000"
const SB_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321"
const PUB = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? ""
const SECRET = process.env.SUPABASE_SECRET_KEY ?? ""
const admin = createClient(SB_URL, SECRET, { auth: { persistSession: false } })

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

async function makeUser() {
  const email = `ag-${randomUUID()}@test.dev`
  const password = `pw-${randomUUID()}`
  const { error } = await admin.auth.admin.createUser({ email, password, email_confirm: true })
  if (error) throw error
  const anon = createClient(SB_URL, PUB, { auth: { persistSession: false } })
  const { data, error: e2 } = await anon.auth.signInWithPassword({ email, password })
  if (e2 || !data.session) throw e2 ?? new Error("no session")
  return data.session.access_token
}

function api(token: string) {
  return async (method: string, path: string, body?: unknown): Promise<{ status: number; json: Json }> => {
    const res = await fetch(BASE + path, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
    const text = await res.text()
    return { status: res.status, json: text ? JSON.parse(text) : {} }
  }
}

let A: ReturnType<typeof api>
let B: ReturnType<typeof api>
let tokenA = ""
let jobId = ""
let briefId = ""
let eventProposal = ""
let taskProposal = ""

beforeAll(async () => {
  const [a, b] = await Promise.all([makeUser(), makeUser()])
  tokenA = a
  A = api(a)
  B = api(b)
})

describe("agents", () => {
  it("creates an agent with a next run, and refuses schedules that run too often", async () => {
    const r = await A("POST", "/v1/agents/jobs", { name: "Grants", query_prompt: "New startup grants in India" })
    expect(r.status).toBe(201)
    expect(r.json.job).toMatchObject({ schedule_cron: "0 7 * * *", timezone: "Asia/Kolkata", is_active: true, version: 1 })
    expect(new Date(r.json.job.next_run_at).getTime()).toBeGreaterThan(Date.now())
    jobId = r.json.job.id
    const bad = await A("POST", "/v1/agents/jobs", { name: "Spam", query_prompt: "anything", schedule_cron: "*/5 * * * *" })
    expect(bad.status).toBe(400)
    expect(bad.json.error.message).toMatch(/once an hour/)
    expect((await A("POST", "/v1/agents/jobs", { name: "x", query_prompt: "abc", timezone: "Mars/Base" })).status).toBe(400)
  })

  it("edits with a version check, pauses, and only runs now when on", async () => {
    const r = await A("PATCH", `/v1/agents/jobs/${jobId}`, { query_prompt: "Startup grants in India, deadlines first", version: 1 })
    expect(r.status).toBe(200)
    expect(r.json.job.version).toBe(2)
    expect((await A("PATCH", `/v1/agents/jobs/${jobId}`, { name: "Old", version: 1 })).status).toBe(409)
    await A("PATCH", `/v1/agents/jobs/${jobId}`, { is_active: false })
    expect((await A("POST", `/v1/agents/jobs/${jobId}/run`)).status).toBe(400)
    await A("PATCH", `/v1/agents/jobs/${jobId}`, { is_active: true })
    const run = await A("POST", `/v1/agents/jobs/${jobId}/run`)
    expect(run.status).toBe(202)
    const again = await A("POST", `/v1/agents/jobs/${jobId}/run`)
    expect(again.json.job.run_requested_at).toBe(run.json.job.run_requested_at)
  })

  it("runs now at most once an hour, and the runner's columns are not the person's to write", async () => {
    const other = await A("POST", "/v1/agents/jobs", { name: "Hourly check", query_prompt: "Seed fund news", schedule_cron: "0 9 * * *", timezone: "Asia/Kolkata" })
    const id = other.json.job.id
    expect((await admin.from("monitor_jobs").update({ last_run_at: new Date(Date.now() - 10 * 60_000).toISOString() }).eq("id", id)).error).toBeNull()
    const soon = await A("POST", `/v1/agents/jobs/${id}/run`)
    expect(soon.status).toBe(429)
    expect(soon.json.error.message).toContain("less than an hour ago")
    expect((await admin.from("monitor_jobs").update({ last_run_at: new Date(Date.now() - 61 * 60_000).toISOString() }).eq("id", id)).error).toBeNull()
    expect((await A("POST", `/v1/agents/jobs/${id}/run`)).status).toBe(202)
    // Straight to the database with the person's own key: the runner lock and the queue are off limits.
    const direct = createClient(SB_URL, PUB, { global: { headers: { Authorization: `Bearer ${tokenA}` } }, auth: { persistSession: false } })
    expect((await direct.from("monitor_jobs").update({ running_since: new Date().toISOString() }).eq("id", id)).error?.code).toBe("42501")
    expect((await direct.from("monitor_jobs").update({ next_run_at: "1970-01-01T00:00:00Z" }).eq("id", id)).error?.code).toBe("23514")
    expect((await A("DELETE", `/v1/agents/jobs/${id}`)).status).toBe(204)
  })

  it("keeps each person's agents private", async () => {
    expect((await B("GET", `/v1/agents/jobs/${jobId}`)).status).toBe(404)
    expect((await B("PATCH", `/v1/agents/jobs/${jobId}`, { is_active: false })).status).toBe(404)
    expect((await B("DELETE", `/v1/agents/jobs/${jobId}`)).status).toBe(404)
    expect((await B("GET", "/v1/agents/jobs")).json.jobs).toEqual([])
  })

  it("shows the runner's updates with their suggestions", async () => {
    const run = await admin.from("monitor_runs").insert({ job_id: jobId, user_id: randomUUID(), status: "updated", urls_checked: 5, urls_new: 2, delta_detected: true }).select("id").single()
    expect(run.error).toBeNull()
    const brief = await admin
      .from("agent_briefs")
      .insert({ job_id: jobId, user_id: randomUUID(), run_id: run.data!.id, title: "Grant B opens", summary_md: "- Grant B [https://b.dev]", sources: [{ url: "https://b.dev", title: "B" }] })
      .select("id")
      .single()
    expect(brief.error).toBeNull()
    briefId = brief.data!.id
    const props = await admin
      .from("action_proposals")
      .insert([
        { brief_id: briefId, user_id: randomUUID(), kind: "event", title: "Grant B deadline", payload: {} },
        { brief_id: briefId, user_id: randomUUID(), kind: "task", title: "Draft Grant B application", payload: { date: "2027-01-10", notes: "https://b.dev" } },
      ])
      .select("id, kind")
    expect(props.error).toBeNull()
    eventProposal = props.data!.find((p) => p.kind === "event")!.id
    taskProposal = props.data!.find((p) => p.kind === "task")!.id

    const r = await A("GET", "/v1/agents/briefs?unread=1")
    expect(r.json.briefs).toHaveLength(1)
    expect(r.json.briefs[0].proposals).toHaveLength(2)
    expect((await B("GET", "/v1/agents/briefs")).json.briefs).toEqual([])
    const runs = await A("GET", `/v1/agents/jobs/${jobId}/runs`)
    expect(runs.json.runs[0]).toMatchObject({ status: "updated", urls_new: 2 })
    const d = await A("GET", "/v1/agents/digest?tz=Asia/Kolkata")
    expect(d.json).toMatchObject({ unread_briefs: 1, pending_proposals: 2 })
  })

  it("adds nothing to the planner until approved, then makes one entry however often it is approved", async () => {
    expect((await A("POST", `/v1/agents/proposals/${eventProposal}/approve`, {})).status).toBe(400)
    expect((await B("POST", `/v1/agents/proposals/${eventProposal}/approve`, { date: "2027-01-15" })).status).toBe(404)
    const ok = await A("POST", `/v1/agents/proposals/${eventProposal}/approve`, { date: "2027-01-15", time: "10:30" })
    expect(ok.status).toBe(201)
    expect(ok.json.entry).toMatchObject({ kind: "event", title: "Grant B deadline", all_day: false })
    // 10:30 IST = 05:00 UTC.
    expect(new Date(ok.json.entry.start_at).toISOString()).toBe("2027-01-15T05:00:00.000Z")
    const twice = await A("POST", `/v1/agents/proposals/${eventProposal}/approve`, { date: "2027-01-15" })
    expect(twice.status).toBe(200)
    expect(twice.json.entry.id).toBe(ok.json.entry.id)
    expect((await A("POST", `/v1/agents/proposals/${eventProposal}/dismiss`)).status).toBe(409)

    const task = await A("POST", `/v1/agents/proposals/${taskProposal}/approve`, {})
    expect(task.json.entry).toMatchObject({ kind: "task", all_day: true, start_date: "2027-01-10" })
    expect(task.json.entry.notes).toContain("Suggested by an agent: Grant B opens")
    const pending = await A("GET", "/v1/agents/proposals?status=pending")
    expect(pending.json.proposals).toEqual([])
  })

  it("recovers a suggestion whose approval died part-way", async () => {
    const props = await admin
      .from("action_proposals")
      .insert([
        { brief_id: briefId, user_id: randomUUID(), kind: "task", title: "Stuck one", payload: {} },
        { brief_id: briefId, user_id: randomUUID(), kind: "task", title: "Stuck two", payload: {} },
        { brief_id: briefId, user_id: randomUUID(), kind: "task", title: "Just claimed", payload: {} },
      ])
      .select("id, title")
    expect(props.error).toBeNull()
    const byTitle = (t: string) => props.data!.find((p) => p.title === t)!.id
    const old = new Date(Date.now() - 5 * 60_000).toISOString()
    await admin.from("action_proposals").update({ status: "approved", decided_at: old }).in("id", [byTitle("Stuck one"), byTitle("Stuck two")])
    await admin.from("action_proposals").update({ status: "approved", decided_at: new Date().toISOString() }).eq("id", byTitle("Just claimed"))

    const retried = await A("POST", `/v1/agents/proposals/${byTitle("Stuck one")}/approve`, {})
    expect(retried.status).toBe(201)
    expect(retried.json.proposal.result_entry_id).toBe(retried.json.entry.id)
    const dismissed = await A("POST", `/v1/agents/proposals/${byTitle("Stuck two")}/dismiss`)
    expect(dismissed.status).toBe(200)
    expect(dismissed.json.proposal.status).toBe("dismissed")
    // Another tap still working on it: leave it alone.
    expect((await A("POST", `/v1/agents/proposals/${byTitle("Just claimed")}/approve`, {})).status).toBe(409)
    await admin.from("action_proposals").delete().eq("id", byTitle("Just claimed"))
  })

  it("marks updates read", async () => {
    expect((await A("PATCH", `/v1/agents/briefs/${briefId}`, { is_read: true })).json.brief.is_read).toBe(true)
    expect((await A("GET", "/v1/agents/briefs?unread=1")).json.briefs).toEqual([])
    expect((await B("PATCH", `/v1/agents/briefs/${briefId}`, { is_read: false })).status).toBe(404)
  })
})

describe("graph", () => {
  it("links notes by [[title]], tags, and agent-made entries back to their update", async () => {
    const target = await A("POST", "/v1/items", { type: "note", title: "Pricing ideas", body: "cheap plan", tags: ["money"] })
    expect(target.status).toBe(201)
    const source = await A("POST", "/v1/items", { type: "note", title: "Launch", body: "See [[Pricing ideas]] and [[Someday page]]" })
    const g = await A("GET", "/v1/graph")
    expect(g.status).toBe(200)
    const ids = new Set(g.json.nodes.map((n: Json) => n.id))
    const t = `item:${target.json.item.id}`
    const s = `item:${source.json.item.id}`
    expect(ids.has(t) && ids.has(s) && ids.has(`brief:${briefId}`)).toBe(true)
    expect(g.json.nodes.find((n: Json) => n.type === "ghost")?.label).toBe("Someday page")
    expect(g.json.links).toEqual(expect.arrayContaining([
      { source: s, target: t, relation: "mentions" },
      expect.objectContaining({ source: t, relation: "tagged" }),
      expect.objectContaining({ target: `brief:${briefId}`, relation: "spawned_from" }),
    ]))
    for (const l of g.json.links) expect(ids.has(l.source) && ids.has(l.target)).toBe(true)
    expect((await B("GET", "/v1/graph")).json.nodes).toEqual([])
  })

  it("deleting an agent removes its updates and pending suggestions, but tasks already made stay", async () => {
    expect((await A("DELETE", `/v1/agents/jobs/${jobId}`)).status).toBe(204)
    expect((await A("GET", "/v1/agents/briefs")).json.briefs).toEqual([])
    const entries = await A("GET", "/v1/planner/entries")
    expect(entries.json.entries.map((e: Json) => e.title)).toEqual(expect.arrayContaining(["Grant B deadline", "Draft Grant B application"]))
  })
})
