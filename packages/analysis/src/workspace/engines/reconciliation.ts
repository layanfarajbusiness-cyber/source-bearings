/**
 * Intended-vs-Actual reconciliation (§9) — the commercial core.
 *
 * The "Actual" side is the graph (deterministic). The "Intended" side is a
 * structured requirement set. Reconciliation binds each requirement to graph
 * nodes, then evaluates the bound sub-graph to one of the comparison states.
 * Present-but-not-intended (scope drift) is detected by finding implementation
 * clusters with no requirement.
 *
 * Fully deterministic: no free-text parsing, no AI.
 */
import type { AssuranceGraph } from "../substrate/graph.types";
import { outgoingEdges, reachableFrom } from "../substrate/graph";
import type { GNode } from "../substrate/node.types";
import type { GEdge, EdgeType } from "../substrate/edge.types";
import { normalizePath } from "../substrate/ids";
import type { Requirement } from "../requirement.types";
import type {
  ReconciliationResult,
  ReconciliationRow,
  ReconciliationState,
} from "./reconciliation.types";

function normalizeWords(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 2);
}

function nodeSearchText(node: GNode): string {
  return [
    node.label,
    node.provenance.file,
    String(node.meta.route ?? ""),
    String(node.meta.routePattern ?? ""),
    String(node.meta.path ?? ""),
  ]
    .join(" ")
    .toLowerCase();
}

/** Binds a requirement to graph nodes, most-specific binding wins. */
function bindRequirement(
  graph: AssuranceGraph,
  requirement: Requirement,
): { nodeIds: string[]; boundBy: ReconciliationRow["boundBy"] } {
  // 1. Anchors (deterministic, strongest).
  if (requirement.anchors && requirement.anchors.length > 0) {
    const anchors = requirement.anchors.map((a) => normalizePath(a).toLowerCase());
    const matched = graph.nodes.filter((node) => {
      const text = nodeSearchText(node);
      return anchors.some((anchor) => text.includes(anchor));
    });
    if (matched.length > 0) {
      return { nodeIds: matched.map((n) => n.id), boundBy: "anchor" };
    }
  }

  // 2. Route/page name match against capability words.
  const words = normalizeWords(requirement.capability);
  if (words.length > 0) {
    const routish = graph.nodes.filter(
      (node) =>
        node.family === "frontend" ||
        node.family === "backend" ||
        node.type === "api-route" ||
        node.type === "page",
    );
    const matched = routish.filter((node) => {
      const text = nodeSearchText(node);
      return words.every((word) => text.includes(word));
    });
    if (matched.length > 0) {
      return { nodeIds: matched.map((n) => n.id), boundBy: "route-name" };
    }
    // Looser: any word matches => capability-name binding (heuristic).
    const loose = routish.filter((node) => {
      const text = nodeSearchText(node);
      return words.some((word) => text.includes(word));
    });
    if (loose.length > 0) {
      return { nodeIds: loose.map((n) => n.id), boundBy: "capability-name" };
    }
  }

  return { nodeIds: [], boundBy: "none" };
}

interface SubgraphFacts {
  edgeTypes: Set<EdgeType>;
  hasBroken: boolean;
  hasRuntime: boolean;
  hasTest: boolean;
  nodeIds: string[];
  edgeIds: string[];
}

/** Collects the edge facts over the bound nodes + everything reachable. */
function subgraphFacts(
  graph: AssuranceGraph,
  boundNodeIds: string[],
): SubgraphFacts {
  const scope = new Set<string>(boundNodeIds);
  for (const id of boundNodeIds) {
    for (const reached of reachableFrom(graph, id)) {
      scope.add(reached);
    }
  }

  const edgeTypes = new Set<EdgeType>();
  const edgeIds: string[] = [];
  let hasBroken = false;
  let hasRuntime = false;
  let hasTest = false;

  const seen = new Set<string>();
  for (const id of scope) {
    for (const edge of outgoingEdges(graph, id)) {
      if (seen.has(edge.id)) {
        continue;
      }
      seen.add(edge.id);
      edgeIds.push(edge.id);
      edgeTypes.add(edge.type);
      if (edge.status === "broken") {
        hasBroken = true;
      }
      if (edge.evidence === "runtime" || edge.status === "runtime-verified") {
        hasRuntime = true;
      }
      if (edge.type === "testedBy") {
        hasTest = true;
      }
    }
  }

  return {
    edgeTypes,
    hasBroken,
    hasRuntime,
    hasTest,
    nodeIds: [...scope],
    edgeIds,
  };
}

