import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { companyRoleKey, formatSheetDate, normalizeUrl, parseSheetDate, TABS } from "@/lib/tracker/schema"
import { fillTrackerScript, sheetIdFrom } from "@/lib/tracker/script"

const script = readFileSync(join(process.cwd(), "public/dumpbox-tracker.gs"), "utf8")

describe("sheet dates", () => {
  it("reads the forms a sheet or a person writes", () => {
    expect(parseSheetDate("07-Dec-2026")).toBe("2026-12-07")
    expect(parseSheetDate("7-dec-26")).toBe("2026-12-07")
    expect(parseSheetDate("7 December 2026")).toBe("2026-12-07")
    expect(parseSheetDate("Dec 7, 2026")).toBe("2026-12-07")
    expect(parseSheetDate("2026-12-07")).toBe("2026-12-07")
    expect(parseSheetDate("07/12/2026")).toBe("2026-12-07") // day first
    expect(parseSheetDate("31-Feb-2026")).toBeNull()
    expect(parseSheetDate("next week")).toBeNull()
    expect(parseSheetDate("")).toBeNull()
  })
  it("writes DD-MMM-YYYY", () => {
    expect(formatSheetDate("2026-01-05")).toBe("05-Jan-2026")
  })
})

describe("duplicates", () => {
  it("ignores tracking parameters, www, case and trailing slashes in links", () => {
    expect(normalizeUrl("https://www.LinkedIn.com/jobs/view/123/?trackingId=x&refId=y&utm_source=z")).toBe("linkedin.com/jobs/view/123")
    expect(normalizeUrl("linkedin.com/jobs/view/123")).toBe("linkedin.com/jobs/view/123")
    expect(normalizeUrl("https://boards.greenhouse.io/acme/jobs/9?gh_jid=9&from=feed")).toBe("boards.greenhouse.io/acme/jobs/9?gh_jid=9")
    expect(normalizeUrl("not a link")).toBeNull()
  })
  it("company + role ignores punctuation and case", () => {
    expect(companyRoleKey("Acme, Inc.", "Sr. Engineer")).toBe(companyRoleKey("acme inc", "SR ENGINEER"))
    expect(companyRoleKey("Acme", "")).toBeNull()
  })
})

describe("sheet script", () => {
  it("knows every tab with the same name and ID prefix as DumpBox", () => {
    for (const t of TABS) {
      expect(script).toContain(`'${t.name}': { prefix: '${t.prefix}', title: '${t.title}', subtitle: '${t.subtitle}', url: '${t.url}' }`)
    }
    expect(script).not.toContain("'Dashboard'")
  })
  it("Copy script fills the key, site and sheet", () => {
    const filled = fillTrackerScript(script, "A".repeat(43), "https://dumpbox-app.vercel.app/", sheetIdFrom("https://docs.google.com/spreadsheets/d/1D5WmXicUIKW3YB25y6NqQJbbOeJyQjeOPen6kmS_-ug/edit#gid=0")!)
    expect(filled).toContain(`SYNC_KEY: '${"A".repeat(43)}',`)
    expect(filled).toContain("API: 'https://dumpbox-app.vercel.app',")
    expect(filled).toContain("SHEET_ID: '1D5WmXicUIKW3YB25y6NqQJbbOeJyQjeOPen6kmS_-ug',")
    expect(() => fillTrackerScript(script, "short", "https://x.test")).toThrow("Make a sync key first.")
    expect(sheetIdFrom("hello")).toBeNull()
  })
})
