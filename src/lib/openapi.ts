/**
 * OpenAPI 3.1 description of the /v1 API. Served at /v1/openapi.json. A unit test checks that every route file
 * under src/app/v1 has a matching path here, so the document cannot silently fall behind the code.
 */
import { RESOURCE_KEYS } from "@/lib/hq/schema"

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })
const json = (schema: object, description = "OK") => ({ description, content: { "application/json": { schema } } })
const err = { $ref: "#/components/responses/Error" }
const idParam = (name = "id") => ({ name, in: "path", required: true, schema: { type: "string", format: "uuid" } })
const body = (schema: object) => ({ required: true, content: { "application/json": { schema } } })
const errors = { 400: err, 401: err, 404: err }

export const openapi = {
  openapi: "3.1.0",
  info: {
    title: "DumpBox API",
    version: "1.0.0",
    description:
      "One API for every DumpBox client. Authenticate with `Authorization: Bearer <Supabase access token>`. " +
      "Errors use `{ error: { code, message, details? } }`. Lists use cursors; sync uses `/v1/changes`.",
  },
  servers: [{ url: "/" }],
  security: [{ bearer: [] }],
  tags: [
    { name: "Items" },
    { name: "Files" },
    { name: "Organize" },
    { name: "Search and sync" },
    { name: "Sharing" },
    { name: "Account" },
    { name: "Calendar and tasks" },
    { name: "Email" },
    { name: "Startup HQ" },
  ],
  paths: {
    "/v1/hq/schema": { get: { tags: ["Startup HQ"], summary: "Fields and choices for every record type", responses: { 200: json({ type: "object" }), ...errors } } },
    "/v1/hq/overview": {
      get: {
        tags: ["Startup HQ"],
        summary: "Counts, needs attention, priorities, upcoming milestones, recent history",
        parameters: [
          { name: "today", in: "query", schema: { type: "string", format: "date" } },
          { name: "tz", in: "query", schema: { type: "string", default: "Asia/Kolkata" } },
          { name: "startup_id", in: "query", schema: { type: "string", format: "uuid" }, description: "Only this startup" },
        ],
        responses: { 200: json({ type: "object" }), ...errors },
      },
    },
    "/v1/hq/search": {
      get: {
        tags: ["Startup HQ"],
        summary: "Search HQ records, startup tasks and linked captures",
        parameters: [
          { name: "q", in: "query", required: true, schema: { type: "string", maxLength: 100 } },
          { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100, default: 50 } },
        ],
        responses: { 200: json({ type: "object" }), ...errors },
      },
    },
    "/v1/agents/jobs": {
      get: { tags: ["Agents"], summary: "List agents (scheduled web monitors)", responses: { 200: json({ type: "object" }), ...errors } },
      post: {
        tags: ["Agents"],
        summary: "Create an agent (at most 20). Only query_prompt is ever sent to the AI.",
        requestBody: body({ type: "object", required: ["name", "query_prompt"], properties: { name: { type: "string" }, query_prompt: { type: "string", maxLength: 2000 }, schedule_cron: { type: "string", default: "0 7 * * *" }, timezone: { type: "string", default: "Asia/Kolkata" }, is_active: { type: "boolean" } } }),
        responses: { 201: json({ type: "object" }, "Created"), ...errors },
      },
    },
    "/v1/agents/jobs/{id}": {
      parameters: [idParam()],
      get: { tags: ["Agents"], summary: "One agent", responses: { 200: json({ type: "object" }), ...errors } },
      patch: { tags: ["Agents"], summary: "Edit, pause/resume, or reset_summary", requestBody: body({ type: "object" }), responses: { 200: json({ type: "object" }), 409: err, ...errors } },
      delete: { tags: ["Agents"], summary: "Delete the agent with its runs, updates and pending suggestions", responses: { 204: { description: "Deleted" }, ...errors } },
    },
    "/v1/agents/jobs/{id}/runs": {
      parameters: [idParam()],
      get: { tags: ["Agents"], summary: "Last 50 runs (quiet, updated, failed)", responses: { 200: json({ type: "object" }), ...errors } },
    },
    "/v1/agents/jobs/{id}/run": {
      parameters: [idParam()],
      post: { tags: ["Agents"], summary: "Run now (picked up within ~30 minutes)", responses: { 202: json({ type: "object" }, "Requested"), ...errors } },
    },
    "/v1/agents/briefs": {
      get: { tags: ["Agents"], summary: "Updates from agents, with their suggestions", parameters: ["unread", "job_id"].map((name) => ({ name, in: "query", schema: { type: "string" } })), responses: { 200: json({ type: "object" }), ...errors } },
      patch: { tags: ["Agents"], summary: "Mark every update read or unread", requestBody: body({ type: "object", required: ["is_read"] }), responses: { 200: json({ type: "object" }), ...errors } },
    },
    "/v1/agents/briefs/{id}": {
      parameters: [idParam()],
      patch: { tags: ["Agents"], summary: "Mark an update read or unread", requestBody: body({ type: "object", required: ["is_read"] }), responses: { 200: json({ type: "object" }), ...errors } },
      delete: { tags: ["Agents"], summary: "Delete an update (tasks already made stay)", responses: { 204: { description: "Deleted" }, ...errors } },
    },
    "/v1/agents/proposals": {
      get: { tags: ["Agents"], summary: "Suggested tasks and events", parameters: [{ name: "status", in: "query", schema: { type: "string", enum: ["pending", "approved", "dismissed"] } }], responses: { 200: json({ type: "object" }), ...errors } },
    },
    "/v1/agents/proposals/{id}/approve": {
      parameters: [idParam()],
      post: { tags: ["Agents"], summary: "Add the suggestion to the planner (idempotent). Optional edits: kind, title, date, time, list_id, time_zone", requestBody: body({ type: "object" }), responses: { 200: json({ type: "object" }, "Already approved"), 201: json({ type: "object" }, "Added"), 409: err, ...errors } },
    },
    "/v1/agents/proposals/{id}/dismiss": {
      parameters: [idParam()],
      post: { tags: ["Agents"], summary: "Dismiss the suggestion", responses: { 200: json({ type: "object" }), 409: err, ...errors } },
    },
    "/v1/agents/digest": {
      get: { tags: ["Agents"], summary: "This morning's digest and live counts", parameters: [{ name: "tz", in: "query", schema: { type: "string" } }], responses: { 200: json({ type: "object" }), ...errors } },
      post: { tags: ["Agents"], summary: "Mark the digest seen", requestBody: body({ type: "object", required: ["id"] }), responses: { 200: json({ type: "object" }), ...errors } },
    },
    "/v1/graph": {
      get: {
        tags: ["Graph"],
        summary: "Nodes and links for the graph view (no AI involved)",
        parameters: [{ name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 3000, default: 1500 } }],
        responses: { 200: json({ type: "object", properties: { nodes: { type: "array" }, links: { type: "array" }, truncated: { type: "boolean" } } }), ...errors },
      },
    },
    "/v1/hq/links": {
      get: {
        tags: ["Startup HQ"],
        summary: "Captures attached to HQ records",
        parameters: ["startup_id", "item_id", "project_id", "customer_id", "experiment_id", "decision_id", "finance_id", "entry_id", "category"].map((name) => ({ name, in: "query", schema: { type: "string" } })),
        responses: { 200: json({ type: "object" }), ...errors },
      },
      post: { tags: ["Startup HQ"], summary: "Attach a capture (idempotent)", requestBody: body({ type: "object", required: ["item_id"] }), responses: { 200: json({ type: "object" }, "Already linked"), 201: json({ type: "object" }, "Linked"), ...errors } },
    },
    "/v1/hq/links/{id}": {
      parameters: [idParam()],
      patch: { tags: ["Startup HQ"], summary: "Change category or pin", requestBody: body({ type: "object" }), responses: { 200: json({ type: "object" }), ...errors } },
      delete: { tags: ["Startup HQ"], summary: "Detach (the capture stays)", responses: { 204: { description: "Detached" }, ...errors } },
    },
    "/v1/hq/activity": {
      get: {
        tags: ["Startup HQ"],
        summary: "History and comments",
        parameters: ["startup_id", "entity_id", "limit"].map((name) => ({ name, in: "query", schema: { type: "string" } })),
        responses: { 200: json({ type: "object" }), ...errors },
      },
      post: { tags: ["Startup HQ"], summary: "Add a comment", requestBody: body({ type: "object", required: ["startup_id", "entity", "entity_id", "summary"] }), responses: { 201: json({ type: "object" }), ...errors } },
    },
    "/v1/hq/{resource}": {
      parameters: [{ name: "resource", in: "path", required: true, schema: { type: "string", enum: RESOURCE_KEYS } }],
      get: {
        tags: ["Startup HQ"],
        summary: "List records, newest first",
        parameters: ["startup_id", "project_id", "customer_id", "metric_id", "status", "q", "deleted", "limit", "cursor"].map((name) => ({ name, in: "query", schema: { type: "string" } })),
        responses: { 200: json({ type: "object", properties: { records: { type: "array", items: { type: "object" } }, next_cursor: { type: ["string", "null"] } } }), ...errors },
      },
      post: { tags: ["Startup HQ"], summary: "Create (idempotent when `id` is sent); fields per GET /v1/hq/schema", requestBody: body({ type: "object" }), responses: { 200: json({ type: "object" }, "Already existed"), 201: json({ type: "object" }, "Created"), ...errors } },
    },
    "/v1/hq/{resource}/{id}": {
      parameters: [{ name: "resource", in: "path", required: true, schema: { type: "string", enum: RESOURCE_KEYS } }, idParam()],
      get: { tags: ["Startup HQ"], summary: "One record", responses: { 200: json({ type: "object" }), ...errors } },
      patch: { tags: ["Startup HQ"], summary: "Change fields (send `base_version`); `deleted: false` restores", requestBody: body({ type: "object" }), responses: { 200: json({ type: "object" }), 409: err, ...errors } },
      delete: { tags: ["Startup HQ"], summary: "Move to the bin (90 days)", responses: { 200: json({ type: "object" }), ...errors } },
    },
    "/v1/items": {
      get: {
        tags: ["Items"],
        summary: "Feed (newest first)",
        parameters: [
          { name: "view", in: "query", schema: { type: "string", enum: ["feed", "pinned", "starred", "archived", "trash"], default: "feed" } },
          { name: "type", in: "query", description: "Comma-separated item types", schema: { type: "string" } },
          { name: "tag", in: "query", schema: { type: "string", format: "uuid" } },
          { name: "collection", in: "query", schema: { type: "string", format: "uuid" } },
          { name: "cursor", in: "query", schema: { type: "string" } },
          { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100, default: 40 } },
        ],
        responses: {
          200: json({ type: "object", properties: { items: { type: "array", items: ref("Item") }, next_cursor: { type: ["string", "null"] } } }),
          ...errors,
        },
      },
      post: {
        tags: ["Items"],
        summary: "Capture an item (idempotent when `id` is sent)",
        requestBody: body(ref("CreateItem")),
        responses: {
          200: json({ type: "object", properties: { item: ref("Item"), created: { const: false } } }, "Already existed"),
          201: json({ type: "object", properties: { item: ref("Item"), created: { const: true } } }, "Created"),
          ...errors,
        },
      },
    },
    "/v1/items/{id}": {
      parameters: [idParam()],
      get: { tags: ["Items"], summary: "One item", responses: { 200: json({ type: "object", properties: { item: ref("Item") } }), ...errors } },
      patch: {
        tags: ["Items"],
        summary: "Edit fields (send only what changed)",
        requestBody: body(ref("UpdateItem")),
        responses: {
          200: json({ type: "object", properties: { item: ref("Item"), merged: { type: "boolean" } } }),
          410: err,
          ...errors,
        },
      },
      delete: {
        tags: ["Items"],
        summary: "Move to trash, or remove for good with ?permanent=true",
        parameters: [{ name: "permanent", in: "query", schema: { type: "boolean" } }],
        responses: { 200: json({ type: "object", properties: { item: ref("Item") } }), 204: { description: "Removed" }, ...errors },
      },
    },
    "/v1/items/{id}/restore": {
      parameters: [idParam()],
      post: { tags: ["Items"], summary: "Restore from trash", responses: { 200: json({ type: "object", properties: { item: ref("Item") } }), ...errors } },
    },
    "/v1/items/{id}/versions": {
      parameters: [idParam()],
      get: {
        tags: ["Items"],
        summary: "Previous 10 versions of a note",
        responses: {
          200: json({
            type: "object",
            properties: {
              versions: {
                type: "array",
                items: {
                  type: "object",
                  properties: { version: { type: "integer" }, title: { type: ["string", "null"] }, body: { type: ["string", "null"] }, created_at: { type: "string" } },
                },
              },
            },
          }),
          ...errors,
        },
      },
    },
    "/v1/items/{id}/tags": {
      parameters: [idParam()],
      put: {
        tags: ["Organize"],
        summary: "Set the item's tags by name",
        requestBody: body({ type: "object", required: ["tags"], properties: { tags: { type: "array", items: { type: "string", maxLength: 50 }, maxItems: 20 } } }),
        responses: { 200: json({ type: "object", properties: { item: ref("Item") } }), ...errors },
      },
    },
    "/v1/items/{id}/collections": {
      parameters: [idParam()],
      put: {
        tags: ["Organize"],
        summary: "Set the item's collections",
        requestBody: body({
          type: "object",
          required: ["collection_ids"],
          properties: { collection_ids: { type: "array", items: { type: "string", format: "uuid" } } },
        }),
        responses: { 200: json({ type: "object", properties: { item: ref("Item") } }), ...errors },
      },
    },
    "/v1/items/{id}/files": {
      parameters: [idParam()],
      post: {
        tags: ["Files"],
        summary: "Register an uploaded file (step 3)",
        requestBody: body({
          type: "object",
          required: ["file_id", "storage_path", "file_name", "mime_type"],
          properties: {
            file_id: { type: "string", format: "uuid" },
            storage_path: { type: "string" },
            file_name: { type: "string" },
            mime_type: { type: "string" },
            sha256: { type: "string" },
            width: { type: "integer" },
            height: { type: "integer" },
          },
        }),
        responses: { 200: json({ type: "object", properties: { item: ref("Item") } }), 201: json({ type: "object", properties: { item: ref("Item") } }), 415: err, ...errors },
      },
    },
    "/v1/items/bulk": {
      post: {
        tags: ["Organize"],
        summary: "One action on many items",
        requestBody: body({
          type: "object",
          required: ["ids", "action"],
          properties: {
            ids: { type: "array", items: { type: "string", format: "uuid" }, maxItems: 200 },
            action: {
              type: "string",
              enum: ["pin", "unpin", "star", "unstar", "archive", "unarchive", "delete", "restore", "add_tags", "remove_tags", "add_to_collection", "remove_from_collection"],
            },
            tags: { type: "array", items: { type: "string" } },
            collection_id: { type: "string", format: "uuid" },
          },
        }),
        responses: { 200: json({ type: "object", properties: { items: { type: "array", items: ref("Item") }, affected: { type: "integer" } } }), ...errors },
      },
    },
    "/v1/uploads": {
      post: {
        tags: ["Files"],
        summary: "Get a signed upload URL (step 1); then PUT the bytes to it (step 2)",
        requestBody: body({
          type: "object",
          required: ["item_id", "file_name", "mime_type", "size_bytes"],
          properties: {
            item_id: { type: "string", format: "uuid" },
            file_name: { type: "string" },
            mime_type: { type: "string" },
            size_bytes: { type: "integer" },
            sha256: { type: "string", description: "Hex SHA-256, enables duplicate detection" },
          },
        }),
        responses: {
          201: json({
            type: "object",
            properties: {
              file_id: { type: "string" },
              storage_path: { type: "string" },
              upload_url: { type: "string" },
              upload_token: { type: "string" },
              max_bytes: { type: "integer" },
              duplicate_of: { type: ["object", "null"], properties: { item_id: { type: "string" }, file_id: { type: "string" } } },
            },
          }),
          413: err,
          415: err,
          ...errors,
        },
      },
    },
    "/v1/files/{id}": {
      parameters: [idParam()],
      get: {
        tags: ["Files"],
        summary: "Short-lived view and download URLs",
        responses: {
          200: json({ type: "object", properties: { view_url: { type: "string" }, download_url: { type: "string" }, expires_in: { type: "integer" } } }),
          ...errors,
        },
      },
      delete: { tags: ["Files"], summary: "Remove a file", responses: { 204: { description: "Removed" }, ...errors } },
    },
    "/v1/tags": {
      get: { tags: ["Organize"], summary: "List tags", responses: { 200: json({ type: "object", properties: { tags: { type: "array", items: ref("Tag") } } }), ...errors } },
      post: {
        tags: ["Organize"],
        summary: "Create a tag",
        requestBody: body({ type: "object", required: ["name"], properties: { name: { type: "string" }, color: { type: "string", pattern: "^#[0-9a-fA-F]{6}$" } } }),
        responses: { 201: json({ type: "object", properties: { tag: ref("Tag") } }), 409: err, ...errors },
      },
    },
    "/v1/tags/{id}": {
      parameters: [idParam()],
      patch: {
        tags: ["Organize"],
        summary: "Rename or recolour a tag",
        requestBody: body({ type: "object", properties: { name: { type: "string" }, color: { type: "string" } } }),
        responses: { 200: json({ type: "object", properties: { tag: ref("Tag") } }), 409: err, ...errors },
      },
      delete: { tags: ["Organize"], summary: "Delete a tag (items stay)", responses: { 204: { description: "Deleted" }, ...errors } },
    },
    "/v1/planner/lists": {
      get: { tags: ["Calendar and tasks"], summary: "Calendars and task lists (defaults created on first use)", responses: { 200: json({ type: "object", properties: { lists: { type: "array", items: ref("PlannerList") } } }), ...errors } },
      post: {
        tags: ["Calendar and tasks"],
        summary: "Create a calendar or task list",
        requestBody: body({ type: "object", required: ["kind", "name"], properties: { kind: { enum: ["calendar", "tasks"] }, name: { type: "string" }, color: { type: "string" } } }),
        responses: { 201: json({ type: "object", properties: { list: ref("PlannerList") } }), 409: err, ...errors },
      },
    },
    "/v1/planner/lists/{id}": {
      parameters: [idParam()],
      patch: {
        tags: ["Calendar and tasks"],
        summary: "Rename, recolour, hide or reorder a list",
        requestBody: body({ type: "object", properties: { name: { type: "string" }, color: { type: "string" }, hidden: { type: "boolean" }, position: { type: "integer" } } }),
        responses: { 200: json({ type: "object", properties: { list: ref("PlannerList") } }), ...errors },
      },
      delete: { tags: ["Calendar and tasks"], summary: "Delete a list; its entries go to the bin (not the defaults)", responses: { 204: { description: "Deleted" }, 409: err, ...errors } },
    },
    "/v1/planner/entries": {
      get: {
        tags: ["Calendar and tasks"],
        summary: "Entries overlapping a date range (plus every repeating entry), or all entries",
        parameters: [
          { name: "from", in: "query", schema: { type: "string", format: "date" } },
          { name: "to", in: "query", schema: { type: "string", format: "date" } },
          { name: "kind", in: "query", schema: { enum: ["event", "task"] } },
        ],
        responses: { 200: json({ type: "object", properties: { entries: { type: "array", items: ref("Entry") } } }), ...errors },
      },
      post: {
        tags: ["Calendar and tasks"],
        summary: "Create an event or task (idempotent when `id` is sent)",
        requestBody: body(ref("EntryInput")),
        responses: { 200: json({ type: "object", properties: { entry: ref("Entry"), created: { const: false } } }, "Already existed"), 201: json({ type: "object", properties: { entry: ref("Entry"), created: { const: true } } }, "Created"), ...errors },
      },
    },
    "/v1/planner/entries/{id}": {
      parameters: [idParam()],
      get: { tags: ["Calendar and tasks"], summary: "One entry", responses: { 200: json({ type: "object", properties: { entry: ref("Entry") } }), ...errors } },
      patch: {
        tags: ["Calendar and tasks"],
        summary: "Change an entry; `completed: true` on a repeating task returns `next_entry`; `deleted: false` restores",
        requestBody: body({ allOf: [ref("EntryInput")], properties: { deleted: { type: "boolean" }, base_version: { type: "integer" } } }),
        responses: { 200: json({ type: "object", properties: { entry: ref("Entry"), next_entry: { oneOf: [ref("Entry"), { type: "null" }] }, merged: { type: "boolean" } } }), ...errors },
      },
      delete: { tags: ["Calendar and tasks"], summary: "Move to the bin (with subtasks)", responses: { 200: json({ type: "object", properties: { entry: ref("Entry") } }), ...errors } },
    },
    "/v1/planner/changes": {
      get: {
        tags: ["Calendar and tasks"],
        summary: "Sync: entries changed since a token, plus all lists",
        parameters: [{ name: "since", in: "query", schema: { type: "string" } }, { name: "limit", in: "query", schema: { type: "integer", maximum: 500 } }],
        responses: {
          200: json({
            type: "object",
            properties: { entries: { type: "array", items: ref("Entry") }, lists: { type: "array", items: ref("PlannerList") }, next_since: { type: ["string", "null"] }, has_more: { type: "boolean" }, reset: { type: "boolean" } },
          }),
          ...errors,
        },
      },
    },
    "/v1/planner/parse": {
      post: {
        tags: ["Calendar and tasks"],
        summary: "Quick add: read text like “Dentist tomorrow 5pm remind me 1h before”",
        requestBody: body({ type: "object", required: ["text"], properties: { text: { type: "string" }, time_zone: { type: "string" }, now: { type: "string", format: "date-time" }, kind: { enum: ["event", "task"] } } }),
        responses: { 200: json({ type: "object", properties: { parsed: { type: "object" }, entry: { type: "object" } } }), ...errors },
      },
    },
    "/v1/planner/import": {
      post: {
        tags: ["Calendar and tasks"],
        summary: "Import JSON (DumpBox, Google Calendar/Tasks, simple objects), .ics or text lines; `dry_run` previews",
        requestBody: body({ type: "object", properties: { text: { type: "string" }, data: {}, dry_run: { type: "boolean" }, time_zone: { type: "string" }, default_kind: { enum: ["event", "task"] }, calendar_id: { type: "string" }, list_id: { type: "string" } } }),
        responses: { 200: json({ type: "object", properties: { format: { type: "string" }, events: { type: "integer" }, tasks: { type: "integer" }, created: { type: "integer" }, updated: { type: "integer" }, errors: { type: "array", items: { type: "string" } } } }), ...errors },
      },
    },
    "/v1/planner/export": {
      get: {
        tags: ["Calendar and tasks"],
        summary: "Export every event and task as JSON or .ics",
        parameters: [{ name: "format", in: "query", schema: { enum: ["json", "ics"], default: "json" } }, { name: "list", in: "query", schema: { type: "string", format: "uuid" } }],
        responses: { 200: { description: "The file", content: { "application/json": { schema: { type: "object" } }, "text/calendar": { schema: { type: "string" } } } }, ...errors },
      },
    },
    "/v1/planner/feed-token": {
      get: { tags: ["Calendar and tasks"], summary: "Secret calendar addresses (labels and dates, not the tokens)", responses: { 200: json({ type: "object", properties: { active: { type: "boolean" }, addresses: { type: "array", items: { type: "object" } } } }), ...errors } },
      post: {
        tags: ["Calendar and tasks"],
        summary: "Make a secret calendar address for one device or app (token shown once)",
        requestBody: body({ type: "object", properties: { label: { type: "string" } } }),
        responses: { 201: json({ type: "object", properties: { id: { type: "string" }, label: { type: "string" }, token: { type: "string" }, json_url: { type: "string" }, ics_url: { type: "string" } } }), ...errors },
      },
      delete: { tags: ["Calendar and tasks"], summary: "Turn one address off (`?id=`), or all", parameters: [{ name: "id", in: "query", schema: { type: "string", format: "uuid" } }], responses: { 204: { description: "Off" }, ...errors } },
    },
    "/v1/planner/feed": {
      get: {
        tags: ["Calendar and tasks"],
        summary: "Read-only calendar by secret token (no sign-in): JSON for the phone, .ics for calendar apps",
        security: [],
        parameters: [{ name: "token", in: "query", required: true, schema: { type: "string" } }, { name: "format", in: "query", schema: { enum: ["json", "ics"] } }],
        responses: { 200: { description: "Entries, lists and preferences (JSON) or a calendar (.ics)" }, 404: err },
      },
    },
    "/v1/email/import": {
      post: {
        tags: ["Email"],
        summary: "Import conversations from the Gmail script (authenticated with an import key, not a sign-in)",
        description: "`Authorization: Bearer <import key>`. Up to 50 conversations and 4 MB per request. Same Gmail thread updates the same conversation; conversations deleted in DumpBox are skipped.",
        requestBody: body({ type: "object", required: ["threads"], properties: { threads: { type: "array", items: { type: "object" } } } }),
        responses: { 200: json({ type: "object", properties: { created: { type: "integer" }, updated: { type: "integer" }, skipped: { type: "integer" }, messages: { type: "integer" } } }), ...errors },
      },
    },
    "/v1/email/import-keys": {
      get: { tags: ["Email"], summary: "Import keys for the Gmail script (labels and dates, not the keys)", responses: { 200: json({ type: "object", properties: { keys: { type: "array", items: { type: "object" } } } }), ...errors } },
      post: {
        tags: ["Email"],
        summary: "Make an import key (shown once; at most 5)",
        requestBody: body({ type: "object", properties: { label: { type: "string" } } }),
        responses: { 201: json({ type: "object", properties: { id: { type: "string" }, label: { type: "string" }, key: { type: "string" }, api_url: { type: "string" } } }), ...errors },
      },
      delete: { tags: ["Email"], summary: "Turn one key off (`?id=`), or all", parameters: [{ name: "id", in: "query", schema: { type: "string", format: "uuid" } }], responses: { 204: { description: "Off" }, ...errors } },
    },
    "/v1/email/counts": {
      get: { tags: ["Email"], summary: "Counts per label, priority and view for the Email sidebar", responses: { 200: json({ type: "object" }), ...errors } },
    },
    "/v1/email/threads": {
      get: {
        tags: ["Email"],
        summary: "Conversations, newest activity first",
        parameters: [
          { name: "view", in: "query", schema: { enum: ["inbox", "new", "unread", "starred", "pinned", "archived"], default: "inbox" } },
          { name: "label", in: "query", schema: { type: "string" } },
          { name: "priority", in: "query", schema: { type: "integer", minimum: 1, maximum: 3 } },
          { name: "q", in: "query", schema: { type: "string" } },
          { name: "cursor", in: "query", schema: { type: "string" } },
          { name: "limit", in: "query", schema: { type: "integer", default: 50, maximum: 100 } },
        ],
        responses: { 200: json({ type: "object", properties: { threads: { type: "array", items: { type: "object" } }, next_cursor: { type: ["string", "null"] } } }), ...errors },
      },
    },
    "/v1/email/threads/{id}": {
      get: { tags: ["Email"], summary: "One conversation with all its messages (marks it opened)", parameters: [idParam()], responses: { 200: json({ type: "object" }), ...errors } },
      patch: {
        tags: ["Email"],
        summary: "Pin or archive in DumpBox (Gmail is not changed)",
        parameters: [idParam()],
        requestBody: body({ type: "object", properties: { pinned: { type: "boolean" }, archived: { type: "boolean" } } }),
        responses: { 200: json({ type: "object" }), ...errors },
      },
      delete: { tags: ["Email"], summary: "Delete from DumpBox for good (it is not imported again; Gmail is not changed)", parameters: [idParam()], responses: { 204: { description: "Deleted" }, ...errors } },
    },
    "/v1/tracker/schema": {
      get: { tags: ["Applications"], summary: "The job-search sheet's tabs, columns, dropdowns and date columns", responses: { 200: json({ type: "object" }), ...errors } },
    },
    "/v1/tracker/rows": {
      get: {
        tags: ["Applications"],
        summary: "Rows of one tab (newest ID first), or follow-ups due (`due=1`, any tab)",
        parameters: [
          { name: "tab", in: "query", schema: { enum: ["ai", "contract", "startup", "cold", "manual"] } },
          { name: "status", in: "query", schema: { type: "string" } },
          { name: "q", in: "query", schema: { type: "string" } },
          { name: "due", in: "query", schema: { enum: ["1"] } },
          { name: "today", in: "query", schema: { type: "string", format: "date" } },
        ],
        responses: { 200: json({ type: "object", properties: { rows: { type: "array", items: { type: "object" } }, today: { type: "string" } } }), ...errors },
      },
      post: {
        tags: ["Applications"],
        summary: "Add an opportunity (next ID, first status; same link or company + role updates that row instead); it then goes to the sheet",
        requestBody: body({ type: "object", required: ["tab", "data"], properties: { tab: { type: "string" }, data: { type: "object", additionalProperties: { type: "string" } } } }),
        responses: { 201: json({ type: "object" }), 200: json({ type: "object" }), ...errors },
      },
    },
    "/v1/tracker/rows/{id}": {
      get: { tags: ["Applications"], summary: "One row", parameters: [idParam()], responses: { 200: json({ type: "object" }), ...errors } },
      patch: {
        tags: ["Applications"],
        summary: "Change some columns (sheet dropdown values, DD-MMM-YYYY dates); refused with 409 if `base_version` is stale",
        parameters: [idParam()],
        requestBody: body({ type: "object", required: ["data"], properties: { data: { type: "object", additionalProperties: { type: "string" } }, base_version: { type: "integer" } } }),
        responses: { 200: json({ type: "object" }), ...errors },
      },
    },
    "/v1/tracker/summary": {
      get: { tags: ["Applications"], summary: "Counts per tab and status, follow-ups due, rows waiting for the sheet, last sheet sync", parameters: [{ name: "today", in: "query", schema: { type: "string", format: "date" } }], responses: { 200: json({ type: "object" }), ...errors } },
    },
    "/v1/tracker/sync-keys": {
      get: { tags: ["Applications"], summary: "Sync keys for the sheet script (labels and dates, not the keys)", responses: { 200: json({ type: "object" }), ...errors } },
      post: { tags: ["Applications"], summary: "Make a sync key (shown once; at most 5)", requestBody: body({ type: "object", properties: { label: { type: "string" } } }), responses: { 201: json({ type: "object" }), ...errors } },
      delete: { tags: ["Applications"], summary: "Turn one key off (`?id=`), or all", parameters: [{ name: "id", in: "query", schema: { type: "string", format: "uuid" } }], responses: { 204: { description: "Off" }, ...errors } },
    },
    "/v1/tracker/sync/push": {
      post: {
        tags: ["Applications"],
        summary: "Sheet script: send rows (`Authorization: Bearer <sync key>`); `all_ids` on a full sync's last batch hides rows deleted in the sheet",
        security: [],
        requestBody: body({ type: "object", required: ["tab", "rows"], properties: { tab: { type: "string" }, rows: { type: "array", items: { type: "object" } }, all_ids: { type: "array", items: { type: "string" } } } }),
        responses: { 200: json({ type: "object" }), ...errors },
      },
    },
    "/v1/tracker/sync/pull": {
      get: { tags: ["Applications"], summary: "Sheet script: rows changed in DumpBox the sheet does not have yet, each with `base` (the last agreed copy), plus `max_ids` per tab", security: [], responses: { 200: json({ type: "object" }), ...errors } },
    },
    "/v1/tracker/sync/ack": {
      post: {
        tags: ["Applications"],
        summary: "Sheet script: these rows were written (with the ID and sheet row they got; `merged` when folded into a row the sheet already had)",
        security: [],
        requestBody: body({ type: "object", required: ["items"], properties: { items: { type: "array", items: { type: "object" } } } }),
        responses: { 200: json({ type: "object" }), ...errors },
      },
    },
    "/v1/collections": {
      get: {
        tags: ["Organize"],
        summary: "List collections",
        responses: { 200: json({ type: "object", properties: { collections: { type: "array", items: ref("Collection") } } }), ...errors },
      },
      post: {
        tags: ["Organize"],
        summary: "Create a collection",
        requestBody: body({ type: "object", required: ["name"], properties: { name: { type: "string" }, description: { type: "string" } } }),
        responses: { 201: json({ type: "object", properties: { collection: ref("Collection") } }), 409: err, ...errors },
      },
    },
    "/v1/collections/{id}": {
      parameters: [idParam()],
      patch: {
        tags: ["Organize"],
        summary: "Rename a collection",
        requestBody: body({ type: "object", properties: { name: { type: "string" }, description: { type: "string" } } }),
        responses: { 200: json({ type: "object", properties: { collection: ref("Collection") } }), 409: err, ...errors },
      },
      delete: { tags: ["Organize"], summary: "Delete a collection (items stay)", responses: { 204: { description: "Deleted" }, ...errors } },
    },
    "/v1/search": {
      get: {
        tags: ["Search and sync"],
        summary: "Keyword search with typo tolerance and filters",
        parameters: [
          { name: "q", in: "query", schema: { type: "string" } },
          { name: "type", in: "query", schema: { type: "string" } },
          { name: "tags", in: "query", description: "Comma-separated tag ids (all must match)", schema: { type: "string" } },
          { name: "collection", in: "query", schema: { type: "string", format: "uuid" } },
          { name: "starred", in: "query", schema: { type: "boolean" } },
          { name: "from", in: "query", schema: { type: "string", format: "date-time" } },
          { name: "to", in: "query", schema: { type: "string", format: "date-time" } },
          { name: "include_archived", in: "query", schema: { type: "boolean", default: true } },
          { name: "limit", in: "query", schema: { type: "integer", default: 30 } },
          { name: "offset", in: "query", schema: { type: "integer", default: 0 } },
        ],
        responses: {
          200: json({
            type: "object",
            properties: {
              results: {
                type: "array",
                items: { type: "object", properties: { item: ref("Item"), highlight: { type: "string" }, rank: { type: "number" } } },
              },
              next_offset: { type: ["integer", "null"] },
            },
          }),
          ...errors,
        },
      },
    },
    "/v1/changes": {
      get: {
        tags: ["Search and sync"],
        summary: "Everything changed since a sync token",
        parameters: [
          { name: "since", in: "query", schema: { type: "string" } },
          { name: "start", in: "query", description: "`now`: return only a token at the present", schema: { type: "string", enum: ["now"] } },
          { name: "limit", in: "query", schema: { type: "integer", maximum: 500, default: 500 } },
        ],
        responses: {
          200: json({
            type: "object",
            properties: {
              items: { type: "array", items: ref("Item") },
              deleted_ids: { type: "array", items: { type: "string" } },
              next_since: { type: ["string", "null"] },
              has_more: { type: "boolean" },
              reset: { type: "boolean", description: "Drop the local cache and sync again without `since`" },
              server_time: { type: "string" },
            },
          }),
          ...errors,
        },
      },
    },
    "/v1/shares": {
      get: { tags: ["Sharing"], summary: "List share links", responses: { 200: json({ type: "object", properties: { shares: { type: "array", items: ref("Share") } } }), ...errors } },
      post: {
        tags: ["Sharing"],
        summary: "Create a private link (the URL is shown once)",
        requestBody: body({
          type: "object",
          properties: {
            item_id: { type: "string", format: "uuid" },
            collection_id: { type: "string", format: "uuid" },
            expires_in_days: { type: "integer", minimum: 1, maximum: 365 },
            allow_download: { type: "boolean", default: true },
          },
        }),
        responses: { 201: json({ type: "object", properties: { share: ref("Share"), url: { type: "string" } } }), 410: err, ...errors },
      },
    },
    "/v1/shares/{id}": {
      parameters: [idParam()],
      delete: { tags: ["Sharing"], summary: "Revoke a link", responses: { 200: json({ type: "object", properties: { share: ref("Share") } }), ...errors } },
    },
    "/v1/public/shares/{token}": {
      parameters: [{ name: "token", in: "path", required: true, schema: { type: "string" } }],
      get: {
        tags: ["Sharing"],
        summary: "Open a shared link (no sign-in)",
        security: [],
        responses: {
          200: json({
            type: "object",
            properties: {
              kind: { type: "string", enum: ["item", "collection"] },
              collection_name: { type: ["string", "null"] },
              allow_download: { type: "boolean" },
              items: { type: "array", items: { type: "object" } },
            },
          }),
          404: err,
        },
      },
    },
    "/v1/me": {
      get: { tags: ["Account"], summary: "Profile and usage", responses: { 200: json({ type: "object" }), 401: err } },
      patch: {
        tags: ["Account"],
        summary: "Update name and time zone",
        requestBody: body({ type: "object", properties: { name: { type: "string" }, time_zone: { type: "string" } } }),
        responses: { 200: json({ type: "object" }), ...errors },
      },
      delete: {
        tags: ["Account"],
        summary: "Delete the account and all data",
        requestBody: body({ type: "object", required: ["confirm"], properties: { confirm: { const: "DELETE" } } }),
        responses: { 204: { description: "Deleted" }, ...errors },
      },
    },
    "/v1/export": {
      get: {
        tags: ["Account"],
        summary: "Export everything as JSON, 500 items per page",
        parameters: [{ name: "page", in: "query", schema: { type: "integer", minimum: 0, default: 0 } }],
        responses: { 200: json({ type: "object", properties: { next_page: { type: ["integer", "null"] } } }), 401: err },
      },
    },
    "/v1/health": {
      get: { tags: ["Account"], summary: "Liveness", security: [], responses: { 200: json({ type: "object" }) } },
    },
    "/v1/internal/purge": {
      get: {
        tags: ["Account"],
        summary: "Daily trash purge (cron only, Bearer CRON_SECRET)",
        responses: { 200: json({ type: "object" }), 401: err },
      },
    },
    "/v1/openapi.json": {
      get: { tags: ["Account"], summary: "This document", security: [], responses: { 200: json({ type: "object" }) } },
    },
  },
  components: {
    securitySchemes: { bearer: { type: "http", scheme: "bearer", description: "Supabase access token" } },
    responses: {
      Error: {
        description: "Error",
        content: {
          "application/json": {
            schema: {
              type: "object",
              properties: {
                error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" }, details: {} }, required: ["code", "message"] },
              },
            },
          },
        },
      },
    },
    schemas: {
      Item: {
        type: "object",
        properties: {
          id: { type: "string", format: "uuid" },
          type: { type: "string", enum: ["note", "link", "file", "image", "location", "voice"] },
          title: { type: ["string", "null"] },
          body: { type: ["string", "null"] },
          source: { type: "string" },
          url: { type: ["string", "null"] },
          link: {
            type: ["object", "null"],
            properties: { title: { type: ["string", "null"] }, description: { type: ["string", "null"] }, image_url: { type: ["string", "null"] }, site: { type: ["string", "null"] } },
          },
          location: {
            type: ["object", "null"],
            properties: { latitude: { type: "number" }, longitude: { type: "number" }, label: { type: ["string", "null"] } },
          },
          pinned: { type: "boolean" },
          starred: { type: "boolean" },
          archived_at: { type: ["string", "null"] },
          deleted_at: { type: ["string", "null"] },
          version: { type: "integer" },
          created_at: { type: "string" },
          updated_at: { type: "string" },
          tags: { type: "array", items: { type: "object", properties: { id: { type: "string" }, name: { type: "string" }, color: { type: ["string", "null"] } } } },
          collection_ids: { type: "array", items: { type: "string" } },
          files: { type: "array", items: ref("File") },
        },
      },
      File: {
        type: "object",
        properties: {
          id: { type: "string" },
          file_name: { type: "string" },
          mime_type: { type: "string" },
          size_bytes: { type: "integer" },
          sha256: { type: ["string", "null"] },
          width: { type: ["integer", "null"] },
          height: { type: ["integer", "null"] },
          created_at: { type: "string" },
        },
      },
      CreateItem: {
        type: "object",
        required: ["type"],
        properties: {
          id: { type: "string", format: "uuid", description: "Client-generated; makes retries safe" },
          type: { type: "string", enum: ["note", "link", "file", "image", "location", "voice"] },
          title: { type: "string" },
          body: { type: "string" },
          url: { type: "string" },
          latitude: { type: "number" },
          longitude: { type: "number" },
          location_label: { type: "string" },
          source: { type: "string", enum: ["web", "android", "ios", "desktop", "extension", "api"] },
          captured_at: { type: "string", format: "date-time" },
          pinned: { type: "boolean" },
          starred: { type: "boolean" },
          tags: { type: "array", items: { type: "string" } },
          collection_ids: { type: "array", items: { type: "string", format: "uuid" } },
        },
      },
      UpdateItem: {
        type: "object",
        properties: {
          title: { type: ["string", "null"] },
          body: { type: ["string", "null"] },
          location_label: { type: ["string", "null"] },
          pinned: { type: "boolean" },
          starred: { type: "boolean" },
          archived: { type: "boolean" },
          base_version: { type: "integer" },
        },
      },
      Tag: {
        type: "object",
        properties: { id: { type: "string" }, name: { type: "string" }, color: { type: ["string", "null"] }, item_count: { type: "integer" } },
      },
      PlannerList: {
        type: "object",
        properties: { id: { type: "string" }, kind: { enum: ["calendar", "tasks"] }, name: { type: "string" }, color: { type: "string" }, is_default: { type: "boolean" }, hidden: { type: "boolean" }, position: { type: "integer" }, version: { type: "integer" } },
      },
      EntryInput: {
        type: "object",
        required: ["kind", "title"],
        properties: {
          id: { type: "string", format: "uuid" },
          kind: { enum: ["event", "task"] },
          title: { type: "string" },
          list_id: { type: ["string", "null"] },
          parent_id: { type: ["string", "null"], description: "Subtask of this task" },
          notes: { type: ["string", "null"] },
          location: { type: ["string", "null"] },
          all_day: { type: "boolean" },
          start_at: { type: ["string", "null"], format: "date-time" },
          end_at: { type: ["string", "null"], format: "date-time" },
          start_date: { type: ["string", "null"], format: "date" },
          end_date: { type: ["string", "null"], format: "date", description: "Inclusive" },
          time_zone: { type: ["string", "null"] },
          rrule: { type: ["string", "null"], description: "RFC 5545 subset: FREQ, INTERVAL, BYDAY, BYMONTHDAY, BYMONTH, COUNT, UNTIL" },
          exdates: { type: "array", items: { type: "string" } },
          reminders: { type: "array", items: { type: "integer" }, description: "Minutes before (max 5, up to 4 weeks)" },
          color: { type: ["string", "null"] },
          completed: { type: "boolean" },
          starred: { type: "boolean" },
          position: { type: "number" },
          source_item_id: { type: ["string", "null"] },
          external_id: { type: ["string", "null"] },
        },
      },
      Entry: {
        allOf: [{ $ref: "#/components/schemas/EntryInput" }],
        properties: { completed_at: { type: ["string", "null"] }, deleted_at: { type: ["string", "null"] }, version: { type: "integer" }, created_at: { type: "string" }, updated_at: { type: "string" } },
      },
      Collection: {
        type: "object",
        properties: {
          id: { type: "string" },
          name: { type: "string" },
          description: { type: ["string", "null"] },
          item_count: { type: "integer" },
          created_at: { type: "string" },
          updated_at: { type: "string" },
        },
      },
      Share: {
        type: "object",
        properties: {
          id: { type: "string" },
          item_id: { type: ["string", "null"] },
          collection_id: { type: ["string", "null"] },
          allow_download: { type: "boolean" },
          expires_at: { type: ["string", "null"] },
          open_count: { type: "integer" },
          last_opened_at: { type: ["string", "null"] },
          revoked_at: { type: ["string", "null"] },
          created_at: { type: "string" },
          active: { type: "boolean" },
        },
      },
    },
  },
} as const