function violatesExpectations(
  requirement: Requirement,
  facts: SubgraphFacts,
): boolean {
  const expects = requirement.expects;
  if (!expects) {
    return false;
  }
  if (expects.auth && !facts.edgeTypes.has("authenticatesThrough")) {
    return true;
  }
  if (expects.ownership && !facts.edgeTypes.has("authorizes")) {
    return true;
  }
  if (expects.validation && !facts.edgeTypes.has("validates")) {
    return true;
  }
  if (
    expects.persistence &&
    !facts.edgeTypes.has("writes") &&
    !facts.edgeTypes.has("reads")
  ) {
    return true;
  }
  return false;
}

function evaluateState(
  requirement: Requirement,
  boundNodeIds: string[],
  facts: SubgraphFacts,
): ReconciliationState {
  if (boundNodeIds.length === 0) {
    return "intended-but-absent";
  }
  // A definite integration break on the bound path.
  if (facts.hasBroken) {
    return "implemented-but-disconnected";
  }
  // Explicit contract (`expects`) not met by the implementation.
  if (violatesExpectations(requirement, facts)) {
    return "contradictory";
  }

  const wantsTests = requirement.expects?.tests;
  if (wantsTests) {
    const testSatisfied =
      wantsTests === "unit"
        ? facts.hasTest
        : facts.hasRuntime; // integration/e2e need runtime evidence
    if (!testSatisfied) {
      return "implemented-but-untested";
    }
  }

  // Verified when the required evidence (tests/runtime) is present.
  if (facts.hasRuntime || (wantsTests === "unit" && facts.hasTest)) {
    return "implemented-and-verified";
  }

  return "intended-and-implemented";
}

/**
 * Reconciles a requirement set against the graph. Returns one row per
 * requirement plus scope-drift rows for implementation clusters no requirement
 * claims.
 */
export function reconcile(
  graph: AssuranceGraph,
  requirements: Requirement[],
): ReconciliationResult {
  const rows: ReconciliationRow[] = [];
  const claimedNodeIds = new Set<string>();

  const ordered = [...requirements].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );

  for (const requirement of ordered) {
    const { nodeIds, boundBy } = bindRequirement(graph, requirement);
    for (const id of nodeIds) {
      claimedNodeIds.add(id);
    }
    const facts = subgraphFacts(graph, nodeIds);
    const state = evaluateState(requirement, nodeIds, facts);

    rows.push({
      requirementId: requirement.id,
      capability: requirement.capability,
      state,
      boundNodeIds: nodeIds,
      boundBy: nodeIds.length === 0 ? "none" : boundBy,
      evidenceRefs: nodeIds.length === 0 ? [] : facts.edgeIds,
      reason: reasonForState(state, boundBy),
    });
  }

  // Scope drift: backend/frontend capability nodes claimed by no requirement.
  const driftNodes = graph.nodes.filter(
    (node) =>
      (node.type === "api-route" ||
        node.type === "server-action" ||
        node.type === "page") &&
      !claimedNodeIds.has(node.id),
  );
  for (const node of driftNodes) {
    rows.push({
      requirementId: null,
      capability: node.label,
      state: "present-but-not-intended",
      boundNodeIds: [node.id],
      boundBy: "scope-drift",
      evidenceRefs: [node.id],
      reason: "Implementation exists with no matching requirement (scope drift).",
    });
  }

  return { rows };
}

function reasonForState(
  state: ReconciliationState,
  boundBy: ReconciliationRow["boundBy"],
): string {
  switch (state) {
    case "intended-but-absent":
      return "No implementation nodes bind to this requirement.";
    case "implemented-but-disconnected":
      return "Code exists but a connection on the path is broken/orphaned.";
    case "contradictory":
      return "Implementation violates a required assurance (expects).";
    case "implemented-but-untested":
      return "Connected, but the required test evidence is missing.";
    case "implemented-and-verified":
      return `Bound (${boundBy}) with required evidence present.`;
    case "intended-and-implemented":
      return `Bound (${boundBy}) to implementation nodes.`;
    case "present-but-not-intended":
      return "Implementation exists with no matching requirement.";
    case "unknown":
      return "Insufficient evidence to classify.";
    default:
      return "";
  }
}
