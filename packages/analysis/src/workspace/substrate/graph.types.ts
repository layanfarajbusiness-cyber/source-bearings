/**
 * The Assurance Graph container. One graph per scan; provenance + evidence on
 * every element (§1, §15).
 */
import type { GNode } from "./node.types";
import type { GEdge } from "./edge.types";

export interface ScanMeta {
  id: string;
  repo: string;
  branch: string;
  commit: string;
  /** Content hash of the repo snapshot alone (§15). */
  repoHash: string;
  /**
   * Composite content hash of ALL inputs (repo + requirements + claims + CI).
   * This is the true cache key; identical inputsHash => identical graph and
   * verdicts (§AA, invariant 3). Stamped by the pipeline.
   */
  inputsHash?: string;
  stack: string;
  /** 0..1 fraction of the repo the extractors could map with confidence. */
  coverage: number;
}

export interface AssuranceGraph {
  scan: ScanMeta;
  nodes: GNode[];
  edges: GEdge[];
  /** Index: node id -> node. */
  byId: Record<string, GNode>;
  /** Index: node id -> outgoing edges. */
  outgoing: Record<string, GEdge[]>;
  /** Index: node id -> incoming edges. */
  incoming: Record<string, GEdge[]>;
}

export function createEmptyGraph(scan: ScanMeta): AssuranceGraph {
  return {
    scan,
    nodes: [],
    edges: [],
    byId: {},
    outgoing: {},
    incoming: {},
  };
}
