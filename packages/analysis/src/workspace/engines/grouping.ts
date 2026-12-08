/**
 * Capability & journey grouping (§11). Produces a deterministic hierarchy so the
 * frontend can render Level 1 (capabilities) -> 2 (journeys) -> 3 (technical
 * flow) -> 4 (code evidence). Grouping is deterministic-first:
 *
 *  - Route/folder structure groups technical nodes.
 *  - Requirement binding names clusters with the client's own capability names.
 *  - Journey ordering comes from structured journey steps or navigation edges.
 *
 * Grouping never depends on any semantic/AI assistance.
 */
import type { AssuranceGraph } from "../substrate/graph.types";
import { outgoingEdges } from "../substrate/graph";
import type { GNode } from "../substrate/node.types";
import { buildJourneyId, normalizePath } from "../substrate/ids";
import type { Requirement } from "../requirement.types";

export interface Journey {
  id: string;
  capability: string;
  /** Deterministic key derived from route/folder before naming. */
  clusterKey: string;
  orderedNodeIds: string[];
  /** Filled by the roll-up (§12). */
  status?: string;
}

export interface GroupingResult {
  journeys: Journey[];
}

const IGNORED_SEGMENTS = new Set([
  "src",
  "app",
  "pages",
  "api",
  "components",
  "lib",
  "server",
  "routes",
  "",
]);

function firstMeaningfulSegment(pathish: string): string {
  const segments = normalizePath(pathish)
    .replace(/^\/+/, "")
    .split("/")
    .filter((segment) => segment.length > 0);
  for (const segment of segments) {
    const clean = segment.replace(/\.[a-z]+$/i, "").toLowerCase();
    if (!IGNORED_SEGMENTS.has(clean) && !/^\[.*\]$/.test(clean)) {
      return clean;
    }
  }
  return "root";
}

/**
 * Deterministic cluster key from a node's route pattern or file path.
 *
 * Exported because a node can end up in several journeys — a journey pulls in
 * everything reachable from its seeds — and a chart that lays routes out in
 * groups needs to know which cluster a route *belongs to* rather than which ones
 * merely reach it.
 */
export function clusterKeyForNode(node: GNode): string {
  const route = String(node.meta.routePattern ?? node.meta.route ?? node.meta.path ?? "");
  if (route) {
    return firstMeaningfulSegment(route);
  }
  return firstMeaningfulSegment(node.provenance.file);
}

function humanizeKey(key: string): string {
  return key
    .split(/[-_]/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

/** Orders nodes within a cluster: pages -> frontend -> backend -> data -> assurance. */
const FAMILY_ORDER: Record<GNode["family"], number> = {
  product: 0,
  frontend: 1,
  backend: 2,
  data: 3,
  assurance: 4,
};

function orderNodes(graph: AssuranceGraph, nodeIds: string[]): string[] {
  return [...nodeIds].sort((a, b) => {
    const na = graph.byId[a];
    const nb = graph.byId[b];
    if (!na || !nb) {
      return a < b ? -1 : 1;
    }
    if (FAMILY_ORDER[na.family] !== FAMILY_ORDER[nb.family]) {
      return FAMILY_ORDER[na.family] - FAMILY_ORDER[nb.family];
    }
    return na.id < nb.id ? -1 : na.id > nb.id ? 1 : 0;
  });
}

/**
 * Groups technical nodes into capability journeys. Requirement names, when
 * provided, override the derived cluster name. A journey pulls in nodes
 * reachable from its seeds so a page's downstream route/service/table land in
 * the same capability.
 */
export function groupJourneys(
  graph: AssuranceGraph,
  requirements: Requirement[] = [],
): GroupingResult {
  const clusterToNodes = new Map<string, Set<string>>();

  const technical = graph.nodes.filter(
    (node) => node.family === "frontend" || node.family === "backend",
  );

  for (const node of technical) {
    const key = clusterKeyForNode(node);
    let set = clusterToNodes.get(key);
    if (!set) {
      set = new Set<string>();
      clusterToNodes.set(key, set);
    }
    set.add(node.id);
    // Pull in immediate downstream data/backend nodes so the flow is complete.
    for (const edge of outgoingEdges(graph, node.id)) {
      if (edge.to !== null) {
        const target = graph.byId[edge.to];
        if (target && target.family !== "product" && target.family !== "assurance") {
          set.add(edge.to);
        }
      }
    }
  }

  // Requirement names override derived cluster names when a requirement binds
  // to a cluster (matched by the capability's first meaningful word).
  const nameOverride = new Map<string, string>();
  for (const requirement of requirements) {
    const key = firstMeaningfulSegment(requirement.capability);
    if (clusterToNodes.has(key)) {
      nameOverride.set(key, requirement.capability);
    }
  }

  const journeys: Journey[] = [];
  const orderedKeys = [...clusterToNodes.keys()].sort();
  for (const key of orderedKeys) {
    const nodeIds = clusterToNodes.get(key);
    if (!nodeIds || nodeIds.size === 0) {
      continue;
    }
    const capability = nameOverride.get(key) ?? humanizeKey(key);
    journeys.push({
      id: buildJourneyId(graph.scan.id, key),
      capability,
      clusterKey: key,
      orderedNodeIds: orderNodes(graph, [...nodeIds]),
    });
  }

  return { journeys };
}
