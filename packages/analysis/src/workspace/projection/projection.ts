/**
 * Projection & redaction (§13). One graph, two views produced by a projection
 * layer. The client projection is a HARD projection rule enforced server-side:
 * it is built by *whitelisting* client-safe fields, never by stripping an
 * internal object, so a new internal field can never leak by omission.
 */
import type { AssuranceGraph } from "../substrate/graph.types";
import { incomingEdges, outgoingEdges, reachableFrom } from "../substrate/graph";
import { isBlockingSeverity } from "../substrate/finding.types";
import type { ReconciliationRow } from "../engines/reconciliation.types";
import type { JourneyRollup } from "../engines/rollup";
import type { Journey } from "../engines/grouping";
import type { GNode, FindingRef } from "../substrate/node.types";
import type { GEdge } from "../substrate/edge.types";
import type { ElementConfidence, Provenance } from "../substrate/provenance.types";
import type { WorkspaceOverlayIndexes } from "../engines/overlay-integration";
import type {
  ClientCapabilityRow,
  ClientCellStatus,
  ClientMap,
  EdgeHoverSummary,
  FindingCountSummary,
  HoverSourceRange,
  InternalMap,
  RelatedFileSummary,
  ShapeFinding,
  ShapeHoverSummary,
  VerificationStatus,
} from "./projection.types";

/**
 * Resolves a shape's finding refs to their exact source locations + overlay
 * bucket, using the overlay indexes (which carry each finding's precise range).
 * Deterministic; deduped by finding id; sorted worst-severity first.
 */
function shapeFindingsFromRefs(
  refs: FindingRef[],
  overlays?: WorkspaceOverlayIndexes,
): ShapeFinding[] {
  const seen = new Set<string>();
  const out: ShapeFinding[] = [];
  for (const ref of refs) {
    if (seen.has(ref.findingId)) {
      continue;
    }
    seen.add(ref.findingId);
    const attachment = overlays?.byFindingId[ref.findingId];
    const bucket: ShapeFinding["bucket"] = attachment?.isSecurityRisk
      ? "security"
      : attachment?.isCriticalQuality
        ? "critical-quality"
        : "other";
    out.push({
      findingId: ref.findingId,
      producer: ref.producer,
      ruleId: ref.ruleId,
      title: ref.title,
      severity: ref.severity,
      bucket,
      location: attachment ? attachment.location : null,
    });
  }
  const severityRank: Record<ShapeFinding["severity"], number> = {
    critical: 0,
    high: 1,
    medium: 2,
    low: 3,
    info: 4,
  };
  return out.sort((a, b) => {
    if (severityRank[a.severity] !== severityRank[b.severity]) {
      return severityRank[a.severity] - severityRank[b.severity];
    }
    return a.findingId < b.findingId ? -1 : a.findingId > b.findingId ? 1 : 0;
  });
}

export function projectInternalMap(input: {
  graph: AssuranceGraph;
  reconciliation: ReconciliationRow[];
  journeys: JourneyRollup[];
}): InternalMap {
  return {
    scan: input.graph.scan,
    graph: input.graph,
    reconciliation: input.reconciliation,
    journeys: input.journeys,
  };
}

function familyCell(
  graph: AssuranceGraph,
  journey: Journey,
  family: "frontend" | "backend" | "data",
): ClientCellStatus {
  const nodes = journey.orderedNodeIds
    .map((id) => graph.byId[id])
    .filter((node) => node && node.family === family);

  if (nodes.length === 0) {
    return family === "data" ? "none" : "missing";
  }

  // If any outgoing edge from a node of this family is broken => missing link.
  for (const node of nodes) {
    for (const edge of outgoingEdges(graph, node.id)) {
      if (edge.status === "broken") {
        return "missing";
      }
    }
  }
  return "connected";
}

