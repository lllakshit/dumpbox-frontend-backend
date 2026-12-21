/**
 * Five-field cron (minute hour day-of-month month day-of-week) read in an IANA time zone.
 * Shared by the API (to check a schedule and work out the next run) and the GitHub runner, so it imports nothing
 * but other files in this folder (Node runs it directly).
 *
 * Supported: `*`, numbers, ranges `a-b`, lists `a,b`, steps `*\/n` and `a-b/n`. Day-of-week 0 or 7 is Sunday.
 * As in classic cron, when both day-of-month and day-of-week are restricted, either one matching is enough.
 */

export type Cron = {
  minutes: Set<number>
  hours: Set<number>
  days: Set<number>
  months: Set<number>
  weekdays: Set<number>
  anyDay: boolean
  anyWeekday: boolean
}

const RANGES: [number, number][] = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
  [0, 7],
]

function field(text: string, [lo, hi]: [number, number]): Set<number> {
  const out = new Set<number>()
  for (const part of text.split(",")) {
    const m = /^(\*|(\d{1,2})(?:-(\d{1,2}))?)(?:\/(\d{1,2}))?$/.exec(part)
    if (!m) throw new Error(`"${part}" is not a cron value`)
    const step = m[4] ? Number(m[4]) : 1
    let from = lo
    let to = hi
    if (m[1] !== "*") {
      from = Number(m[2])
      to = m[3] !== undefined ? Number(m[3]) : m[4] ? hi : from
    }
    if (step < 1 || from < lo || to > hi || from > to) throw new Error(`"${part}" is out of range ${lo}-${hi}`)
    for (let v = from; v <= to; v += step) out.add(v)
  }
  return out
}

export function parseCron(expr: string): Cron {
  const parts = expr.trim().split(/\s+/)
  if (parts.length !== 5) throw new Error("A schedule has 5 parts: minute hour day month weekday")
  const [minutes, hours, days, months, weekdays] = parts.map((p, i) => field(p, RANGES[i]))
  if (weekdays.has(7)) {
    weekdays.delete(7)
    weekdays.add(0)
  }
  return { minutes, hours, days, months, weekdays, anyDay: parts[2] === "*", anyWeekday: parts[4] === "*" }
}

export function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz })
    return true
  } catch {
    return false
  }
}

const formatters = new Map<string, Intl.DateTimeFormat>()
const WEEKDAY: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }

/** Wall-clock parts of `date` in `tz`. */
export function localParts(date: Date, tz: string) {
  let f = formatters.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      weekday: "short",
    })
    formatters.set(tz, f)
  }
  const p: Record<string, string> = {}
  for (const x of f.formatToParts(date)) p[x.type] = x.value
  return {
    year: Number(p.year),
    month: Number(p.month),
    day: Number(p.day),
    hour: Number(p.hour) % 24,
    minute: Number(p.minute),
    weekday: WEEKDAY[p.weekday] ?? 0,
  }
}

function dayMatches(c: Cron, day: number, weekday: number) {
  if (c.anyDay && c.anyWeekday) return true
  if (c.anyDay) return c.weekdays.has(weekday)
  if (c.anyWeekday) return c.days.has(day)
  return c.days.has(day) || c.weekdays.has(weekday)
}

/** The first time strictly after `after` that matches, or null if none within ~13 months (e.g. "0 0 31 2 *"). */
export function nextRun(expr: string | Cron, tz: string, after: Date): Date | null {
  const c = typeof expr === "string" ? parseCron(expr) : expr
  let t = Math.floor(after.getTime() / 60_000) * 60_000 + 60_000
  const end = after.getTime() + 400 * 86_400_000
  while (t <= end) {
    const p = localParts(new Date(t), tz)
    if (!c.months.has(p.month) || !dayMatches(c, p.day, p.weekday)) {
      // Jump to the next local midnight (re-read each step, so time-zone changes are handled).
      t += ((23 - p.hour) * 60 + (60 - p.minute)) * 60_000
      continue
    }
    if (!c.hours.has(p.hour)) {
      t += (60 - p.minute) * 60_000
      continue
    }
    if (!c.minutes.has(p.minute)) {
      t += 60_000
      continue
    }
    return new Date(t)
  }
  return null
}

/** Shortest gap between the next few runs, in minutes (used to refuse schedules that run too often). */
export function shortestGapMinutes(expr: string, tz: string, from: Date, samples = 24): number {
  const c = parseCron(expr)
  let prev = nextRun(c, tz, from)
  let gap = Infinity
  for (let i = 0; prev && i < samples; i++) {
    const next = nextRun(c, tz, prev)
    if (!next) break
    gap = Math.min(gap, (next.getTime() - prev.getTime()) / 60_000)
    prev = next
  }
  return gap
}

/** Checks a schedule a person typed; returns a plain-English problem or null. */
export function scheduleProblem(expr: string, tz: string, now = new Date()): string | null {
  if (!isTimeZone(tz)) return "Unknown time zone"
  let c: Cron
  try {
    c = parseCron(expr)
  } catch (e) {
    return (e as Error).message
  }
  if (!nextRun(c, tz, now)) return "This schedule never runs"
  if (shortestGapMinutes(expr, tz, now) < 60) return "An agent can run at most once an hour"
  return null
}

/** A short description of common schedules, for lists. Falls back to the cron text. */
export function describeCron(expr: string): string {
  const m = /^(\d{1,2}) (\d{1,2}) \* \* (\*|[0-7](?:[,-][0-7])*)$/.exec(expr.trim())
  const every = /^0 \*\/(\d{1,2}) \* \* \*$/.exec(expr.trim())
  if (every) return `Every ${every[1]} hours`
  if (!m) return expr
  const time = `${m[2].padStart(2, "0")}:${m[1].padStart(2, "0")}`
  if (m[3] === "*") return `Every day at ${time}`
  if (m[3] === "1-5") return `Weekdays at ${time}`
  const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
  if (/^[0-7]$/.test(m[3])) return `Every ${names[Number(m[3])]} at ${time}`
  return `${m[3].split(",").map((d) => names[Number(d)] ?? d).join(", ")} at ${time}`
}
