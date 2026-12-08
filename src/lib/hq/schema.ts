/**
 * The shape of every Startup HQ record, in one place. The server validates requests from it, the web draws its forms
 * and lists from it, and the phone gets it from GET /v1/hq/schema. A new field needs a column and one line here.
 */
export type FieldType = "string" | "text" | "select" | "date" | "datetime" | "number" | "integer" | "url" | "urls" | "currency" | "ref" | "image"

export type Option = { value: string; label: string }

export type Field = {
  key: string
  label: string
  type: FieldType
  required?: boolean
  /** Set when the record is made, never changed after. */
  fixed?: boolean
  options?: Option[]
  /** For type "ref": which resource it points at. */
  ref?: ResourceKey
  max?: number
  min?: number
  default?: string
  /** The column has its own default and cannot be emptied. */
  notNull?: boolean
  help?: string
  /** Offered while typing; any other value is allowed. */
  suggestions?: string[]
}

export type ResourceKey =
  | "startups"
  | "projects"
  | "milestones"
  | "customers"
  | "interactions"
  | "opportunities"
  | "experiments"
  | "decisions"
  | "metrics"
  | "metric-values"
  | "finance"

export type Resource = {
  key: ResourceKey
  table: string
  label: string
  plural: string
  /** Field shown as the record's name. */
  title: string
  /** Field filtered by `?status=` and shown as a chip. */
  status?: string
  /** Fields shown under the name in lists. */
  summary: string[]
  fields: Field[]
}

const label = (v: string) => (v === "mvp" ? "MVP" : v === "prd" ? "PRD" : (v.charAt(0).toUpperCase() + v.slice(1)).replace(/_/g, " "))
const options = (...values: string[]): Option[] => values.map((value) => ({ value, label: label(value) }))

export const STAGES = options("idea", "research", "validation", "prototype", "mvp", "pilot", "early_revenue", "growth")
export const STARTUP_STATUSES = options("not_started", "active", "paused", "archived")
export const PRIORITIES = options("low", "medium", "high", "urgent")
export const PROJECT_STATUSES = options("planned", "active", "blocked", "completed", "cancelled")
export const MILESTONE_STATUSES = options("planned", "in_progress", "done", "dropped")
export const HORIZONS: Option[] = [
  { value: "short", label: "Short term" },
  { value: "medium", label: "Medium term" },
  { value: "long", label: "Long term" },
]
export const PIPELINE = options(
  "identified",
  "researching",
  "contacted",
  "responded",
  "discovery_scheduled",
  "discovery_completed",
  "proposal_sent",
  "negotiation",
  "won",
  "lost",
  "not_interested",
)
export const INTERACTION_TYPES = options("call", "meeting", "email", "message", "demo", "interview", "feedback", "requirement", "objection", "follow_up", "proposal", "agreement", "other")
export const EXPERIMENT_STATUSES = options("planned", "running", "completed", "passed", "failed", "inconclusive", "cancelled")
export const DECISION_STATUSES = options("proposed", "accepted", "rejected", "superseded", "under_review")
export const FINANCE_KINDS: Option[] = [
  { value: "revenue", label: "Revenue" },
  { value: "expense", label: "Expense" },
  { value: "investment", label: "Investment / funding" },
]
export const TASK_STATUSES: Option[] = [
  { value: "backlog", label: "Backlog" },
  { value: "todo", label: "To do" },
  { value: "in_progress", label: "In progress" },
  { value: "blocked", label: "Blocked" },
  { value: "review", label: "Review" },
  { value: "completed", label: "Completed" },
  { value: "cancelled", label: "Cancelled" },
]
export const LINK_CATEGORIES = options(
  "note",
  "business_plan",
  "prd",
  "architecture",
  "market_research",
  "competitor_research",
  "interview",
  "meeting",
  "finance",
  "legal",
  "pitch_deck",
  "marketing",
  "product",
  "research",
  "other",
)

const startup: Field = { key: "startup_id", label: "Startup", type: "ref", ref: "startups", required: true, fixed: true }
const project: Field = { key: "project_id", label: "Project", type: "ref", ref: "projects" }
const customer: Field = { key: "customer_id", label: "Customer", type: "ref", ref: "customers" }
const text = (key: string, name: string, help?: string): Field => ({ key, label: name, type: "text", help })
const line = (key: string, name: string, max = 200): Field => ({ key, label: name, type: "string", max })
const date = (key: string, name: string): Field => ({ key, label: name, type: "date" })
const select = (key: string, name: string, opts: Option[], def: string): Field => ({ key, label: name, type: "select", options: opts, default: def })

