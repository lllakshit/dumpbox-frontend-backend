/**
 * The job-search Google Sheet, tab by tab: column headers (Row 1, in order), the ID column and its prefix, dropdown
 * options and date columns. One source of truth for the API, the web app, the phone app (GET /v1/tracker/schema)
 * and the Apps Script (filled into it by "Copy script"). The Dashboard tab is never read or written.
 */

export type TabKey = "ai" | "contract" | "startup" | "cold" | "manual"

export type TrackerTab = {
  key: TabKey
  /** Exact sheet tab name. */
  name: string
  short: string
  prefix: string
  /** Column A header (the record ID). */
  idHeader: string
  /** Every header after the ID column, in sheet order (B, C, …). */
  headers: string[]
  dropdowns: Record<string, string[]>
  dates: string[]
  /** Fields with long text (shown as multi-line). */
  long: string[]
  title: string
  subtitle: string
  url: string | null
  status: string
  followUp: string
  /** Status for a new row (never "Applied"). */
  firstStatus: string
}

const JOB_STATUS = ["Found", "Shortlisted", "Applied", "Assessment", "Interview", "Final Interview", "Offer", "Rejected", "Withdrawn", "Closed"]
const WORK_TYPE = ["Remote", "Hybrid", "On-site", "Unknown"]

export const TABS: TrackerTab[] = [
  {
    key: "ai",
    name: "AI Job Pipeline",
    short: "AI pipeline",
    prefix: "AI",
    idHeader: "Job ID",
    headers: ["Company", "Role", "Job URL", "Source", "Location", "Work Type", "Salary", "Experience Required", "Fit %", "Strong Matches", "Missing Skills", "Priority", "Resume Version", "Application URL", "Date Found", "Date Applied", "Status", "Follow-up Date", "Outcome", "Rejection Reason", "Notes"],
    dropdowns: {
      Source: ["Claude", "Gemini", "ChatGPT", "Indeed", "LinkedIn", "Wellfound", "Company Website", "Other"],
      "Work Type": WORK_TYPE,
      Priority: ["A", "B", "C"],
      Status: JOB_STATUS,
    },
    dates: ["Date Found", "Date Applied", "Follow-up Date"],
    long: ["Strong Matches", "Missing Skills", "Outcome", "Rejection Reason", "Notes"],
    title: "Company",
    subtitle: "Role",
    url: "Job URL",
    status: "Status",
    followUp: "Follow-up Date",
    firstStatus: "Found",
  },
  {
    key: "contract",
    name: "Contract & Part-Time",
    short: "Contract",
    prefix: "OPP",
    idHeader: "Opportunity ID",
    headers: ["Client / Company", "Contact Person", "Role / Work", "Opportunity Type", "Source", "URL", "Technical Need", "Fit %", "Estimated Hours", "Proposed Rate", "Expected Monthly Income", "Proposal Sent", "Proposal Date", "Follow-up Date", "Status", "Response", "Next Action", "Contract Start", "Outcome", "Notes"],
    dropdowns: {
      "Opportunity Type": ["Part-time", "Contract", "Freelance", "Retainer", "Project", "Other"],
      "Proposal Sent": ["Yes", "No"],
      Status: ["Prospect", "Qualified", "Contacted", "Proposal Sent", "Negotiation", "Won", "Lost", "No Response", "On Hold"],
    },
    dates: ["Proposal Date", "Follow-up Date", "Contract Start"],
    long: ["Technical Need", "Response", "Next Action", "Outcome", "Notes"],
    title: "Client / Company",
    subtitle: "Role / Work",
    url: "URL",
    status: "Status",
    followUp: "Follow-up Date",
    firstStatus: "Prospect",
  },
  {
    key: "startup",
    name: "Startup Outreach",
    short: "Startups",
    prefix: "LEAD",
    idHeader: "Lead ID",
    headers: ["Startup", "Website", "Founder / CTO", "Contact", "Role / Need", "Why Them", "My Offer", "Source", "Outreach Channel", "Outreach Date", "Proposal / Message", "Follow-up Date", "Follow-up #", "Status", "Response", "Potential Value", "Next Action", "Outcome", "Notes"],
    dropdowns: {
      Source: ["YC", "LinkedIn", "Vibe Prospecting", "Startup Database", "Company Website", "Referral", "Other"],
      "Outreach Channel": ["Cold Email", "LinkedIn", "Website Contact", "Referral", "Other"],
      Status: ["Not Contacted", "Contacted", "Replied", "Meeting", "Proposal", "Negotiation", "Won", "Lost", "No Response"],
    },
    dates: ["Outreach Date", "Follow-up Date"],
    long: ["Why Them", "My Offer", "Proposal / Message", "Response", "Next Action", "Outcome", "Notes"],
    title: "Startup",
    subtitle: "Role / Need",
    url: "Website",
    status: "Status",
    followUp: "Follow-up Date",
    firstStatus: "Not Contacted",
  },
  {
    key: "cold",
    name: "Cold Email Jobs",
    short: "Cold email",
    prefix: "CE",
    idHeader: "Lead ID",
    headers: ["Company", "Role", "Website", "Contact Name", "Email", "LinkedIn", "Location", "Why Fit", "Resume Version", "Email Sent Date", "Email Subject", "Follow-up Date", "Follow-up #", "Status", "Response", "Next Action", "Outcome", "Rejection Reason", "Notes"],
    dropdowns: {
      Status: ["Draft", "Sent", "Follow-up 1", "Follow-up 2", "Replied", "Interview", "Offer", "Rejected", "No Response", "Closed"],
    },
    dates: ["Email Sent Date", "Follow-up Date"],
    long: ["Why Fit", "Response", "Next Action", "Outcome", "Rejection Reason", "Notes"],
    title: "Company",
    subtitle: "Role",
    url: "Website",
    status: "Status",
    followUp: "Follow-up Date",
    firstStatus: "Draft",
  },
  {
    key: "manual",
    name: "Manual Applications",
    short: "Manual",
    prefix: "JOB",
    idHeader: "Job ID",
    headers: ["Company", "Role", "Job URL", "Platform", "Location", "Work Type", "Salary", "Experience Required", "Fit %", "Missing Skills", "Resume Version", "Date Found", "Date Applied", "Status", "Follow-up Date", "Outcome", "Rejection Reason", "Notes"],
    dropdowns: {
      Platform: ["LinkedIn", "Naukri", "Wellfound", "Indeed", "Company Website", "Google", "Other"],
      "Work Type": WORK_TYPE,
      Status: JOB_STATUS,
    },
    dates: ["Date Found", "Date Applied", "Follow-up Date"],
    long: ["Missing Skills", "Outcome", "Rejection Reason", "Notes"],
    title: "Company",
    subtitle: "Role",
    url: "Job URL",
    status: "Status",
    followUp: "Follow-up Date",
    firstStatus: "Found",
  },
]

