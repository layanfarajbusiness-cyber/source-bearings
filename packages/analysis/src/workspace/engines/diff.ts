/**
 * Scan-to-scan diff (§16 `GET /scan/:id/diff?since=`). A deterministic
 * comparison of two graphs: what nodes appeared/disappeared, which connections
 * newly broke or got fixed, and which journeys changed status since the last
 * approval. Pure — no side effects.
 */
import type { AssuranceGraph } from "../substrate/graph.types";
import type { GEdge } from "../substrate/edge.types";
import type { JourneyRollup, JourneyStatus } from "./rollup";

export interface EdgeStatusChange {
  edgeId: string;
  from: string;
  to: string | null;
  type: GEdge["type"];
  previousStatus: GEdge["status"];
  currentStatus: GEdge["status"];
}

export interface JourneyStatusChange {
  journeyId: string;
  capability: string;
  previousStatus: JourneyStatus;
  currentStatus: JourneyStatus;
}

export interface WorkspaceDiff {
  sinceScanId: string;
  scanId: string;
  addedNodeIds: string[];
  removedNodeIds: string[];
  newlyBroken: EdgeStatusChange[];
  newlyFixed: EdgeStatusChange[];
  statusChanges: EdgeStatusChange[];
  journeyChanges: JourneyStatusChange[];
}

function edgeMap(graph: AssuranceGraph): Map<string, GEdge> {
  return new Map(graph.edges.map((edge) => [edge.id, edge]));
}

/**
 * Diffs `current` against `since`. "Newly broken" = an edge that was positive
 * (structurally/runtime verified) before and is broken/unknown/ambiguous now;
 * "newly fixed" is the reverse.
 */
export function diffScans(input: {
  since: { graph: AssuranceGraph; journeys: JourneyRollup[] };
  current: { graph: AssuranceGraph; journeys: JourneyRollup[] };
}): WorkspaceDiff {
  const sinceNodeIds = new Set(input.since.graph.nodes.map((n) => n.id));
  const currentNodeIds = new Set(input.current.graph.nodes.map((n) => n.id));

  const addedNodeIds = [...currentNodeIds]
    .filter((id) => !sinceNodeIds.has(id))
    .sort();
  const removedNodeIds = [...sinceNodeIds]
    .filter((id) => !currentNodeIds.has(id))
    .sort();

  const sinceEdges = edgeMap(input.since.graph);
  const newlyBroken: EdgeStatusChange[] = [];
  const newlyFixed: EdgeStatusChange[] = [];
  const statusChanges: EdgeStatusChange[] = [];

  for (const edge of input.current.graph.edges) {
    const before = sinceEdges.get(edge.id);
    if (!before || before.status === edge.status) {
      continue;
    }
    const change: EdgeStatusChange = {
      edgeId: edge.id,
      from: edge.from,
      to: edge.to,
      type: edge.type,
      previousStatus: before.status,
      currentStatus: edge.status,
    };
    statusChanges.push(change);

    const wasBroken =
      before.status === "broken" ||
      before.status === "unknown" ||
      before.status === "ambiguous";
    const isBroken =
      edge.status === "broken" ||
      edge.status === "unknown" ||
      edge.status === "ambiguous";
    if (!wasBroken && isBroken) {
      newlyBroken.push(change);
    } else if (wasBroken && !isBroken) {
      // The exact reverse of "newly broken": any transition out of the
      // broken/unknown/ambiguous set counts as fixed (including resolving to
      // external/partially-resolved/suppressed), not only to a positive status.
      newlyFixed.push(change);
    }
  }

  const sinceJourneys = new Map(
    input.since.journeys.map((j) => [j.journeyId, j]),
  );
  const journeyChanges: JourneyStatusChange[] = [];
  for (const journey of input.current.journeys) {
    const before = sinceJourneys.get(journey.journeyId);
    if (before && before.status !== journey.status) {
      journeyChanges.push({
        journeyId: journey.journeyId,
        capability: journey.capability,
        previousStatus: before.status,
        currentStatus: journey.status,
      });
    }
  }

  const byEdgeId = (a: EdgeStatusChange, b: EdgeStatusChange) =>
    a.edgeId < b.edgeId ? -1 : a.edgeId > b.edgeId ? 1 : 0;

  return {
    sinceScanId: input.since.graph.scan.id,
    scanId: input.current.graph.scan.id,
    addedNodeIds,
    removedNodeIds,
    newlyBroken: newlyBroken.sort(byEdgeId),
    newlyFixed: newlyFixed.sort(byEdgeId),
    statusChanges: statusChanges.sort(byEdgeId),
    journeyChanges: journeyChanges.sort((a, b) =>
      a.journeyId < b.journeyId ? -1 : 1,
    ),
  };
}
