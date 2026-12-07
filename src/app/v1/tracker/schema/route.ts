import { requireUser } from "@/lib/api/auth"
import { handler, ok } from "@/lib/api/http"
import { CLOSED_STATUSES, TABS } from "@/lib/tracker/schema"

/** GET /v1/tracker/schema — the sheet's tabs, columns, dropdowns and date columns (the phone app builds its forms from it). */
export const GET = handler(async (request: Request) => {
  await requireUser(request)
  return ok({ tabs: TABS, closed_statuses: [...CLOSED_STATUSES], date_format: "DD-MMM-YYYY" }, 200, { "Cache-Control": "private, max-age=300" })
})
