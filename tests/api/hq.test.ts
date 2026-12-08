/**
 * End-to-end tests for Startup HQ. Same setup as api.test.ts (running app + local Supabase).
 */
import { randomUUID } from "node:crypto"
import { createClient } from "@supabase/supabase-js"
import { beforeAll, describe, expect, it } from "vitest"

const BASE = process.env.API_BASE ?? "http://localhost:3000"
const SB_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321"
const PUB = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? ""
const SECRET = process.env.SUPABASE_SECRET_KEY ?? ""
const CRON = process.env.CRON_SECRET ?? ""

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

const admin = () => createClient(SB_URL, SECRET, { auth: { persistSession: false } })

async function makeUser() {
  const email = `hq-${randomUUID()}@test.dev`
  const password = `pw-${randomUUID()}`
  const { error } = await admin().auth.admin.createUser({ email, password, email_confirm: true })
  if (error) throw error
  const anon = createClient(SB_URL, PUB, { auth: { persistSession: false } })
  const { data, error: e2 } = await anon.auth.signInWithPassword({ email, password })
  if (e2 || !data.session) throw e2 ?? new Error("no session")
  return data.session.access_token
}

function api(token: string | null) {
  return async (method: string, path: string, body?: unknown): Promise<{ status: number; json: Json; text: string }> => {
    const res = await fetch(BASE + path, {
      method,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
    const text = await res.text()
    return { status: res.status, json: text.startsWith("{") ? JSON.parse(text) : {}, text }
  }
}

let A: ReturnType<typeof api>
let B: ReturnType<typeof api>
let startup: Json
let other: Json

beforeAll(async () => {
  const [a, b] = await Promise.all([makeUser(), makeUser()])
  A = api(a)
  B = api(b)
  startup = (await A("POST", "/v1/hq/startups", { name: "ZeroCraftr", industry: "ClimateTech" })).json.record
  other = (await A("POST", "/v1/hq/startups", { name: "Walkin" })).json.record
})

describe("startups", () => {
  it("needs a signed-in user", async () => {
    for (const path of ["/v1/hq/startups", "/v1/hq/overview", "/v1/hq/schema", "/v1/hq/search?q=a", "/v1/hq/links", "/v1/hq/activity"]) {
      expect((await api(null)("GET", path)).status, path).toBe(401)
    }
  })

  it("starts as an idea that is not started, and describes its fields", async () => {
    expect(startup).toMatchObject({ name: "ZeroCraftr", stage: "idea", status: "not_started", priority: "medium", version: 1, github_links: [] })
    const schema = await A("GET", "/v1/hq/schema")
    expect(Object.keys(schema.json.resources)).toContain("metric-values")
  })

  it("is idempotent by id and refuses bad values", async () => {
    const id = randomUUID()
    expect((await A("POST", "/v1/hq/startups", { id, name: "Lucifer" })).status).toBe(201)
    const again = await A("POST", "/v1/hq/startups", { id, name: "Lucifer 2" })
    expect([again.status, again.json.record.name]).toEqual([200, "Lucifer"])
    expect((await A("POST", "/v1/hq/startups", { name: "   " })).status).toBe(400)
    expect((await A("POST", "/v1/hq/startups", { name: "x", stage: "unicorn" })).status).toBe(400)
    expect((await A("POST", "/v1/hq/startups", { name: "x", website: "javascript:alert(1)" })).status).toBe(400)
    expect((await A("GET", "/v1/hq/nonsense")).status).toBe(404)
  })

  it("changes only what was sent and refuses a stale version", async () => {
    const r = await A("PATCH", `/v1/hq/startups/${startup.id}`, { stage: "validation", status: "active", website: "https://example.com", base_version: 1 })
    expect(r.status).toBe(200)
    expect(r.json.record).toMatchObject({ stage: "validation", status: "active", industry: "ClimateTech", version: 2 })
    expect((await A("PATCH", `/v1/hq/startups/${startup.id}`, { name: "Overwrite", base_version: 1 })).status).toBe(409)
    const cleared = await A("PATCH", `/v1/hq/startups/${startup.id}`, { website: "", stage: "" })
    expect(cleared.json.record).toMatchObject({ website: null, stage: "validation" })
  })

  it("is invisible and untouchable to another account", async () => {
    expect((await B("GET", "/v1/hq/startups")).json.records).toEqual([])
    expect((await B("GET", `/v1/hq/startups/${startup.id}`)).status).toBe(404)
    expect((await B("PATCH", `/v1/hq/startups/${startup.id}`, { name: "mine now" })).status).toBe(404)
    expect((await B("DELETE", `/v1/hq/startups/${startup.id}`)).status).toBe(404)
    expect((await B("POST", "/v1/hq/projects", { startup_id: startup.id, name: "sneaky" })).status).toBe(404)
    expect((await B("POST", "/v1/planner/entries", { kind: "task", title: "sneaky", startup_id: startup.id })).status).toBe(404)
    expect((await B("POST", "/v1/hq/activity", { startup_id: startup.id, entity: "startup", entity_id: startup.id, summary: "hi" })).status).toBe(404)
    expect((await B("GET", "/v1/hq/search?q=Zero")).json.results).toEqual([])
  })
})

describe("projects and tasks", () => {
  let project: Json

  it("keeps records inside their startup", async () => {
    project = (await A("POST", "/v1/hq/projects", { startup_id: startup.id, name: "Scope 1 calculator" })).json.record
    const foreign = (await A("POST", "/v1/hq/projects", { startup_id: other.id, name: "Menu" })).json.record
    expect((await A("POST", "/v1/hq/milestones", { startup_id: startup.id, project_id: foreign.id, title: "x" })).status).toBe(404)
  })

  it("puts a startup task in the startup's own list and keeps status with the done tick", async () => {
    const r = await A("POST", "/v1/planner/entries", { kind: "task", title: "Emission factors", project_id: project.id, priority: "urgent", start_date: "2026-12-01", all_day: true, labels: ["data"] })
    expect(r.status).toBe(201)
    expect(r.json.entry).toMatchObject({ startup_id: startup.id, work_status: "todo", priority: "urgent", labels: ["data"] })
    const lists = (await A("GET", "/v1/planner/lists")).json.lists
    expect(lists.find((l: Json) => l.id === r.json.entry.list_id)).toMatchObject({ name: "ZeroCraftr", kind: "tasks" })

    const done = await A("PATCH", `/v1/planner/entries/${r.json.entry.id}`, { completed: true })
    expect(done.json.entry.work_status).toBe("completed")
    const reopened = await A("PATCH", `/v1/planner/entries/${r.json.entry.id}`, { work_status: "in_progress" })
    expect(reopened.json.entry).toMatchObject({ work_status: "in_progress", completed_at: null })
    expect((await A("GET", `/v1/planner/entries?project_id=${project.id}`)).json.entries).toHaveLength(1)
    const listed = (await A("GET", `/v1/hq/projects?startup_id=${startup.id}`)).json.records[0]
    expect(listed).toMatchObject({ tasks_total: 1, tasks_done: 0 })
  })

  it("carries the startup on to the next copy of a repeating task, even when finished by status", async () => {
    const r = await A("POST", "/v1/planner/entries", { kind: "task", title: "Weekly review", project_id: project.id, priority: "high", labels: ["ritual"], start_date: "2026-12-07", all_day: true, rrule: "FREQ=WEEKLY" })
    const done = await A("PATCH", `/v1/planner/entries/${r.json.entry.id}`, { work_status: "completed" })
    expect(done.json.next_entry).toMatchObject({ startup_id: startup.id, project_id: project.id, priority: "high", labels: ["ritual"], work_status: "todo", start_date: "2026-12-14" })
  })

  it("keeps the startup link when the calendar file is imported again", async () => {
    const before = (await A("GET", `/v1/planner/entries?startup_id=${startup.id}`)).json.entries
    const file = (await A("GET", "/v1/planner/export")).text
    const again = await A("POST", "/v1/planner/import", { data: file, time_zone: "Asia/Kolkata" })
    expect(again.status).toBe(200)
    expect(again.json.updated).toBeGreaterThan(0)
    const after = (await A("GET", `/v1/planner/entries?startup_id=${startup.id}`)).json.entries
    expect(after.map((e: Json) => [e.id, e.project_id, e.priority, e.labels]).sort()).toEqual(before.map((e: Json) => [e.id, e.project_id, e.priority, e.labels]).sort())
  })

  it("leaves personal tasks exactly as before", async () => {
    const r = await A("POST", "/v1/planner/entries", { kind: "task", title: "Buy milk" })
    expect(r.json.entry).toMatchObject({ startup_id: null, work_status: null, labels: [] })
  })
})

describe("what the review found", () => {
  // Its own account, so the counts the other tests expect stay as they were.
  let C: ReturnType<typeof api>
  beforeAll(async () => {
    C = api(await makeUser())
  })
  const make = async (name: string) => (await C("POST", "/v1/hq/startups", { name })).json.record
  const task = async (body: Json) => (await C("POST", "/v1/planner/entries", { kind: "task", ...body })).json.entry
  const listName = async (id: string) => (await C("GET", "/v1/planner/lists")).json.lists.find((l: Json) => l.id === id)?.name

  it("never takes over a task list that already has your own tasks", async () => {
    const mine = (await C("POST", "/v1/planner/lists", { kind: "tasks", name: "Garden" })).json.list
    await task({ title: "Water the plants", list_id: mine.id })
    const garden = await make("Garden")
    const t = await task({ title: "Interview a nursery", startup_id: garden.id })
    expect(t.list_id).not.toBe(mine.id)
    expect(await listName(t.list_id)).toBe("Garden (startup)")
  })

  it("moves a task and its subtasks to the other startup's list", async () => {
    const from = await make("From here")
    const to = await make("To there")
    const parent = await task({ title: "Landing page", startup_id: from.id })
    const child = await task({ title: "Write the copy", parent_id: parent.id })
    expect(child).toMatchObject({ startup_id: from.id, work_status: "todo" })
    const moved = (await C("PATCH", `/v1/planner/entries/${parent.id}`, { startup_id: to.id })).json.entry
    expect(await listName(moved.list_id)).toBe("To there")
    const after = (await C("GET", `/v1/planner/entries/${child.id}`)).json.entry
    expect(after).toMatchObject({ startup_id: to.id, list_id: moved.list_id })
  })

  it("lets a customer be saved after a conversation was logged on it", async () => {
    const s = await make("Version check")
    const c = (await C("POST", "/v1/hq/customers", { startup_id: s.id, name: "Ravi", website: "https://ravi.example", location: "Jaipur", customer_type: "Pilot", industry: "Dairy" })).json.record
    expect(c).toMatchObject({ website: "https://ravi.example", location: "Jaipur", customer_type: "Pilot", industry: "Dairy", version: 1 })
    expect((await C("POST", "/v1/hq/interactions", { customer_id: c.id, type: "objection", summary: "Too expensive" })).status).toBe(201)
    const saved = await C("PATCH", `/v1/hq/customers/${c.id}`, { next_follow_up_on: "2026-12-20", base_version: 1 })
    expect(saved.status).toBe(200)
  })

  it("defaults money to an expense and restores records that only mention a deleted customer", async () => {
    const s = await make("Money check")
    const c = (await C("POST", "/v1/hq/customers", { startup_id: s.id, name: "Meera" })).json.record
    const paid = await C("POST", "/v1/hq/finance", { startup_id: s.id, amount: 120, customer_id: c.id })
    expect([paid.status, paid.json.record.kind]).toEqual([201, "expense"])
    await C("DELETE", `/v1/hq/finance/${paid.json.record.id}`)
    await C("DELETE", `/v1/hq/customers/${c.id}`)
    expect((await C("PATCH", `/v1/hq/finance/${paid.json.record.id}`, { deleted: false })).status).toBe(200)
  })

  it("adds nothing to a startup in the bin, but keeps a task typed for it", async () => {
    const s = await make("Binned")
    await C("DELETE", `/v1/hq/startups/${s.id}`)
    expect((await C("POST", "/v1/hq/projects", { startup_id: s.id, name: "late" })).status).toBeGreaterThanOrEqual(400)
    const r = await C("POST", "/v1/planner/entries", { kind: "task", title: "Typed offline", startup_id: s.id })
    expect(r.status).toBe(201)
    expect(r.json.entry.startup_id).toBeNull()
  })

  it("shows each startup's next milestone and last activity", async () => {
    const s = await make("Portfolio row")
    await C("POST", "/v1/hq/milestones", { startup_id: s.id, title: "Second", due_on: "2027-03-01" })
    await C("POST", "/v1/hq/milestones", { startup_id: s.id, title: "First", due_on: "2027-01-01" })
    const row = (await C("GET", `/v1/hq/startups/${s.id}`)).json.record
    expect(row.next_milestone).toMatchObject({ title: "First", due_on: "2027-01-01" })
    expect(row.last_activity_at).toBeTruthy()
  })
})

describe("customers, evidence and money", () => {
  let customer: Json
  let metric: Json

  it("logs conversations against the customer", async () => {
    customer = (await A("POST", "/v1/hq/customers", { startup_id: startup.id, name: "Green India", next_follow_up_on: "2026-12-01" })).json.record
    const talk = await A("POST", "/v1/hq/interactions", { customer_id: customer.id, summary: "Wants Scope 2 first", type: "meeting", happened_at: "2026-12-08T09:00:00Z" })
    expect(talk.json.record.startup_id).toBe(startup.id)
    const after = (await A("GET", `/v1/hq/customers/${customer.id}`)).json.record
    expect(new Date(after.last_interaction_at).toISOString()).toBe("2026-12-08T09:00:00.000Z")
    expect((await A("GET", `/v1/hq/interactions?customer_id=${customer.id}`)).json.records).toHaveLength(1)
    expect((await A("GET", `/v1/hq/customers?metric_id=${customer.id}`)).status).toBe(400)
  })

  it("records experiments, decisions, metrics and money", async () => {
    const x = (await A("POST", "/v1/hq/experiments", { startup_id: startup.id, title: "Paid pilot", status: "running", end_on: "2026-12-01" })).json.record
    const d = await A("POST", "/v1/hq/decisions", { startup_id: startup.id, title: "Charge per site", experiment_id: x.id, review_on: "2026-12-09" })
    expect(d.status).toBe(201)
    metric = (await A("POST", "/v1/hq/metrics", { startup_id: startup.id, name: "Paying sites", unit: "sites" })).json.record
    for (const [value, recorded_on] of [[2, "2026-11-01"], [5, "2026-12-01"]]) await A("POST", "/v1/hq/metric-values", { metric_id: metric.id, value, recorded_on })
    const m = (await A("GET", `/v1/hq/metrics?startup_id=${startup.id}`)).json.records[0]
    expect([m.latest.value, m.previous.value, m.readings]).toEqual([5, 2, 2])
    expect((await A("POST", "/v1/hq/finance", { startup_id: startup.id, kind: "revenue", amount: 12500.5, happened_on: "2026-12-03", category: "Pilot" })).status).toBe(201)
    expect((await A("POST", "/v1/hq/finance", { startup_id: startup.id, kind: "expense", amount: 40, currency: "usd", happened_on: "2026-12-03" })).json.record.currency).toBe("USD")
    expect((await A("POST", "/v1/hq/finance", { startup_id: startup.id, kind: "expense", amount: -5 })).status).toBe(400)
    await A("POST", "/v1/hq/opportunities", { startup_id: startup.id, customer_id: customer.id, title: "Annual", value: 90000 })
  })

  it("summarises what needs attention, without mixing currencies", async () => {
    const o = (await A("GET", "/v1/hq/overview?today=2026-12-09")).json.overview
    expect(o.startups).toMatchObject({ active: 1, validation: 1 })
    expect(o.money.map((m: Json) => [m.currency, m.revenue, m.expense])).toEqual([["INR", 12500.5, 0], ["USD", 0, 40]])
    expect(o.opportunities).toEqual({ open: 1, value: { INR: 90000 } })
    const reasons = o.attention.map((a: Json) => a.reason)
    expect(reasons).toEqual(expect.arrayContaining(["Follow-up overdue", "Experiment past its end date", "Decision due for review"]))
    expect(o.activity.length).toBeGreaterThan(3)
  })

  it("narrows the overview to one startup, and never to someone else's", async () => {
    const one = (await A("GET", `/v1/hq/overview?today=2026-12-09&startup_id=${other.id}`)).json.overview
    expect(one.startups.total).toBe(1)
    expect(one.customers.total).toBe(0)
    expect(one.activity.every((a: Json) => a.startup_id === other.id)).toBe(true)
    const theirs = (await B("GET", `/v1/hq/overview?startup_id=${startup.id}`)).json.overview
    expect(theirs.startups.total).toBe(0)
    expect(theirs.activity).toEqual([])
  })

  it("links captures without copying them, and detaching keeps the capture", async () => {
    const item = (await A("POST", "/v1/items", { type: "note", title: "Competitor pricing", body: "x".repeat(900) })).json.item
    const first = await A("POST", "/v1/hq/links", { item_id: item.id, startup_id: startup.id, category: "competitor_research" })
    expect(first.status).toBe(201)
    expect(first.json.link.item.body).toHaveLength(300)
    expect((await A("POST", "/v1/hq/links", { item_id: item.id, startup_id: startup.id })).json).toMatchObject({ created: false, link: { id: first.json.link.id } })
    expect((await A("POST", "/v1/hq/links", { item_id: item.id, customer_id: customer.id, category: "interview" })).json.link.startup_id).toBe(startup.id)
    expect((await B("POST", "/v1/hq/links", { item_id: item.id, startup_id: startup.id })).status).toBe(404)
    expect((await A("POST", "/v1/hq/links", { item_id: item.id })).status).toBe(400)
    expect((await A("GET", `/v1/hq/links?startup_id=${startup.id}`)).json.links).toHaveLength(2)
    expect((await A("PATCH", `/v1/hq/links/${first.json.link.id}`, { pinned: true })).json.link.pinned).toBe(true)
    expect((await B("DELETE", `/v1/hq/links/${first.json.link.id}`)).status).toBe(404)
    expect((await A("DELETE", `/v1/hq/links/${first.json.link.id}`)).status).toBe(204)
    expect((await A("GET", `/v1/items/${item.id}`)).status).toBe(200)
  })

  it("searches records, tasks and comments are kept", async () => {
    const hits = (await A("GET", "/v1/hq/search?q=Scope")).json.results.map((h: Json) => h.entity)
    expect(hits).toEqual(expect.arrayContaining(["project", "interaction"]))
    expect((await A("POST", "/v1/hq/activity", { startup_id: startup.id, entity: "customer", entity_id: customer.id, summary: "Call again Friday" })).status).toBe(201)
    expect((await A("GET", `/v1/hq/activity?entity_id=${customer.id}`)).json.activity[0]).toMatchObject({ action: "comment", summary: "Call again Friday" })
  })

  it("bins a startup with everything in it and brings it all back", async () => {
    expect((await A("DELETE", `/v1/hq/startups/${startup.id}`)).status).toBe(200)
    expect((await A("DELETE", `/v1/hq/startups/${startup.id}`)).status).toBe(200) // twice is harmless
    expect((await A("GET", `/v1/hq/customers?startup_id=${startup.id}`)).json.records).toEqual([])
    expect((await A("GET", `/v1/planner/entries?startup_id=${startup.id}`)).json.entries).toEqual([])
    expect((await A("PATCH", `/v1/hq/customers/${customer.id}`, { deleted: false })).status).toBe(409)
    expect((await A("PATCH", `/v1/hq/startups/${startup.id}`, { deleted: false })).status).toBe(200)
    expect((await A("GET", `/v1/hq/customers?startup_id=${startup.id}`)).json.records).toHaveLength(1)
    expect((await A("GET", `/v1/planner/entries?startup_id=${startup.id}`)).json.entries.length).toBeGreaterThan(0)
  })

  it("is part of the account export", async () => {
    const e = (await A("GET", "/v1/export")).json
    expect(e.startup_hq.startups.length).toBeGreaterThanOrEqual(2)
    expect(e.startup_hq.interactions).toHaveLength(1)
    expect(e.startup_hq.tasks.length).toBeGreaterThan(0)
    expect(e.startup_hq.startups[0]).not.toHaveProperty("user_id")
  })

  it("empties old deletions in the daily purge", async () => {
    const gone = (await A("POST", "/v1/hq/startups", { name: "Old idea" })).json.record
    await A("DELETE", `/v1/hq/startups/${gone.id}`)
    await admin().from("hq_startups").update({ deleted_at: "2026-01-01T00:00:00Z" }).eq("id", gone.id)
    const r = await api(CRON)("GET", "/v1/internal/purge")
    expect(r.status).toBe(200)
    expect(r.json.removed_hq).toBeGreaterThanOrEqual(1)
    expect((await A("GET", `/v1/hq/startups/${gone.id}`)).status).toBe(404)
  })

  it("lets the account be deleted with a full workspace", async () => {
    expect((await A("DELETE", "/v1/me", { confirm: "DELETE" })).status).toBeLessThan(300)
    const left = await admin().from("hq_startups").select("id").eq("id", startup.id)
    expect(left.data).toEqual([])
  })
})
