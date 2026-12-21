"use client"
// The canvas library touches `window` when it loads, so this file is only ever loaded in the browser
// (GraphView imports it with next/dynamic and ssr: false). The ref is passed as a plain prop.
import ForceGraph2D, { type ForceGraphMethods, type ForceGraphProps } from "react-force-graph-2d"
import type { MutableRefObject } from "react"

export type GNode = { id: string; x?: number; y?: number; vx?: number; vy?: number; fx?: number; fy?: number; [k: string]: unknown }
export type GLink = { source: string | GNode; target: string | GNode; [k: string]: unknown }
export type GraphRef = ForceGraphMethods<GNode, GLink>

export default function GraphCanvas({ graphRef, ...props }: ForceGraphProps<GNode, GLink> & { graphRef: MutableRefObject<GraphRef | undefined> }) {
  return <ForceGraph2D ref={graphRef} {...props} />
}
