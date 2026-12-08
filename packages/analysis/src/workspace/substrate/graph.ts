/**
 * Deterministic graph assembly + query helpers. Building a graph is a pure
 * function of its node/edge inputs: nodes and edges are sorted by id before
 * indexing so the same inputs always produce byte-identical structure.
 */
import type { GNode } from "./node.types";
import type { GEdge } from "./edge.types";
import type { AssuranceGraph, ScanMeta } from "./graph.types";
import { createEmptyGraph } from "./graph.types";

export const MANIFEST_GRAPH_VERSION = "manifest-graph-v1";

function sortById<T extends { id: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function evidenceId(edge: GEdge): string {
  return `ev:${edge.id}`;
}

function resolutionStatus(edge: GEdge): NonNullable<GEdge["resolutionPath"]>[number]["status"] {
  if (edge.status === "structurally-verified" || edge.status === "runtime-verified") {
    return "resolved";
  }
  return edge.status;
}

function resolutionReason(edge: GEdge): string {
  if (edge.reason) {
    return edge.reason;
  }
  if (edge.to === null) {
    return "Target was not resolved; the extractor did not provide a reason.";
  }
  return `${edge.type} relationship target resolved to ${edge.to}.`;
}

function enrichEdge(input: {
  scan: ScanMeta;
  nodeById: Map<string, GNode>;
  edge: GEdge;
}): GEdge {
  const target = input.edge.to ? input.nodeById.get(input.edge.to) : undefined;
  const ids = input.edge.evidenceIds && input.edge.evidenceIds.length > 0
    ? input.edge.evidenceIds
    : [evidenceId(input.edge)];
  const resolutionPath = input.edge.resolutionPath && input.edge.resolutionPath.length > 0
    ? input.edge.resolutionPath
    : [
        {
          resolver: "manifest-graph-assembler",
          status: resolutionStatus(input.edge),
          reason: resolutionReason(input.edge),
          targetId: input.edge.to ?? undefined,
          evidenceId: ids[0],
        },
      ];

  return {
    ...input.edge,
    graphVersion: input.edge.graphVersion ?? MANIFEST_GRAPH_VERSION,
    scanId: input.edge.scanId ?? input.scan.id,
    directness: input.edge.directness ?? "direct",
    sourceRange: input.edge.sourceRange ?? input.edge.provenance,
    targetRange: input.edge.targetRange ?? target?.provenance ?? null,
    evidenceIds: ids,
    candidateTargetIds: input.edge.candidateTargetIds ?? [],
    resolutionPath,
    attributes: input.edge.attributes ?? {},
  };
}

/**
 * Assembles an indexed graph from raw nodes/edges. Duplicate node ids collapse
 * to the last writer; duplicate edge ids likewise. Edges whose endpoints are
 * not present as nodes are still indexed by whichever endpoint exists (a broken
 * edge has `to: null`, which is expected).
 */
export function buildGraph(input: {
  scan: ScanMeta;
  nodes: GNode[];
  edges: GEdge[];
}): AssuranceGraph {
  const graph = createEmptyGraph(input.scan);

  const nodeById = new Map<string, GNode>();
  for (const node of input.nodes) {
    nodeById.set(node.id, node);
  }
  const edgeById = new Map<string, GEdge>();
  for (const edge of input.edges) {
    edgeById.set(edge.id, enrichEdge({ scan: input.scan, nodeById, edge }));
  }

  graph.nodes = sortById([...nodeById.values()]);
  graph.edges = sortById([...edgeById.values()]);

  for (const node of graph.nodes) {
    graph.byId[node.id] = node;
    graph.outgoing[node.id] = [];
    graph.incoming[node.id] = [];
  }

  for (const edge of graph.edges) {
    (graph.outgoing[edge.from] ??= []).push(edge);
    if (edge.to !== null) {
      (graph.incoming[edge.to] ??= []).push(edge);
    }
  }

  return graph;
}

export function getNode(
  graph: AssuranceGraph,
  id: string,
): GNode | undefined {
  return graph.byId[id];
}

export function outgoingEdges(graph: AssuranceGraph, id: string): GEdge[] {
  return graph.outgoing[id] ?? [];
}

export function incomingEdges(graph: AssuranceGraph, id: string): GEdge[] {
  return graph.incoming[id] ?? [];
}

export function nodesOfFamily(
  graph: AssuranceGraph,
  family: GNode["family"],
): GNode[] {
  return graph.nodes.filter((node) => node.family === family);
}

export function nodesOfType(
  graph: AssuranceGraph,
  type: GNode["type"],
): GNode[] {
  return graph.nodes.filter((node) => node.type === type);
}

/**
 * Walks outgoing edges from a start node, returning every node id reachable via
 * positive/inferred edges up to `maxDepth`. Deterministic (edges are pre-sorted)
 * and loop-safe (visited set). Broken edges (`to: null`) are not traversed.
 */
export function reachableFrom(
  graph: AssuranceGraph,
  startId: string,
  maxDepth = Infinity,
): string[] {
  const visited = new Set<string>();
  const order: string[] = [];
  const queue: Array<{ id: string; depth: number }> = [
    { id: startId, depth: 0 },
  ];

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || visited.has(current.id)) {
      continue;
    }
    visited.add(current.id);
    if (current.id !== startId) {
      order.push(current.id);
    }
    if (current.depth >= maxDepth) {
      continue;
    }
    for (const edge of outgoingEdges(graph, current.id)) {
      if (edge.to !== null && !visited.has(edge.to)) {
        queue.push({ id: edge.to, depth: current.depth + 1 });
      }
    }
  }

  return order;
}
