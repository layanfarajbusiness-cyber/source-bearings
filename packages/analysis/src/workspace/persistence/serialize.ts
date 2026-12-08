/**
 * Persistence serialization (§15). Maps a `WorkspaceResult` to the row shapes of
 * migration `002_manifest_graph.sql` and back. The fact layer is stored, not the
 * source: provenance ranges are the graph's evidence anchors and are persisted;
 * the client projection layer strips them on read (§13).
 *
 * These are pure functions. `deserializeGraph(serializeGraph(g)) ≈ g` for the
 * node/edge/finding content (indexes are rebuilt), which the round-trip test
 * asserts.
 */
import type { AssuranceGraph, ScanMeta } from "../substrate/graph.types";
import type { GNode, FindingRef } from "../substrate/node.types";
import type { GEdge } from "../substrate/edge.types";
import { buildGraph } from "../substrate/graph";
import type { WorkspaceResult, WorkspaceRuntimeAssessment } from "../pipeline.types";

export interface NodeRow {
  scanId: string;
  id: string;
  family: string;
  type: string;
  label: string;
  provenanceJson: string;
  evidence: string;
  confidence: string;
  metaJson: string;
}

export interface EdgeRow {
  scanId: string;
  id: string;
  fromId: string;
  toId: string | null;
  type: string;
  status: string;
  evidence: string;
  provenanceJson: string;
  reason: string | null;
}

export interface FindingRow {
  scanId: string;
  id: string;
  producer: string;
  ruleId: string;
  severity: string;
  title: string;
  targetNode: string | null;
  targetEdge: string | null;
  locJson: string;
}

export interface ReconciliationRow {
  scanId: string;
  rowId: string;
  requirementId: string | null;
  state: string;
  boundBy: string;
  evidenceRefsJson: string;
}

export interface ClaimRow {
  scanId: string;
  id: string;
  templateId: string | null;
  verdict: string;
  boundBy: string;
  unmetJson: string;
}

export interface RuntimeEvidenceRow {
  scanId: string;
  pathKey: string;
  kind: "node" | "edge";
  covered: boolean;
  sourceReport: string | null;
}

export interface JourneyRow {
  scanId: string;
  id: string;
  capability: string;
  orderedNodeIdsJson: string;
  status: string;
}

export interface PersistedWorkspace {
  scan: ScanMeta;
  nodes: NodeRow[];
  edges: EdgeRow[];
  findings: FindingRow[];
  reconciliation: ReconciliationRow[];
  claims: ClaimRow[];
  runtimeAssessment: WorkspaceRuntimeAssessment;
  runtimeEvidence: RuntimeEvidenceRow[];
  journeys: JourneyRow[];
}

function serializeNodes(scanId: string, nodes: GNode[]): NodeRow[] {
  return nodes.map((node) => ({
    scanId,
    id: node.id,
    family: node.family,
    type: node.type,
    label: node.label,
    provenanceJson: JSON.stringify(node.provenance),
    evidence: node.evidence,
    confidence: node.confidence,
    metaJson: JSON.stringify(node.meta),
  }));
}

function serializeEdges(scanId: string, edges: GEdge[]): EdgeRow[] {
  return edges.map((edge) => ({
    scanId,
    id: edge.id,
    fromId: edge.from,
    toId: edge.to,
    type: edge.type,
    status: edge.status,
    evidence: edge.evidence,
    provenanceJson: JSON.stringify(edge.provenance),
    reason: edge.reason,
  }));
}

function serializeRuntimeEvidence(scanId: string, graph: AssuranceGraph): RuntimeEvidenceRow[] {
  const rows: RuntimeEvidenceRow[] = [];
  for (const node of graph.nodes) {
    if (node.evidence === "runtime") {
      rows.push({
        scanId,
        pathKey: node.id,
        kind: "node",
        covered: true,
        sourceReport: null,
      });
    }
  }
  for (const edge of graph.edges) {
    if (edge.evidence === "runtime" || edge.status === "runtime-verified") {
      rows.push({
        scanId,
        pathKey: edge.id,
        kind: "edge",
        covered: true,
        sourceReport: null,
      });
    }
  }
  return rows.sort((a, b) =>
    `${a.kind}:${a.pathKey}` < `${b.kind}:${b.pathKey}` ? -1 : 1,
  );
}