function securityCell(graph: AssuranceGraph, journey: Journey): ClientCellStatus {
  let anyFinding = false;
  let hasControl = false;
  for (const id of journey.orderedNodeIds) {
    const node = graph.byId[id];
    if (!node) {
      continue;
    }
    for (const ref of node.findings) {
      if (ref.producer !== "audit") {
        continue;
      }
      anyFinding = true;
      if (isBlockingSeverity(ref.severity)) {
        return "high-issue";
      }
    }
    // A security control applied on the path (auth/authorization/validation
    // edge, or an attached security-control node) reads as "verified".
    if (node.type === "security-control") {
      hasControl = true;
    }
    for (const edge of outgoingEdges(graph, id)) {
      if (
        edge.type === "authenticatesThrough" ||
        edge.type === "authorizes" ||
        edge.type === "validates"
      ) {
        hasControl = true;
      }
      for (const ref of edge.findings) {
        if (ref.producer === "audit") {
          anyFinding = true;
          if (isBlockingSeverity(ref.severity)) {
            return "high-issue";
          }
        }
      }
    }
  }
  if (hasControl) {
    return "verified";
  }
  return anyFinding ? "partial" : "not-assessed";
}

function testsCell(graph: AssuranceGraph, journey: Journey): ClientCellStatus {
  let hasRuntime = false;
  let hasAnyTest = false;
  for (const id of journey.orderedNodeIds) {
    for (const edge of outgoingEdges(graph, id)) {
      if (edge.type === "testedBy") {
        hasAnyTest = true;
      }
      if (edge.status === "runtime-verified" || edge.evidence === "runtime") {
        hasRuntime = true;
      }
    }
  }
  if (hasRuntime) {
    return "verified";
  }
  if (hasAnyTest) {
    return "partial";
  }
  return "missing";
}

/**
 * Builds the redacted client map. Each field is explicitly derived from a
 * whitelisted, redacted computation; no internal object is passed through.
 */
export function projectClientMap(input: {
  graph: AssuranceGraph;
  journeys: Journey[];
  rollups: JourneyRollup[];
  verificationDate?: string | null;
}): ClientMap {
  const rollupById = new Map(input.rollups.map((r) => [r.journeyId, r]));

  const capabilities: ClientCapabilityRow[] = input.journeys
    .map((journey) => {
      const rollup = rollupById.get(journey.id);
      const row: ClientCapabilityRow = {
        capability: journey.capability,
        frontend: familyCell(input.graph, journey, "frontend"),
        backend: familyCell(input.graph, journey, "backend"),
        data: familyCell(input.graph, journey, "data"),
        security: securityCell(input.graph, journey),
        tests: testsCell(input.graph, journey),
        status: rollup?.status ?? "incomplete",
      };
      return row;
    })
    .sort((a, b) => (a.capability < b.capability ? -1 : 1));

  return {
    repo: input.graph.scan.repo,
    branch: input.graph.scan.branch,
    commit: input.graph.scan.commit,
    verificationDate: input.verificationDate ?? null,
    capabilities,
  };
}

function sourceRangeFromProvenance(
  provenance: Provenance,
  reason: string,
): HoverSourceRange {
  return {
    repositoryId: provenance.repo,
    branch: provenance.branch,
    commitSha: provenance.commit,
    filePath: provenance.file,
    symbol: provenance.symbol,
    startLine: provenance.startLine,
    endLine: provenance.endLine,
    startColumn: provenance.startColumn,
    endColumn: provenance.endColumn,
    fileContentHash: provenance.fileContentHash,
    producer: provenance.producer,
    producerVersion: provenance.producerVersion,
    reason,
  };
}

function statusForNode(node: GNode): ShapeHoverSummary["status"] {
  if (node.evidence === "inferred" || node.confidence === "inferred") {
    return "inferred";
  }
  if (node.family === "data" && node.type === "external-api") {
    return "external";
  }
  return "active";
}

function emptyFindingCounts(): FindingCountSummary {
  return {
    total: 0,
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    info: 0,
  };
}

function addFinding(counts: FindingCountSummary, ref: FindingRef): void {
  counts.total += 1;
  switch (ref.severity) {
    case "critical":
      counts.critical += 1;
      return;
    case "high":
      counts.high += 1;
      return;
    case "medium":
      counts.medium += 1;
      return;
    case "low":
      counts.low += 1;
      return;
    case "info":
      counts.info += 1;
      return;
  }
}

