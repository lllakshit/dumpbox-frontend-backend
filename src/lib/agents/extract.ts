/** Readable text from an HTML page, without a DOM (the runner is plain Node). Good enough to compare findings. */

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“" }

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ""
    }
    return ENTITIES[e.toLowerCase()] ?? all
  })
}

export function pageTitle(html: string): string | null {
  const og = /<meta[^>]+property=["']og:title["'][^>]*content=["']([^"']{1,500})["']/i.exec(html)
  const t = og?.[1] ?? /<title[^>]*>([^<]{1,500})<\/title>/i.exec(html)?.[1]
  return t ? decodeEntities(t).replace(/\s+/g, " ").trim() || null : null
}

/** Main text of a page: drops scripts, styles, navigation, headers/footers and forms; keeps paragraphs as lines. */
export function htmlToText(html: string, maxChars = 12_000): string {
  let s = html
  s = s.replace(/<!--[\s\S]*?-->/g, " ")
  s = s.replace(/<(script|style|noscript|svg|template|iframe|nav|header|footer|form|aside|button|select)\b[\s\S]*?<\/\1>/gi, " ")
  const main = /<(main|article)\b[^>]*>([\s\S]*?)<\/\1>/i.exec(s)
  if (main && main[2].length > 500) s = main[2]
  s = s.replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section)\b[^>]*>/gi, "\n")
  s = s.replace(/<li\b[^>]*>/gi, "\n- ")
  s = s.replace(/<[^>]+>/g, " ")
  s = decodeEntities(s)
  s = s
    .split("\n")
    .map((l) => l.replace(/[ \t\f\v ]+/g, " ").trim())
    .filter((l) => l.length > 1)
    .join("\n")
  return s.length > maxChars ? `${s.slice(0, maxChars)}…` : s
}