/** Flattens every distinct finding ref on nodes/edges into finding rows. */
function serializeFindings(scanId: string, graph: AssuranceGraph): FindingRow[] {
  const rows = new Map<string, FindingRow>();

  const add = (
    ref: FindingRef,
    target: { node?: string; edge?: string },
    loc: unknown,
  ) => {
    const existing = rows.get(ref.findingId);
    if (existing) {
      // Preserve whichever target is known.
      if (target.node) existing.targetNode = target.node;
      if (target.edge) existing.targetEdge = target.edge;
      return;
    }
    rows.set(ref.findingId, {
      scanId,
      id: ref.findingId,
      producer: ref.producer,
      ruleId: ref.ruleId,
      severity: ref.severity,
      title: ref.title,
      targetNode: target.node ?? null,
      targetEdge: target.edge ?? null,
      locJson: JSON.stringify(loc ?? {}),
    });
  };

  for (const node of graph.nodes) {
    for (const ref of node.findings) {
      add(ref, { node: node.id }, node.provenance);
    }
  }
  for (const edge of graph.edges) {
    for (const ref of edge.findings) {
      add(ref, { edge: edge.id }, edge.provenance);
    }
  }

  return [...rows.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function serializeWorkspace(result: WorkspaceResult): PersistedWorkspace {
  const scanId = result.graph.scan.id;
  return {
    scan: result.graph.scan,
    nodes: serializeNodes(scanId, result.graph.nodes),
    edges: serializeEdges(scanId, result.graph.edges),
    findings: serializeFindings(scanId, result.graph),
    reconciliation: result.reconciliation.rows.map((row) => ({
      scanId,
      rowId: row.requirementId ?? `scope-drift:${row.boundNodeIds.join("|") || row.capability}`,
      requirementId: row.requirementId,
      state: row.state,
      boundBy: row.boundBy,
      evidenceRefsJson: JSON.stringify(row.evidenceRefs),
    })),
    claims: result.claims.evaluations.map((claim) => ({
      scanId,
      id: claim.claimId,
      templateId: claim.templateId,
      verdict: claim.verdict,
      boundBy: claim.boundBy,
      unmetJson: JSON.stringify(claim.unmetItems),
    })),
    runtimeAssessment: result.runtime,
    runtimeEvidence: serializeRuntimeEvidence(scanId, result.graph),
    journeys: result.rollup.journeys.map((journey) => {
      const grouped = result.journeys.find((j) => j.id === journey.journeyId);
      return {
        scanId,
        id: journey.journeyId,
        capability: journey.capability,
        orderedNodeIdsJson: JSON.stringify(grouped?.orderedNodeIds ?? []),
        status: journey.status,
      };
    }),
  };
}

/** Rebuilds an AssuranceGraph (nodes/edges/findings) from persisted rows. */
export function deserializeGraph(persisted: PersistedWorkspace): AssuranceGraph {
  const findingsByNode = new Map<string, FindingRef[]>();
  const findingsByEdge = new Map<string, FindingRef[]>();
  const push = (map: Map<string, FindingRef[]>, key: string, ref: FindingRef) => {
    const list = map.get(key);
    if (list) {
      list.push(ref);
    } else {
      map.set(key, [ref]);
    }
  };
  for (const row of persisted.findings) {
    const ref: FindingRef = {
      findingId: row.id,
      producer: row.producer as FindingRef["producer"],
      severity: row.severity as FindingRef["severity"],
      ruleId: row.ruleId,
      title: row.title,
    };
    if (row.targetNode) {
      push(findingsByNode, row.targetNode, ref);
    }
    if (row.targetEdge) {
      push(findingsByEdge, row.targetEdge, ref);
    }
  }

  const nodes: GNode[] = persisted.nodes.map((row) => ({
    id: row.id,
    family: row.family as GNode["family"],
    type: row.type as GNode["type"],
    label: row.label,
    provenance: JSON.parse(row.provenanceJson),
    evidence: row.evidence as GNode["evidence"],
    confidence: row.confidence as GNode["confidence"],
    findings: findingsByNode.get(row.id) ?? [],
    meta: JSON.parse(row.metaJson),
  }));

  const edges: GEdge[] = persisted.edges.map((row) => ({
    id: row.id,
    from: row.fromId,
    to: row.toId,
    type: row.type as GEdge["type"],
    status: row.status as GEdge["status"],
    evidence: row.evidence as GEdge["evidence"],
    provenance: JSON.parse(row.provenanceJson),
    reason: row.reason,
    findings: findingsByEdge.get(row.id) ?? [],
    meta: {},
  }));

  return buildGraph({ scan: persisted.scan, nodes, edges });
}
