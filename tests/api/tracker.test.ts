/**
 * End-to-end tests for Applications (/v1/tracker): the sheet script's push / pull / ack and people editing in DumpBox.
 * Same setup as api.test.ts (running app + local Supabase).
 */
import { randomUUID } from "node:crypto"
import { createClient } from "@supabase/supabase-js"
import { beforeAll, describe, expect, it } from "vitest"

const BASE = process.env.API_BASE ?? "http://localhost:3000"
const SB_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321"
const PUB = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? ""
const SECRET = process.env.SUPABASE_SECRET_KEY ?? ""

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

async function makeUser() {
  const admin = createClient(SB_URL, SECRET, { auth: { persistSession: false } })
  const email = `t-${randomUUID()}@test.dev`
  const password = `pw-${randomUUID()}`
  const { error } = await admin.auth.admin.createUser({ email, password, email_confirm: true })
  if (error) throw error
  const anon = createClient(SB_URL, PUB, { auth: { persistSession: false } })
  const { data, error: e2 } = await anon.auth.signInWithPassword({ email, password })
  if (e2 || !data.session) throw e2 ?? new Error("no session")
  return data.session.access_token
}

async function req(method: string, path: string, token: string | null, body?: unknown) {
  const res = await fetch(BASE + path, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  return { status: res.status, json: (text ? JSON.parse(text) : {}) as Json }
}

const aiRow = (id: string, over: Json = {}) => ({
  record_id: id,
  sheet_row: Number(id.split("-")[1]) + 1,
  data: {
    Company: "Acme",
    Role: "Senior Engineer",
    "Job URL": "https://www.acme.com/jobs/42/?utm_source=linkedin&trackingId=abc",
    Source: "Claude",
    "Work Type": "Remote",
    "Fit %": "85",
    Priority: "A",
    "Date Found": "05-Dec-2026",
    Status: "Found",
    Notes: "",
    ...over,
  },
})

let A = ""
let B = ""
let key = ""

beforeAll(async () => {
  ;[A, B] = await Promise.all([makeUser(), makeUser()])
  const r = await req("POST", "/v1/tracker/sync-keys", A, { label: "Job sheet" })
  expect(r.status).toBe(201)
  key = r.json.key
})

const rows = async (token: string, tab = "ai") => (await req("GET", `/v1/tracker/rows?tab=${tab}`, token)).json.rows as Json[]

describe("tracker", () => {
  it("serves the sheet's tabs, columns and dropdowns", async () => {
    const r = await req("GET", "/v1/tracker/schema", A)
    expect(r.status).toBe(200)
    expect(r.json.tabs.map((t: Json) => t.name)).toEqual(["AI Job Pipeline", "Contract & Part-Time", "Startup Outreach", "Cold Email Jobs", "Manual Applications"])
    expect(r.json.tabs[0].dropdowns.Status).toContain("Final Interview")
  })

  it("refuses the sheet routes without a sync key (a sign-in is not a key)", async () => {
    expect((await req("POST", "/v1/tracker/sync/push", null, { tab: "AI Job Pipeline", rows: [] })).status).toBe(401)
    expect((await req("GET", "/v1/tracker/sync/pull", A)).status).toBe(401)
  })

  it("takes rows from the sheet once, and an unchanged push writes nothing", async () => {
    const first = await req("POST", "/v1/tracker/sync/push", key, { tab: "AI Job Pipeline", rows: [aiRow("AI-001"), aiRow("AI-002", { Company: "Beta", Role: "Backend", "Job URL": "https://beta.io/careers/backend" })] })
    expect(first.status).toBe(200)
    expect(first.json).toMatchObject({ created: 2, updated: 0 })
    const again = await req("POST", "/v1/tracker/sync/push", key, { tab: "AI Job Pipeline", rows: [aiRow("AI-001")] })
    expect(again.json).toMatchObject({ created: 0, updated: 0, unchanged: 1 })
    const list = await rows(A)
    expect(list.map((r) => r.record_id)).toEqual(["AI-002", "AI-001"])
    expect(list.find((r) => r.record_id === "AI-001")).toMatchObject({ company: "Acme", status: "Found", pending_sheet: false, found_on: "2026-12-05" })
    // Nothing waits for the sheet: these rows came from it.
    expect((await req("GET", "/v1/tracker/sync/pull", key)).json.rows).toHaveLength(0)
  })

  it("a sheet edit updates the row in place", async () => {
    const r = await req("POST", "/v1/tracker/sync/push", key, { tab: "AI Job Pipeline", rows: [aiRow("AI-001", { Status: "Applied", "Date Applied": "06-Dec-2026" })] })
    expect(r.json).toMatchObject({ created: 0, updated: 1 })
    const row = (await rows(A)).find((x) => x.record_id === "AI-001")!
    expect(row).toMatchObject({ status: "Applied", applied_on: "2026-12-06", pending_sheet: false })
  })

  it("a new row in DumpBox gets the next ID, Found status and today's Date Found, then goes to the sheet", async () => {
    const c = await req("POST", "/v1/tracker/rows", A, { tab: "ai", data: { Company: "Gamma", Role: "ML Engineer", Source: "chatgpt", "Follow-up Date": "2026-12-10" } })
    expect(c.status).toBe(201)
    expect(c.json.row).toMatchObject({ record_id: "AI-003", status: "Found", pending_sheet: true, follow_up_on: "2026-12-10" })
    expect(c.json.row.data.Source).toBe("ChatGPT") // matched to the sheet's dropdown option
    expect(c.json.row.data["Follow-up Date"]).toBe("10-Dec-2026")
    expect(c.json.row.data["Date Found"]).toMatch(/^\d{2}-[A-Z][a-z]{2}-\d{4}$/)
    expect(c.json.row.data["Date Applied"]).toBeUndefined() // never marked applied by itself
    const pull = await req("GET", "/v1/tracker/sync/pull", key)
    expect(pull.json.rows).toHaveLength(1)
    expect(pull.json.rows[0]).toMatchObject({ record_id: "AI-003", tab_name: "AI Job Pipeline", is_new: true })
    expect(pull.json.rows[0].columns).toContain("Rejection Reason")
  })

  it("refuses values outside the sheet's dropdowns and bad dates", async () => {
    expect((await req("POST", "/v1/tracker/rows", A, { tab: "ai", data: { Company: "Delta", Role: "X", Status: "Hired" } })).status).toBe(400)
    expect((await req("POST", "/v1/tracker/rows", A, { tab: "ai", data: { Company: "Delta", Role: "X", "Date Found": "next week" } })).status).toBe(400)
    expect((await req("POST", "/v1/tracker/rows", A, { tab: "ai", data: { Role: "X" } })).status).toBe(400)
  })

  it("the same link (tracking parameters ignored) or company + role updates the existing row instead", async () => {
    const byUrl = await req("POST", "/v1/tracker/rows", A, { tab: "ai", data: { Company: "Acme Corp", Role: "Other", "Job URL": "acme.com/jobs/42?utm_medium=x", Notes: "Referred by Ravi" } })
    expect(byUrl.status).toBe(200)
    expect(byUrl.json.duplicate_of).toBe("AI-001")
    expect(byUrl.json.row.data.Notes).toBe("Referred by Ravi")
    const byName = await req("POST", "/v1/tracker/rows", A, { tab: "ai", data: { Company: "beta", Role: "BACKEND", Priority: "B", Location: "Pune" } })
    expect(byName.json.duplicate_of).toBe("AI-002")
    expect(byName.json.row.data).toMatchObject({ Priority: "A", Location: "Pune" }) // filled fields stay, empty ones are filled
    expect((await rows(A)).length).toBe(3)
  })

  it("ack marks rows written; the sheet may give a new ID when the old one was taken", async () => {
    const pull = (await req("GET", "/v1/tracker/sync/pull", key)).json.rows as Json[]
    expect(pull.map((r) => r.record_id).sort()).toEqual(["AI-001", "AI-002", "AI-003"])
    const items = pull.map((r) => ({ id: r.id, version: r.version, record_id: r.record_id === "AI-003" ? "AI-004" : r.record_id, sheet_row: 5 }))
    const ack = await req("POST", "/v1/tracker/sync/ack", key, { items })
    expect(ack.json).toMatchObject({ acked: 3, problems: [] })
    expect((await req("GET", "/v1/tracker/sync/pull", key)).json.rows).toHaveLength(0)
    expect((await rows(A)).map((r) => r.record_id)).toContain("AI-004")
  })

  it("an edit made on both sides merges: each side keeps the columns it changed", async () => {
    const row = (await rows(A)).find((x) => x.record_id === "AI-002")!
    const p = await req("PATCH", `/v1/tracker/rows/${row.id}`, A, { data: { Notes: "Call back Monday" }, base_version: row.version })
    expect(p.status).toBe(200)
    expect(p.json.row.pending_sheet).toBe(true)
    // Meanwhile the sheet changed the status of the same row (it has not received the note yet).
    const sheetCopy = { ...row.data, Status: "Interview" }
    const push = await req("POST", "/v1/tracker/sync/push", key, { tab: "AI Job Pipeline", rows: [{ record_id: "AI-002", sheet_row: 3, data: sheetCopy }] })
    expect(push.json).toMatchObject({ updated: 1, merged: 1 })
    const merged = (await rows(A)).find((x) => x.record_id === "AI-002")!
    expect(merged.data).toMatchObject({ Status: "Interview", Notes: "Call back Monday" })
    expect(merged.pending_sheet).toBe(true) // the note still has to reach the sheet
    // A stale save is refused.
    expect((await req("PATCH", `/v1/tracker/rows/${row.id}`, A, { data: { Notes: "x" }, base_version: row.version })).status).toBe(409)
  })

  it("a full sync hides rows deleted in the sheet, but never rows still waiting to be written", async () => {
    const r = await req("POST", "/v1/tracker/sync/push", key, { tab: "AI Job Pipeline", rows: [], all_ids: ["AI-001", "AI-004"] })
    expect(r.json.removed).toBe(0) // AI-002 has a DumpBox change on its way
    const pull = (await req("GET", "/v1/tracker/sync/pull", key)).json.rows as Json[]
    await req("POST", "/v1/tracker/sync/ack", key, { items: pull.map((x) => ({ id: x.id, version: x.version, record_id: x.record_id })) })
    const again = await req("POST", "/v1/tracker/sync/push", key, { tab: "AI Job Pipeline", rows: [], all_ids: ["AI-001", "AI-004"] })
    expect(again.json.removed).toBe(1)
    expect((await rows(A)).map((x) => x.record_id).sort()).toEqual(["AI-001", "AI-004"])
  })

  it("follow-ups due, summary, and another person sees nothing", async () => {
    const due = await req("GET", "/v1/tracker/rows?due=1&today=2026-12-31", A)
    expect(due.json.rows.map((r: Json) => r.record_id)).toEqual(["AI-004"])
    const s = await req("GET", "/v1/tracker/summary?today=2026-12-31", A)
    expect(s.json.tabs[0]).toMatchObject({ tab: "ai", total: 2, due: 1 })
    expect(s.json.sheet.connected).toBe(true)
    expect(await rows(B)).toHaveLength(0)
    const id = (await rows(A))[0].id
    expect((await req("PATCH", `/v1/tracker/rows/${id}`, B, { data: { Notes: "x" } })).status).toBe(404)
  })
})

describe("tracker: the sheet and DumpBox picking IDs and values at the same time", () => {
  let T = ""
  let K = ""
  const mine = async () => (await req("GET", "/v1/tracker/rows?tab=ai", T)).json.rows as Json[]
  beforeAll(async () => {
    T = await makeUser()
    K = (await req("POST", "/v1/tracker/sync-keys", T, { label: "Job sheet" })).json.key
    await req("POST", "/v1/tracker/sync/push", K, { tab: "AI Job Pipeline", rows: [aiRow("AI-001", { Status: "Interview", Notes: "" })] })
  })

  it("a sheet row with the ID of a DumpBox row not yet in the sheet: the DumpBox row moves, nothing is lost", async () => {
    const mineNew = (await req("POST", "/v1/tracker/rows", T, { tab: "ai", data: { Company: "Kappa", Role: "SRE" } })).json.row
    expect(mineNew.record_id).toBe("AI-002")
    const push = await req("POST", "/v1/tracker/sync/push", K, { tab: "AI Job Pipeline", rows: [aiRow("AI-002", { Company: "Lambda", Role: "ML Ops", "Job URL": "" })] })
    expect(push.json.created).toBe(1)
    const list = await mine()
    expect(list.find((r) => r.record_id === "AI-002")).toMatchObject({ company: "Lambda", pending_sheet: false })
    expect(list.find((r) => r.id === mineNew.id)).toMatchObject({ record_id: "AI-003", company: "Kappa", pending_sheet: true })
    const pull = await req("GET", "/v1/tracker/sync/pull", K)
    expect(pull.json.max_ids["AI Job Pipeline"]).toBe(3)
    expect(pull.json.rows[0]).toMatchObject({ record_id: "AI-003", is_new: true, base: null })
    await req("POST", "/v1/tracker/sync/ack", K, { items: pull.json.rows.map((x: Json) => ({ id: x.id, version: x.version, record_id: x.record_id })) })
  })

  it("adding an opportunity that already exists fills empty fields only: its status never goes back", async () => {
    const r = await req("POST", "/v1/tracker/rows", T, { tab: "ai", data: { Company: "ACME", Role: "senior engineer", Status: "Found", Location: "Pune", Notes: "From a friend" } })
    expect(r.json.duplicate_of).toBe("AI-001")
    expect(r.json.row.status).toBe("Interview")
    expect(r.json.row.data).toMatchObject({ Status: "Interview", Location: "Pune", Notes: "From a friend", Priority: "A" })
  })

  it("a sheet edit is a new version: an editor opened before it cannot save over it", async () => {
    const before = (await mine()).find((r) => r.record_id === "AI-002")!
    await req("POST", "/v1/tracker/sync/push", K, { tab: "AI Job Pipeline", rows: [aiRow("AI-002", { Company: "Lambda", Role: "ML Ops", "Job URL": "", Status: "Applied" })] })
    const after = (await mine()).find((r) => r.record_id === "AI-002")!
    expect(after.version).toBe(before.version + 1)
    expect(after.pending_sheet).toBe(false) // came from the sheet: nothing to send back
    expect((await req("PATCH", `/v1/tracker/rows/${before.id}`, T, { data: { Status: "Found" } , base_version: before.version })).status).toBe(409)
  })

  it("the script folds a new DumpBox row into the sheet row it matched", async () => {
    // The sheet already has AI-009 for Mu (DumpBox not yet), and DumpBox gets a second Mu with its own ID.
    await req("POST", "/v1/tracker/sync/push", K, { tab: "AI Job Pipeline", rows: [aiRow("AI-009", { Company: "Mu", Role: "Staff", "Job URL": "", Status: "Applied" })] })
    const dupBefore = await req("POST", "/v1/tracker/rows", T, { tab: "ai", data: { Company: "Nu", Role: "Staff", Notes: "x" } })
    const pull = (await req("GET", "/v1/tracker/sync/pull", K)).json.rows as Json[]
    const it = pull.find((x) => x.id === dupBefore.json.row.id)!
    // The script found it in the sheet as AI-009 (pretend it matched by link) and only filled empty cells.
    const ack = await req("POST", "/v1/tracker/sync/ack", K, { items: [{ id: it.id, version: it.version, record_id: "AI-009", merged: true }] })
    expect(ack.json).toMatchObject({ acked: 1, problems: [] })
    const list = await mine()
    expect(list.some((r) => r.id === it.id)).toBe(false) // hidden: one row, not two
    expect(list.filter((r) => r.record_id === "AI-009")).toHaveLength(1)
  })

  it("an empty sheet read never hides every row, and an oversized row is skipped without failing the batch", async () => {
    const r = await req("POST", "/v1/tracker/sync/push", K, { tab: "AI Job Pipeline", rows: [], all_ids: [] })
    expect(r.json.removed).toBe(0)
    const big = await req("POST", "/v1/tracker/sync/push", K, {
      tab: "AI Job Pipeline",
      rows: [aiRow("AI-010", { Company: "Big", Role: "R", "Job URL": "", Notes: "क".repeat(4900), "Strong Matches": "क".repeat(4900), "Missing Skills": "क".repeat(4900), Outcome: "क".repeat(4900), "Rejection Reason": "क".repeat(4900), Salary: "क".repeat(4900), Location: "क".repeat(4900) }), aiRow("AI-011", { Company: "Small", Role: "R", "Job URL": "" })],
    })
    expect(big.status).toBe(200)
    expect(big.json.skipped).toEqual(["AI-010"])
    expect(big.json.created).toBe(1)
  })
})