function findingCounts(refs: FindingRef[], producer: FindingRef["producer"]): FindingCountSummary {
  const counts = emptyFindingCounts();
  for (const ref of refs) {
    if (ref.producer === producer) {
      addFinding(counts, ref);
    }
  }
  return counts;
}

function combineFindingCounts(
  left: FindingCountSummary,
  right: FindingCountSummary,
): FindingCountSummary {
  return {
    total: left.total + right.total,
    critical: left.critical + right.critical,
    high: left.high + right.high,
    medium: left.medium + right.medium,
    low: left.low + right.low,
    info: left.info + right.info,
  };
}

function confidenceForEdge(edge: GEdge): ElementConfidence {
  return edge.evidence === "inferred" ||
    edge.status === "unknown" ||
    edge.status === "ambiguous" ||
    edge.status === "partially-resolved" ||
    edge.status === "suppressed"
    ? "inferred"
    : "certain";
}

function edgeReason(edge: GEdge): string {
  if (edge.reason) {
    return edge.reason;
  }
  if (edge.to === null) {
    return "The target is not represented by an in-repo graph node.";
  }
  return `${edge.type} relationship is represented by graph evidence ${edge.id}.`;
}

function relatedSummaryForEdge(
  graph: AssuranceGraph,
  edge: GEdge,
  direction: RelatedFileSummary["direction"],
  depth: number,
): RelatedFileSummary | null {
  const relatedNodeId = direction === "outgoing" ? edge.to : edge.from;
  const relatedNode = relatedNodeId ? graph.byId[relatedNodeId] : undefined;
  const provenance = relatedNode?.provenance ?? edge.provenance;

  return {
    filePath: provenance.file,
    startLine: provenance.startLine,
    endLine: provenance.endLine,
    relationship: edge.type,
    direction,
    depth,
    status: edge.status,
    confidence: confidenceForEdge(edge),
    reason: edgeReason(edge),
  };
}

function dedupeRelatedRows(rows: RelatedFileSummary[]): RelatedFileSummary[] {
  const seen = new Set<string>();
  const result: RelatedFileSummary[] = [];
  for (const row of rows) {
    const key = [
      row.filePath,
      row.startLine ?? "",
      row.endLine ?? "",
      row.relationship,
      row.direction,
      row.depth,
      row.status,
      row.reason,
    ].join("\u0000");
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(row);
  }
  return result;
}

function statusRank(status: GEdge["status"]): number {
  switch (status) {
    case "broken":
      return 0;
    case "unknown":
      return 1;
    case "ambiguous":
      return 2;
    case "external":
      return 3;
    case "suppressed":
      return 4;
    case "partially-resolved":
      return 5;
    case "structurally-verified":
      return 6;
    case "runtime-verified":
      return 7;
  }
}

function sortRelatedRows(rows: RelatedFileSummary[]): RelatedFileSummary[] {
  return [...rows].sort((a, b) => {
    if (a.depth !== b.depth) return a.depth - b.depth;
    const statusDelta = statusRank(a.status) - statusRank(b.status);
    if (statusDelta !== 0) return statusDelta;
    const left = `${a.relationship}:${a.direction}:${a.filePath}:${a.startLine ?? 0}`;
    const right = `${b.relationship}:${b.direction}:${b.filePath}:${b.startLine ?? 0}`;
    return left < right ? -1 : left > right ? 1 : 0;
  });
}

function collectRelatedRows(
  graph: AssuranceGraph,
  nodeId: string,
  maxDepth = 2,
): RelatedFileSummary[] {
  const rows: RelatedFileSummary[] = [];

  const directEdges = [
    ...outgoingEdges(graph, nodeId).map((edge) => ({ edge, direction: "outgoing" as const })),
    ...incomingEdges(graph, nodeId).map((edge) => ({ edge, direction: "incoming" as const })),
  ];

  for (const item of directEdges) {
    const row = relatedSummaryForEdge(graph, item.edge, item.direction, 1);
    if (row) rows.push(row);
  }

  if (maxDepth > 1) {
    const relatedIds = new Set(reachableFrom(graph, nodeId, maxDepth));
    for (const relatedId of relatedIds) {
      if (relatedId === nodeId) {
        continue;
      }
      for (const edge of outgoingEdges(graph, relatedId)) {
        const row = relatedSummaryForEdge(graph, edge, "outgoing", 2);
        if (row) rows.push(row);
      }
    }
  }

  return sortRelatedRows(dedupeRelatedRows(rows));
}

