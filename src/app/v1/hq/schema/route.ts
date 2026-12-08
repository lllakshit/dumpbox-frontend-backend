import { requireUser } from "@/lib/api/auth"
import { handler, ok } from "@/lib/api/http"
import { LINK_CATEGORIES, PRIORITIES, RESOURCES, TASK_STATUSES } from "@/lib/hq/schema"

/** GET /v1/hq/schema — fields and choices for every record type, so clients can draw their own forms. */
export const GET = handler(async (request: Request) => {
  await requireUser(request)
  return ok({ resources: RESOURCES, task_statuses: TASK_STATUSES, priorities: PRIORITIES, link_categories: LINK_CATEGORIES })
})
