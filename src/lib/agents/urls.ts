/** URL clean-up for agents: one spelling per page (so a page is processed once) and public web pages only. */

const TRACKING = /^(utm_[a-z]+|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|igshid|ref|ref_src|cmpid|_hsenc|_hsmi|yclid)$/i

/** Lower-case host, no www., no #fragment, no tracking parameters, sorted query, no trailing slash. Null if not http(s). */
export function normalizeUrl(raw: string): string | null {
  let u: URL
  try {
    u = new URL(raw.trim())
  } catch {
    return null
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null
  if (u.username || u.password) return null
  u.hash = ""
  u.hostname = u.hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "")
  const kept = [...u.searchParams.entries()].filter(([k]) => !TRACKING.test(k)).sort(([a], [b]) => a.localeCompare(b))
  u.search = ""
  for (const [k, v] of kept) u.searchParams.append(k, v)
  if ((u.protocol === "https:" && u.port === "443") || (u.protocol === "http:" && u.port === "80")) u.port = ""
  if (u.pathname.length > 1 && u.pathname.endsWith("/")) u.pathname = u.pathname.replace(/\/+$/, "") || "/"
  let s = u.toString()
  if (u.pathname === "/" && !u.search) s = s.replace(/\/$/, "")
  return s.length <= 2000 ? s : null
}

/** Only pages on the public web may be fetched: no localhost, private networks, IP literals or internal names. */
export function isPublicWebUrl(raw: string): boolean {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return false
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return false
  if (u.username || u.password) return false
  const host = u.hostname.toLowerCase().replace(/\.$/, "")
  if (!host.includes(".") || host.startsWith("[") || host.includes(":")) return false
  // IP addresses are never needed for public pages and are the usual way to reach a private network.
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || /^\d+$/.test(host)) return false
  if (/(^|\.)(localhost|local|internal|intranet|lan|home|corp|test|invalid|example)$/.test(host)) return false
  if (u.port && !["80", "443", ""].includes(u.port)) return false
  return true
}
