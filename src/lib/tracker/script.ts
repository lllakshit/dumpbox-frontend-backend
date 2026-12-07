/** Fills the sheet script's site address and sync key, so "Copy script" gives a script ready to run. */
export function fillTrackerScript(script: string, key: string, apiUrl: string, sheetId?: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(key)) throw new Error("Make a sync key first.")
  const swap = (text: string, re: RegExp, value: string, what: string) => {
    if (!re.test(text)) throw new Error(`The sheet script has changed (${what} not found). Reload the page and try again.`)
    return text.replace(re, value)
  }
  let out = swap(script, /SYNC_KEY: '[^']*',/, `SYNC_KEY: '${key}',`, "SYNC_KEY")
  out = swap(out, /API: '[^']*',/, `API: '${apiUrl.replace(/\/$/, "").replace(/'/g, "")}',`, "API")
  if (sheetId) {
    if (!/^[A-Za-z0-9_-]{20,100}$/.test(sheetId)) throw new Error("That is not a Google Sheet ID.")
    out = swap(out, /SHEET_ID: '[^']*',/, `SHEET_ID: '${sheetId}',`, "SHEET_ID")
  }
  return out
}

/** The ID from a Google Sheet link (or the ID itself). */
export function sheetIdFrom(input: string): string | null {
  const v = input.trim()
  const m = /\/spreadsheets\/d\/([A-Za-z0-9_-]{20,100})/.exec(v)
  if (m) return m[1]
  return /^[A-Za-z0-9_-]{20,100}$/.test(v) ? v : null
}