export const TAB_KEYS = TABS.map((t) => t.key) as [TabKey, ...TabKey[]]
export const tabByKey = (k: string) => TABS.find((t) => t.key === k)
export const tabByName = (n: string) => TABS.find((t) => t.name.toLowerCase() === n.trim().toLowerCase())

/** Statuses that end the pipeline (no follow-up expected). */
export const CLOSED_STATUSES = new Set(["Rejected", "Withdrawn", "Closed", "Won", "Lost"])

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

/** "2026-12-07" → "07-Dec-2026". */
export function formatSheetDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!m) return iso
  return `${m[3]}-${MONTHS[Number(m[2]) - 1]}-${m[1]}`
}

/**
 * Reads the date forms a sheet or a person produces and returns "YYYY-MM-DD", or null when it is not a date.
 * Accepts 07-Dec-2026, 7-Dec-26, 7 Dec 2026, Dec 7, 2026, 2026-12-07 and 07/12/2026 (day first, as in India).
 */
export function parseSheetDate(value: string): string | null {
  const v = value.trim()
  if (!v) return null
  const pad = (n: number) => String(n).padStart(2, "0")
  const ok = (y: number, mo: number, d: number) => {
    if (y < 100) y += 2000
    const dt = new Date(Date.UTC(y, mo - 1, d))
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null
    return `${y}-${pad(mo)}-${pad(d)}`
  }
  const mon = (s: string) => MONTHS.findIndex((x) => x.toLowerCase() === s.slice(0, 3).toLowerCase()) + 1
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(v)
  if (m) return ok(+m[1], +m[2], +m[3])
  m = /^(\d{1,2})[-\s/]([A-Za-z]{3,9})[-\s/,]+(\d{2,4})$/.exec(v)
  if (m && mon(m[2])) return ok(+m[3], mon(m[2]), +m[1])
  m = /^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})$/.exec(v)
  if (m && mon(m[1])) return ok(+m[3], mon(m[1]), +m[2])
  m = /^(\d{1,2})[/.](\d{1,2})[/.](\d{2,4})$/.exec(v)
  if (m) return ok(+m[3], +m[2], +m[1])
  return null
}

const TRACKING = /^(utm_.*|from|trackingid|refid|trk|trkinfo|ref|source|src|gclid|fbclid|mc_cid|mc_eid|lipi|origin|currentjobid|position|pagenum|ebp|_l|si)$/i

/** A URL without tracking parameters, fragment, "www." and trailing slash, for duplicate checks. */
export function normalizeUrl(raw: string): string | null {
  const v = raw.trim()
  if (!v) return null
  let u: URL
  try {
    u = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`)
  } catch {
    return null
  }
  if (!u.hostname.includes(".")) return null
  const params = [...u.searchParams.entries()].filter(([k]) => !TRACKING.test(k)).sort(([a], [b]) => a.localeCompare(b))
  const q = params.length ? `?${new URLSearchParams(params).toString()}` : ""
  const path = u.pathname.replace(/\/+$/, "")
  return `${u.hostname.replace(/^www\./i, "").toLowerCase()}${path}${q}`.toLowerCase()
}

/** Company + role key for duplicate checks ("Acme Inc" / "Sr. Engineer" → "acme inc|sr engineer"). */
export function companyRoleKey(company: string, role: string): string | null {
  const n = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
  const c = n(company)
  const r = n(role)
  return c && r ? `${c}|${r}` : null
}

export function idNumber(recordId: string): number | null {
  const m = /-(\d+)$/.exec(recordId)
  return m ? Number(m[1]) : null
}

export function makeId(tab: TrackerTab, n: number): string {
  return `${tab.prefix}-${String(n).padStart(3, "0")}`
}