export const RESOURCES: Record<ResourceKey, Resource> = {
  startups: {
    key: "startups",
    table: "hq_startups",
    label: "Startup",
    plural: "Startups",
    title: "name",
    status: "status",
    summary: ["stage", "priority", "industry"],
    fields: [
      { ...line("name", "Name"), required: true },
      select("stage", "Stage", STAGES, "idea"),
      select("status", "Status", STARTUP_STATUSES, "not_started"),
      select("priority", "Priority", PRIORITIES, "medium"),
      text("description", "Description"),
      text("problem", "Problem"),
      text("solution", "Solution"),
      line("industry", "Industry"),
      line("target_market", "Target market", 500),
      line("target_customer", "Target customer", 500),
      text("business_model", "Business model"),
      { key: "website", label: "Website", type: "url" },
      { key: "github_links", label: "GitHub links", type: "urls", help: "One per line" },
      line("founders", "Founders and collaborators", 1000),
      text("notes", "Notes"),
      { key: "logo_item_id", label: "Logo", type: "image" },
    ],
  },
  projects: {
    key: "projects",
    table: "hq_projects",
    label: "Project",
    plural: "Projects",
    title: "name",
    status: "status",
    summary: ["priority", "target_on"],
    fields: [
      startup,
      { ...line("name", "Name"), required: true },
      select("status", "Status", PROJECT_STATUSES, "planned"),
      select("priority", "Priority", PRIORITIES, "medium"),
      text("description", "Description"),
      date("start_on", "Start date"),
      date("target_on", "Target date"),
      { key: "github_url", label: "GitHub link", type: "url" },
    ],
  },
  milestones: {
    key: "milestones",
    table: "hq_milestones",
    label: "Milestone",
    plural: "Milestones",
    title: "title",
    status: "status",
    summary: ["due_on", "horizon"],
    fields: [
      startup,
      { ...line("title", "Title"), required: true },
      select("status", "Status", MILESTONE_STATUSES, "planned"),
      date("due_on", "Target date"),
      { key: "horizon", label: "Horizon", type: "select", options: HORIZONS },
      project,
      { key: "depends_on_id", label: "Blocked by", type: "ref", ref: "milestones" },
      text("description", "Description"),
    ],
  },
  customers: {
    key: "customers",
    table: "hq_customers",
    label: "Customer",
    plural: "Customers",
    title: "name",
    status: "stage",
    summary: ["company", "role", "next_follow_up_on"],
    fields: [
      startup,
      { ...line("name", "Name"), required: true },
      select("stage", "Pipeline stage", PIPELINE, "identified"),
      line("company", "Company"),
      line("role", "Role"),
      line("email", "Email", 320),
      line("phone", "Phone", 50),
      { key: "website", label: "Website", type: "url" },
      line("industry", "Industry"),
      line("location", "Location"),
      { ...line("customer_type", "Customer type"), suggestions: ["Business", "Individual", "Pilot", "Partner", "Reseller", "Government"] },
      line("source", "Source"),
      date("next_follow_up_on", "Next follow-up"),
      text("notes", "Notes"),
    ],
  },
  interactions: {
    key: "interactions",
    table: "hq_interactions",
    label: "Conversation",
    plural: "Conversations",
    title: "summary",
    status: "type",
    summary: ["happened_at"],
    fields: [
      { ...customer, required: true, fixed: true },
      select("type", "Type", INTERACTION_TYPES, "call"),
      { key: "happened_at", label: "When", type: "datetime", notNull: true },
      { ...text("summary", "What was said"), required: true },
    ],
  },
  opportunities: {
    key: "opportunities",
    table: "hq_opportunities",
    label: "Opportunity",
    plural: "Opportunities",
    title: "title",
    status: "stage",
    summary: ["value", "expected_close_on", "next_action"],
    fields: [
      startup,
      { ...line("title", "Title"), required: true },
      customer,
      select("stage", "Stage", PIPELINE, "identified"),
      { key: "value", label: "Value", type: "number", min: 0 },
      { key: "currency", label: "Currency", type: "currency", default: "INR" },
      { key: "probability", label: "Probability %", type: "integer", min: 0, max: 100 },
      date("expected_close_on", "Expected close"),
      line("next_action", "Next action", 1000),
      text("notes", "Notes"),
    ],
  },
  experiments: {
    key: "experiments",
    table: "hq_experiments",
    label: "Experiment",
    plural: "Experiments",
    title: "title",
    status: "status",
    summary: ["segment", "end_on"],
    fields: [
      startup,
      { ...line("title", "Title"), required: true },
      select("status", "Status", EXPERIMENT_STATUSES, "planned"),
      project,
      text("hypothesis", "Hypothesis", "We believe that…"),
      text("problem", "Problem"),
      line("segment", "Customer segment", 500),
      text("method", "Method"),
      text("success_criteria", "Success criteria"),
      text("failure_criteria", "Failure criteria"),
      text("expected_result", "Expected result"),
      text("actual_result", "Actual result"),
      date("start_on", "Start date"),
      date("end_on", "End date"),
      text("conclusion", "Conclusion"),
    ],
  },
  decisions: {
    key: "decisions",
    table: "hq_decisions",
    label: "Decision",
    plural: "Decisions",
    title: "title",
    status: "status",
    summary: ["decided_on", "review_on"],
    fields: [
      startup,
      { ...line("title", "Title"), required: true },
      select("status", "Status", DECISION_STATUSES, "proposed"),
      project,
      text("context", "Context"),
      text("problem", "Problem"),
      text("options", "Options considered"),
      text("chosen", "Selected option"),
      text("reasoning", "Reasoning"),
      text("consequences", "Consequences"),
      text("risks", "Risks"),
      line("owner", "Owner"),
      date("decided_on", "Decision date"),
      date("review_on", "Review date"),
      { key: "experiment_id", label: "Evidence (experiment)", type: "ref", ref: "experiments" },
      { key: "superseded_by_id", label: "Replaced by", type: "ref", ref: "decisions" },
    ],
  },
  metrics: {
    key: "metrics",
    table: "hq_metrics",
    label: "Metric",
    plural: "Metrics",
    title: "name",
    summary: ["unit", "target"],
    fields: [startup, { ...line("name", "Name"), required: true }, line("unit", "Unit", 40), { key: "target", label: "Target", type: "number" }, text("description", "Description")],
  },
  "metric-values": {
    key: "metric-values",
    table: "hq_metric_values",
    label: "Reading",
    plural: "Readings",
    title: "value",
    summary: ["recorded_on", "source", "note"],
    fields: [
      { key: "metric_id", label: "Metric", type: "ref", ref: "metrics", required: true, fixed: true },
      { key: "value", label: "Value", type: "number", required: true },
      { ...date("recorded_on", "Date"), notNull: true },
      line("source", "Source"),
      line("note", "Note", 1000),
    ],
  },
  finance: {
    key: "finance",
    table: "hq_finance",
    label: "Money record",
    plural: "Money",
    title: "category",
    status: "kind",
    summary: ["amount", "happened_on"],
    fields: [
      startup,
      { ...select("kind", "Type", FINANCE_KINDS, "expense"), required: true },
      { key: "amount", label: "Amount", type: "number", required: true, min: 0.01 },
      { key: "currency", label: "Currency", type: "currency", default: "INR" },
      { ...date("happened_on", "Date"), notNull: true },
      { ...line("category", "Category"), suggestions: ["Customer payment", "Operations", "Software subscription", "Marketing", "Legal", "Funding", "Other"] },
      customer,
      { key: "opportunity_id", label: "Opportunity", type: "ref", ref: "opportunities" },
      text("note", "Note"),
    ],
  },
}

