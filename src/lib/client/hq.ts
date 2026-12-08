"use client"
/** Startup HQ on the web: the API calls, and a small loader for screens. Tasks come from the planner client. */
import { useCallback, useEffect, useRef, useState } from "react"
import { ApiFailure, call } from "./api"
import type { HqActivity, HqLink, HqOverview, HqRecord, HqSearchHit, ResourceKey } from "@/lib/hq/schema"

const query = (params: Record<string, string | null | undefined>) => {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v) q.set(k, v)
  const s = q.toString()
  return s ? `?${s}` : ""
}

export type ListParams = { startup_id?: string | null; project_id?: string | null; customer_id?: string | null; metric_id?: string | null; deleted?: "1" }

export const hqApi = {
  /** Every record of a type that matches, following the pages. */
  list: async (key: ResourceKey, params: ListParams = {}): Promise<HqRecord[]> => {
    const out: HqRecord[] = []
    let cursor: string | null = null
    for (let i = 0; i < 20; i++) {
      const page: { records: HqRecord[]; next_cursor: string | null } = await call("GET", `/v1/hq/${key}${query({ ...params, cursor })}`)
      out.push(...page.records)
      cursor = page.next_cursor
      if (!cursor) break
    }
    return out
  },
  get: (key: ResourceKey, id: string) => call<{ record: HqRecord }>("GET", `/v1/hq/${key}/${id}`).then((r) => r.record),
  create: (key: ResourceKey, body: Record<string, unknown>) => call<{ record: HqRecord }>("POST", `/v1/hq/${key}`, body).then((r) => r.record),
  update: (key: ResourceKey, id: string, body: Record<string, unknown>) => call<{ record: HqRecord }>("PATCH", `/v1/hq/${key}/${id}`, body).then((r) => r.record),
  remove: (key: ResourceKey, id: string) => call<{ record: HqRecord }>("DELETE", `/v1/hq/${key}/${id}`).then((r) => r.record),
  overview: (today: string, tz: string, startupId?: string) => call<{ overview: HqOverview }>("GET", `/v1/hq/overview${query({ today, tz, startup_id: startupId })}`).then((r) => r.overview),
  search: (q: string) => call<{ results: HqSearchHit[] }>("GET", `/v1/hq/search${query({ q })}`).then((r) => r.results),
  links: (params: Record<string, string | null | undefined>) => call<{ links: HqLink[] }>("GET", `/v1/hq/links${query(params)}`).then((r) => r.links),
  addLink: (body: Record<string, unknown>) => call<{ link: HqLink; created: boolean }>("POST", "/v1/hq/links", body),
  updateLink: (id: string, body: Record<string, unknown>) => call<{ link: HqLink }>("PATCH", `/v1/hq/links/${id}`, body),
  removeLink: (id: string) => call<void>("DELETE", `/v1/hq/links/${id}`),
  activity: (params: { startup_id?: string | null; entity_id?: string | null }) => call<{ activity: HqActivity[] }>("GET", `/v1/hq/activity${query(params)}`).then((r) => r.activity),
  comment: (body: { startup_id: string; entity: string; entity_id: string; summary: string }) => call("POST", "/v1/hq/activity", body),
}

export const failText = (e: unknown) => (e instanceof ApiFailure ? (e.offline ? "You are offline. Try again when connected." : e.message) : "Something went wrong")

export type Loaded<T> = { data: T | null; error: string | null; loading: boolean; reload: () => void }

/**
 * Loads when `key` or `rev` changes. The old data stays on screen while the same key reloads, so a save does not
 * blank the page. A null key loads nothing.
 */
export function useLoad<T>(key: string | null, load: () => Promise<T>, rev = 0): Loaded<T> {
  const [state, setState] = useState<{ key: string | null; stamp: string; data: T | null; error: string | null }>({ key: null, stamp: "", data: null, error: null })
  const [tick, setTick] = useState(0)
  const stamp = `${tick}.${rev}`
  const loadRef = useRef(load)
  useEffect(() => {
    loadRef.current = load
  })
  useEffect(() => {
    if (key === null) return
    let cancelled = false
    loadRef.current().then(
      (data) => !cancelled && setState({ key, stamp, data, error: null }),
      (e) => !cancelled && setState((s) => ({ key, stamp, data: s.key === key ? s.data : null, error: failText(e) })),
    )
    return () => {
      cancelled = true
    }
  }, [key, stamp])
  const reload = useCallback(() => setTick((t) => t + 1), [])
  const same = key !== null && state.key === key
  return { data: same ? state.data : null, error: same ? state.error : null, loading: key !== null && (!same || state.stamp !== stamp), reload }
}