function relatedCounts(rows: RelatedFileSummary[]): ShapeHoverSummary["relatedSummary"] {
  const byRelationship: Record<string, number> = {};
  for (const row of rows) {
    byRelationship[row.relationship] = (byRelationship[row.relationship] ?? 0) + 1;
  }
  return {
    directCount: rows.filter((row) => row.depth === 1).length,
    transitiveCount: rows.filter((row) => row.depth > 1).length,
    byRelationship: Object.fromEntries(
      Object.entries(byRelationship).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    ),
  };
}

function incidentEdges(graph: AssuranceGraph, nodeId: string): GEdge[] {
  return [...outgoingEdges(graph, nodeId), ...incomingEdges(graph, nodeId)];
}

function nodeFindingCounts(
  graph: AssuranceGraph,
  node: GNode,
  producer: FindingRef["producer"],
): FindingCountSummary {
  let counts = findingCounts(node.findings, producer);
  for (const edge of incidentEdges(graph, node.id)) {
    counts = combineFindingCounts(counts, findingCounts(edge.findings, producer));
  }
  return counts;
}

function testStatusForNode(graph: AssuranceGraph, node: GNode): VerificationStatus {
  if (node.type === "test") {
    return node.evidence === "runtime" ? "runtime-verified" : "verified";
  }
  const edges = incidentEdges(graph, node.id).filter((edge) => edge.type === "testedBy");
  if (edges.some((edge) => edge.status === "runtime-verified" || edge.evidence === "runtime")) {
    return "runtime-verified";
  }
  if (edges.length > 0) {
    return "partial";
  }
  return "not-assessed";
}

function runtimeStatusForNode(graph: AssuranceGraph, node: GNode): VerificationStatus {
  if (node.evidence === "runtime") {
    return "runtime-verified";
  }
  return incidentEdges(graph, node.id).some(
    (edge) => edge.status === "runtime-verified" || edge.evidence === "runtime",
  )
    ? "runtime-verified"
    : "not-assessed";
}

function sourceLimitations(nodeOrEdge: { evidence: string; provenance: Provenance }): string[] {
  const limitations: string[] = [];
  if (nodeOrEdge.evidence === "inferred") {
    limitations.push("Evidence is inferred; this object must not be treated as an observed fact.");
  }
  if (!nodeOrEdge.provenance.startColumn || !nodeOrEdge.provenance.endColumn) {
    limitations.push("Column offsets are not available for this evidence range.");
  }
  if (!nodeOrEdge.provenance.fileContentHash) {
    limitations.push("File content hash is not available for this evidence range.");
  }
  return limitations;
}

/**
 * Engineering hover projection for one shape. It is derived only from canonical
 * graph facts; it never performs frontend-side inference or source reads.
 */
export function projectShapeHoverSummary(input: {
  graph: AssuranceGraph;
  nodeId: string;
  topRelatedLimit?: number;
  /** Overlay indexes, so each issue resolves to its exact source location. */
  overlays?: WorkspaceOverlayIndexes;
}): ShapeHoverSummary | null {
  const node = input.graph.byId[input.nodeId];
  if (!node) {
    return null;
  }

  const relatedRows = collectRelatedRows(input.graph, node.id);
  const topRelatedLimit = input.topRelatedLimit ?? 5;

  return {
    blockId: node.id,
    label: node.label,
    technicalName: node.provenance.symbol,
    kind: node.type,
    family: node.family,
    status: statusForNode(node),
    confidence: node.confidence,
    evidenceTier: node.evidence,
    primarySource: sourceRangeFromProvenance(node.provenance, "Primary graph provenance for this block."),
    additionalSources: incidentEdges(input.graph, node.id)
      .map((edge) =>
        sourceRangeFromProvenance(
          edge.provenance,
          `Relationship evidence for ${edge.type} (${edge.status}).`,
        ),
      )
      .sort((a, b) =>
        `${a.filePath}:${a.startLine}:${a.reason}` < `${b.filePath}:${b.startLine}:${b.reason}` ? -1 : 1,
      ),
    relatedSummary: relatedCounts(relatedRows),
    topRelatedFiles: relatedRows.slice(0, topRelatedLimit),
    securitySummary: nodeFindingCounts(input.graph, node, "audit"),
    qualitySummary: nodeFindingCounts(input.graph, node, "quality"),
    findings: shapeFindingsFromRefs(node.findings, input.overlays),
    testStatus: testStatusForNode(input.graph, node),
    runtimeStatus: runtimeStatusForNode(input.graph, node),
    limitations: sourceLimitations(node),
  };
}