export const RESOURCE_KEYS = Object.keys(RESOURCES) as ResourceKey[]
export const isResourceKey = (v: string): v is ResourceKey => Object.prototype.hasOwnProperty.call(RESOURCES, v)

export const optionLabel = (list: Option[] | undefined, value: unknown) =>
  list?.find((o) => o.value === value)?.label ?? (typeof value === "string" ? label(value) : "")

/** "INR 12,500" (Indian grouping for rupees). */
export function formatMoney(amount: number, currency: string) {
  // Paise are shown in full (1,499.50) or not at all.
  return `${currency} ${new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", { minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2 }).format(amount)}`
}

/** A record as the API returns it: the fields above plus these. */
export type HqRecord = {
  id: string
  startup_id?: string
  version: number
  deleted_at: string | null
  created_at: string
  updated_at: string
  [key: string]: unknown
}

export type LinkedItem = {
  id: string
  type: string
  title: string | null
  body: string | null
  url: string | null
  link_title: string | null
  files: { id: string; file_name: string; mime_type: string; size_bytes: number }[]
}

export type HqLink = {
  id: string
  item_id: string
  startup_id: string
  project_id: string | null
  customer_id: string | null
  experiment_id: string | null
  decision_id: string | null
  finance_id: string | null
  entry_id: string | null
  category: string
  pinned: boolean
  created_at: string
  item: LinkedItem
}

export const itemName = (i: Pick<LinkedItem, "type" | "title" | "link_title" | "body" | "url" | "files">) =>
  i.title?.trim() || i.link_title?.trim() || i.files?.[0]?.file_name || i.body?.trim().split("\n")[0]?.slice(0, 80) || i.url || label(i.type)

export type HqActivity = { id: string; startup_id: string; entity: string; entity_id: string; action: string; summary: string; created_at: string }

export type HqOverview = {
  startups: { total: number; active: number; validation: number; not_started: number; paused: number; archived: number }
  projects: { total: number; open: number }
  tasks: { open: number; overdue: number; blocked: number; completed: number }
  milestones: { open: number; done: number }
  experiments: { total: number; running: number; passed: number; failed: number }
  customers: { total: number; won: number }
  conversations: { total: number; last_30_days: number }
  opportunities: { open: number; value: Record<string, number> }
  money: { currency: string; revenue: number; expense: number; investment: number; month_revenue: number; month_expense: number }[]
  attention: { entity: string; id: string; startup_id: string; title: string; reason: string; due_on: string | null }[]
  priorities: { id: string; startup_id: string; title: string; priority: string; work_status: string; due_on: string | null }[]
  upcoming_milestones: { id: string; startup_id: string; title: string; status: string; due_on: string }[]
  activity: HqActivity[]
}

export type HqSearchHit = { entity: string; id: string; startup_id: string; title: string; snippet: string; updated_at: string }