function edgeFindingCounts(edge: GEdge, producer: FindingRef["producer"]): FindingCountSummary {
  return findingCounts(edge.findings, producer);
}

export function projectEdgeHoverSummary(input: {
  graph: AssuranceGraph;
  edgeId: string;
  /** Overlay indexes, so each issue resolves to its exact source location. */
  overlays?: WorkspaceOverlayIndexes;
}): EdgeHoverSummary | null {
  const edge = input.graph.edges.find((candidate) => candidate.id === input.edgeId);
  if (!edge) {
    return null;
  }

  const source = input.graph.byId[edge.from];
  const target = edge.to ? input.graph.byId[edge.to] : undefined;
  const relatedFiles = sortRelatedRows(
    dedupeRelatedRows(
      [
        relatedSummaryForEdge(input.graph, edge, "outgoing", 1),
        relatedSummaryForEdge(input.graph, edge, "incoming", 1),
      ].filter((row): row is RelatedFileSummary => Boolean(row)),
    ),
  );

  return {
    edgeId: edge.id,
    relationship: edge.type,
    directness: edge.directness ?? "direct",
    source: source
      ? {
          blockId: source.id,
          label: source.label,
          kind: source.type,
          source: sourceRangeFromProvenance(source.provenance, "Source endpoint for this relationship."),
        }
      : null,
    target: target
      ? {
          blockId: target.id,
          label: target.label,
          kind: target.type,
          source: sourceRangeFromProvenance(target.provenance, "Resolved target endpoint for this relationship."),
        }
      : null,
    unresolvedTarget: edge.to === null ? edgeReason(edge) : null,
    declaredAt: sourceRangeFromProvenance(edge.provenance, "Source range where this relationship was declared."),
    status: edge.status,
    confidence: confidenceForEdge(edge),
    evidenceTier: edge.evidence,
    evidenceIds: edge.evidenceIds ?? [],
    reason: edgeReason(edge),
    candidateTargetIds: edge.candidateTargetIds ?? [],
    resolverSteps: (edge.resolutionPath ?? []).map(
      (step) => `${step.resolver}: ${step.status} - ${step.reason}`,
    ),
    relatedFiles,
    securitySummary: edgeFindingCounts(edge, "audit"),
    qualitySummary: edgeFindingCounts(edge, "quality"),
    findings: shapeFindingsFromRefs(edge.findings, input.overlays),
    limitations: sourceLimitations(edge),
  };
}

/**
 * Defence-in-depth guard: asserts a serialized client payload contains none of
 * the internal field names. Call before any client-role response leaves the
 * server. Throws if an internal field is present anywhere in the object tree.
 */
const FORBIDDEN_CLIENT_KEYS = [
  "provenance",
  "file",
  "startLine",
  "endLine",
  "symbol",
  "evidence",
  "findings",
  "meta",
  "source",
  "reason",
  "graph",
  "nodes",
  "edges",
];

export function assertClientSafe(payload: unknown): void {
  const stack: unknown[] = [payload];
  while (stack.length > 0) {
    const current = stack.pop();
    if (Array.isArray(current)) {
      for (const item of current) {
        stack.push(item);
      }
      continue;
    }
    if (current && typeof current === "object") {
      for (const [key, value] of Object.entries(current)) {
        if (FORBIDDEN_CLIENT_KEYS.includes(key)) {
          throw new Error(
            `Client projection leak: forbidden internal field "${key}" present in client payload.`,
          );
        }
        stack.push(value);
      }
    }
  }
}
