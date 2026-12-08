/**
 * Overlay integration (§7) — plugging existing Audit & Quality scanners into the
 * shared graph.
 *
 * The scanners are not rebuilt; they are evidence producers. For each finding we
 * map its `location` to the tightest-fitting node or edge by source range (the
 * same ranges the graph already stores). When a finding lands on a node/edge
 * that sits on a journey path, the whole affected sub-path is marked at risk
 * (§7.3) so findings are actionable per feature, not a count at the top.
 */
import type { AssuranceGraph } from "../substrate/graph.types";
import { incomingEdges, reachableFrom } from "../substrate/graph";
import type { GNode, FindingRef } from "../substrate/node.types";
import type { GEdge } from "../substrate/edge.types";
import type { Finding } from "../substrate/finding.types";
import type { Journey } from "./grouping";
import {
  normalizePath,
  buildFindingId,
} from "../substrate/ids";
import {
  rangeSize,
  type Provenance,
  type EvidenceLevel,
} from "../substrate/provenance.types";

export type WorkspaceAssuranceSeverity =
  | "blocker"
  | "critical"
  | "high"
  | "medium"
  | "low"
  | "advisory";

export type WorkspaceOverlayMode =
  | "none"
  | "critical-quality"
  | "security"
  | "critical-quality-and-security";

export type WorkspaceOverlayConfidence =
  | "certain"
  | "strong"
  | "moderate"
  | "weak";

export interface WorkspaceFindingAttachment {
  id: string;
  findingId: string;
  producer: Finding["producer"];
  ruleId: string;
  title: string;
  originalSeverity: Finding["severity"];
  severity: WorkspaceAssuranceSeverity;
  confidence: WorkspaceOverlayConfidence;
  evidenceTier: EvidenceLevel;
  isCriticalQuality: boolean;
  isSecurityRisk: boolean;
  blockIds: string[];
  edgeIds: string[];
  propagatedBlockIds: string[];
  journeyIds: string[];
  capabilityIds: string[];
  sourceRanges: Provenance[];
  location: Finding["location"];
  meta: Record<string, unknown>;
  reason: string;
}

export interface WorkspaceOverlayBucketSummary {
  total: number;
  findingIds: string[];
  bySeverity: Record<WorkspaceAssuranceSeverity, number>;
}

export interface WorkspaceOverlaySummary {
  totalFindings: number;
  attachedFindings: number;
  unattachedFindings: number;
  criticalQuality: WorkspaceOverlayBucketSummary;
  security: WorkspaceOverlayBucketSummary;
  bySeverity: Record<WorkspaceAssuranceSeverity, number>;
  modeCounts: Record<WorkspaceOverlayMode, number>;
}

export interface WorkspaceOverlayIndexes {
  attachments: WorkspaceFindingAttachment[];
  summary: WorkspaceOverlaySummary;
  byFindingId: Record<string, WorkspaceFindingAttachment>;
  byBlockId: Record<string, string[]>;
  byEdgeId: Record<string, string[]>;
  byJourneyId: Record<string, string[]>;
  byCapabilityId: Record<string, string[]>;
  criticalQualityFindingIds: string[];
  securityFindingIds: string[];
}

export interface PathRisk {
  findingId: string;
  ruleId: string;
  severity: Finding["severity"];
  assuranceSeverity?: WorkspaceAssuranceSeverity;
  producer: Finding["producer"];
  /** Node ids on the at-risk sub-path (anchor node + everything downstream). */
  affectedNodeIds: string[];
  affectedEdgeIds?: string[];
  message: string;
}

export interface OverlayResult {
  graph: AssuranceGraph;
  /** Findings that could not be attached (no element covers their range). */
  unattached: Finding[];
  /** Sub-path risks propagated from findings on journey paths. */
  pathRisks: PathRisk[];
  overlays: WorkspaceOverlayIndexes;
}

function toFindingRef(finding: Finding, id: string): FindingRef {
  return {
    findingId: id,
    producer: finding.producer,
    severity: finding.severity,
    ruleId: finding.ruleId,
    title: finding.title,
  };
}

function emptySeverityCounts(): Record<WorkspaceAssuranceSeverity, number> {
  return {
    blocker: 0,
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    advisory: 0,
  };
}

function emptyBucket(): WorkspaceOverlayBucketSummary {
  return {
    total: 0,
    findingIds: [],
    bySeverity: emptySeverityCounts(),
  };
}

function stringMeta(finding: Finding, key: string): string | undefined {
  const value = finding.meta?.[key];
  return typeof value === "string" ? value : undefined;
}

function truthyMeta(finding: Finding, key: string): boolean {
  const value = finding.meta?.[key];
  return value === true || value === "true" || value === 1 || value === "1";
}

function normalizeAssuranceSeverity(finding: Finding): WorkspaceAssuranceSeverity {
  const explicit = stringMeta(finding, "assuranceSeverity");
  if (
    explicit === "blocker" ||
    explicit === "critical" ||
    explicit === "high" ||
    explicit === "medium" ||
    explicit === "low" ||
    explicit === "advisory"
  ) {
    return explicit;
  }
  if (
    truthyMeta(finding, "launchBlocking") ||
    truthyMeta(finding, "releaseBlocking") ||
    truthyMeta(finding, "blocker")
  ) {
    return "blocker";
  }

  switch (String(finding.severity)) {
    case "critical":
      return "critical";
    case "high":
      return "high";
    case "medium":
      return "medium";
    case "low":
      return "low";
    case "warning":
      return "medium";
    case "info":
    default:
      return "advisory";
  }
}

function confidenceFromFinding(finding: Finding): WorkspaceOverlayConfidence {
  const explicit = stringMeta(finding, "confidence")?.toLowerCase();
  if (
    explicit === "certain" ||
    explicit === "strong" ||
    explicit === "moderate" ||
    explicit === "weak"
  ) {
    return explicit;
  }
  if (explicit === "high") {
    return "strong";
  }
  if (explicit === "low" || explicit === "inferred") {
    return "weak";
  }
  // The Quality engine states confidence as confirmed/likely/possible. Falling
  // through to the severity guess below discarded that and re-derived it from
  // severity, which is a different question — a rule can be certain that a
  // low-impact thing is true. Carry the engine's own answer instead.
  if (explicit === "confirmed") {
    return "certain";
  }
  if (explicit === "likely") {
    return "strong";
  }
  if (explicit === "possible") {
    return "weak";
  }
  return finding.severity === "critical" || finding.severity === "high"
    ? "strong"
    : "moderate";
}

function evidenceTierFromFinding(finding: Finding): EvidenceLevel {
  const explicit = stringMeta(finding, "evidenceTier") ?? stringMeta(finding, "evidence");
  if (
    explicit === "observed" ||
    explicit === "structural" ||
    explicit === "runtime" ||
    explicit === "inferred"
  ) {
    return explicit;
  }
  return "observed";
}

function weakOrInferred(finding: Finding): boolean {
  return confidenceFromFinding(finding) === "weak" || evidenceTierFromFinding(finding) === "inferred";
}

export function isCriticalQualityFinding(finding: Finding): boolean {
  if (finding.producer !== "quality" || weakOrInferred(finding)) {
    return false;
  }
  const severity = normalizeAssuranceSeverity(finding);
  return (
    severity === "blocker" ||
    severity === "critical" ||
    severity === "high" ||
    truthyMeta(finding, "criticalQuality") ||
    truthyMeta(finding, "launchBlocking")
  );
}

export function isSecurityRiskFinding(finding: Finding): boolean {
  if (finding.producer !== "audit" || weakOrInferred(finding)) {
    return false;
  }
  const severity = normalizeAssuranceSeverity(finding);
  return severity === "blocker" || severity === "critical" || severity === "high";
}

function attachmentReason(input: {
  finding: Finding;
  node?: GNode;
  edge?: GEdge;
  propagatedBlockIds: string[];
}): string {
  const targets: string[] = [];
  if (input.node) {
    targets.push(`block ${input.node.id}`);
  }
  if (input.edge) {
    targets.push(`edge ${input.edge.id}`);
  }
  const propagation =
    input.propagatedBlockIds.length > 0
      ? ` Propagated to ${input.propagatedBlockIds.length} downstream block(s) for path impact.`
      : "";
  return `${input.finding.producer} finding ${input.finding.ruleId} attached by source-range containment to ${targets.join(
    " and ",
  )}.${propagation}`;
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values)].sort();
}

function buildAttachment(input: {
  finding: Finding;
  findingId: string;
  node?: GNode;
  edge?: GEdge;
  propagatedBlockIds: string[];
}): WorkspaceFindingAttachment {
  const sourceRanges = [input.node?.provenance, input.edge?.provenance].filter(
    (item): item is Provenance => Boolean(item),
  );
  return {
    id: `attach:${input.findingId}`,
    findingId: input.findingId,
    producer: input.finding.producer,
    ruleId: input.finding.ruleId,
    title: input.finding.title,
    originalSeverity: input.finding.severity,
    severity: normalizeAssuranceSeverity(input.finding),
    confidence: confidenceFromFinding(input.finding),
    evidenceTier: evidenceTierFromFinding(input.finding),
    isCriticalQuality: isCriticalQualityFinding(input.finding),
    isSecurityRisk: isSecurityRiskFinding(input.finding),
    blockIds: input.node ? [input.node.id] : [],
    edgeIds: input.edge ? [input.edge.id] : [],
    propagatedBlockIds: uniqueSorted(input.propagatedBlockIds),
    journeyIds: [],
    capabilityIds: [],
    sourceRanges,
    location: input.finding.location,
    meta: input.finding.meta ?? {},
    reason: attachmentReason(input),
  };
}

function addBucketFinding(
  bucket: WorkspaceOverlayBucketSummary,
  findingId: string,
  severity: WorkspaceAssuranceSeverity,
): void {
  bucket.total += 1;
  bucket.findingIds.push(findingId);
  bucket.bySeverity[severity] += 1;
}

function buildOverlayIndexes(input: {
  attachments: WorkspaceFindingAttachment[];
  totalFindings: number;
  unattachedFindings: number;
}): WorkspaceOverlayIndexes {
  const byFindingId: Record<string, WorkspaceFindingAttachment> = {};
  const byBlockId: Record<string, string[]> = {};
  const byEdgeId: Record<string, string[]> = {};
  const byJourneyId: Record<string, string[]> = {};
  const byCapabilityId: Record<string, string[]> = {};
  const bySeverity = emptySeverityCounts();
  const criticalQuality = emptyBucket();
  const security = emptyBucket();

  for (const attachment of input.attachments) {
    byFindingId[attachment.findingId] = attachment;
    bySeverity[attachment.severity] += 1;
    for (const blockId of uniqueSorted([...attachment.blockIds, ...attachment.propagatedBlockIds])) {
      (byBlockId[blockId] ??= []).push(attachment.findingId);
    }
    for (const edgeId of attachment.edgeIds) {
      (byEdgeId[edgeId] ??= []).push(attachment.findingId);
    }
    for (const journeyId of attachment.journeyIds) {
      (byJourneyId[journeyId] ??= []).push(attachment.findingId);
    }
    for (const capabilityId of attachment.capabilityIds) {
      (byCapabilityId[capabilityId] ??= []).push(attachment.findingId);
    }
    if (attachment.isCriticalQuality) {
      addBucketFinding(criticalQuality, attachment.findingId, attachment.severity);
    }
    if (attachment.isSecurityRisk) {
      addBucketFinding(security, attachment.findingId, attachment.severity);
    }
  }

  for (const ids of Object.values(byBlockId)) {
    ids.sort();
  }
  for (const ids of Object.values(byEdgeId)) {
    ids.sort();
  }
  for (const ids of Object.values(byJourneyId)) {
    ids.sort();
  }
  for (const ids of Object.values(byCapabilityId)) {
    ids.sort();
  }
  criticalQuality.findingIds.sort();
  security.findingIds.sort();

  const summary: WorkspaceOverlaySummary = {
    totalFindings: input.totalFindings,
    attachedFindings: input.attachments.length,
    unattachedFindings: input.unattachedFindings,
    criticalQuality,
    security,
    bySeverity,
    modeCounts: {
      none: 0,
      "critical-quality": criticalQuality.total,
      security: security.total,
      "critical-quality-and-security": uniqueSorted([
        ...criticalQuality.findingIds,
        ...security.findingIds,
      ]).length,
    },
  };

  return {
    attachments: [...input.attachments].sort((a, b) =>
      a.findingId < b.findingId ? -1 : a.findingId > b.findingId ? 1 : 0,
    ),
    summary,
    byFindingId: Object.fromEntries(
      Object.entries(byFindingId).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    ),
    byBlockId: Object.fromEntries(
      Object.entries(byBlockId).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    ),
    byEdgeId: Object.fromEntries(
      Object.entries(byEdgeId).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    ),
    byJourneyId: Object.fromEntries(
      Object.entries(byJourneyId).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    ),
    byCapabilityId: Object.fromEntries(
      Object.entries(byCapabilityId).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    ),
    criticalQualityFindingIds: criticalQuality.findingIds,
    securityFindingIds: security.findingIds,
  };
}

export function withJourneyImpacts(
  overlays: WorkspaceOverlayIndexes,
  journeys: Journey[],
): WorkspaceOverlayIndexes {
  const attachments = overlays.attachments.map((attachment) => {
    const affectedBlocks = new Set([...attachment.blockIds, ...attachment.propagatedBlockIds]);
    const journeyIds: string[] = [];
    const capabilityIds: string[] = [];
    for (const journey of journeys) {
      if (journey.orderedNodeIds.some((id) => affectedBlocks.has(id))) {
        journeyIds.push(journey.id);
        capabilityIds.push(journey.capability);
      }
    }
    return {
      ...attachment,
      journeyIds: uniqueSorted([...attachment.journeyIds, ...journeyIds]),
      capabilityIds: uniqueSorted([...attachment.capabilityIds, ...capabilityIds]),
    };
  });
  return buildOverlayIndexes({
    attachments,
    totalFindings: overlays.summary.totalFindings,
    unattachedFindings: overlays.summary.unattachedFindings,
  });
}

/** True when `finding.location` is fully covered by `provenance`. */
function covers(provenance: Provenance, finding: Finding): boolean {
  return (
    normalizePath(provenance.file) === normalizePath(finding.location.file) &&
    finding.location.startLine >= provenance.startLine &&
    finding.location.endLine <= provenance.endLine
  );
}

/**
 * Finds the tightest node whose range covers the finding, then the tightest
 * covering edge. A finding on a call site attaches to that edge; a finding on a
 * route body attaches to the route node.
 */
function findTightestTargets(
  graph: AssuranceGraph,
  finding: Finding,
): { node?: GNode; edge?: GEdge } {
  let bestNode: GNode | undefined;
  for (const node of graph.nodes) {
    if (covers(node.provenance, finding)) {
      if (!bestNode || rangeSize(node.provenance) < rangeSize(bestNode.provenance)) {
        bestNode = node;
      }
    }
  }

  let bestEdge: GEdge | undefined;
  for (const edge of graph.edges) {
    if (covers(edge.provenance, finding)) {
      if (!bestEdge || rangeSize(edge.provenance) < rangeSize(bestEdge.provenance)) {
        bestEdge = edge;
      }
    }
  }

  return { node: bestNode, edge: bestEdge };
}

/**
 * Attaches findings to the graph and propagates path risk. Returns a new graph
 * (input is not mutated) plus unattached findings and the propagated risks.
 */
export function integrateFindings(
  graph: AssuranceGraph,
  findings: Finding[],
): OverlayResult {
  // Work on shallow clones so the input graph is not mutated.
  const clonedNodes = graph.nodes.map((n) => ({ ...n, findings: [...n.findings] }));
  const clonedEdges = graph.edges.map((e) => ({ ...e, findings: [...e.findings] }));
  const nodeById = new Map(clonedNodes.map((n) => [n.id, n]));
  const edgeById = new Map(clonedEdges.map((e) => [e.id, e]));

  const next: AssuranceGraph = {
    ...graph,
    nodes: clonedNodes,
    edges: clonedEdges,
    byId: Object.fromEntries(nodeById),
    outgoing: {},
    incoming: {},
  };
  // Rebuild adjacency indexes on the cloned edges.
  for (const node of clonedNodes) {
    next.outgoing[node.id] = [];
    next.incoming[node.id] = [];
  }
  for (const edge of clonedEdges) {
    (next.outgoing[edge.from] ??= []).push(edge);
    if (edge.to !== null) {
      (next.incoming[edge.to] ??= []).push(edge);
    }
  }

  const unattached: Finding[] = [];
  const pathRisks: PathRisk[] = [];
  const attachments: WorkspaceFindingAttachment[] = [];

  // Deterministic order: sort findings by (file, line, ruleId).
  const ordered = [...findings].sort((a, b) => {
    const fa = normalizePath(a.location.file);
    const fb = normalizePath(b.location.file);
    if (fa !== fb) return fa < fb ? -1 : 1;
    if (a.location.startLine !== b.location.startLine) {
      return a.location.startLine - b.location.startLine;
    }
    return a.ruleId < b.ruleId ? -1 : a.ruleId > b.ruleId ? 1 : 0;
  });

  for (const finding of ordered) {
    const id =
      finding.id ??
      buildFindingId({
        producer: finding.producer,
        ruleId: finding.ruleId,
        location: finding.location,
      });
    const ref = toFindingRef(finding, id);
    const { node, edge } = findTightestTargets(next, finding);

    if (!node && !edge) {
      unattached.push(finding);
      continue;
    }

    // Prefer the tighter of node vs edge as the primary anchor; attach to both
    // when both cover the finding (a call-site edge inside a route node).
    if (edge) {
      edge.findings.push(ref);
    }
    if (node) {
      node.findings.push(ref);
    }

    // Path propagation: anchor node is the node itself, or the source of the edge.
    // It is intentionally bounded so a local finding does not light up an
    // entire large graph merely because a shared module is reachable.
    const anchorId = node?.id ?? edge?.from;
    const downstream = anchorId ? reachableFrom(next, anchorId, 4) : [];
    if (anchorId) {
      pathRisks.push({
        findingId: id,
        ruleId: finding.ruleId,
        severity: finding.severity,
        assuranceSeverity: normalizeAssuranceSeverity(finding),
        producer: finding.producer,
        affectedNodeIds: [anchorId, ...downstream],
        affectedEdgeIds: edge ? [edge.id] : [],
        message: `${finding.title} affects the path from ${anchorId}.`,
      });
    }

    attachments.push(
      buildAttachment({
        finding,
        findingId: id,
        node,
        edge,
        propagatedBlockIds: anchorId ? [anchorId, ...downstream] : [],
      }),
    );
  }

  return {
    graph: next,
    unattached,
    pathRisks,
    overlays: buildOverlayIndexes({
      attachments,
      totalFindings: ordered.length,
      unattachedFindings: unattached.length,
    }),
  };
}

/** Returns every finding ref attached to a node id, deduped by findingId. */
export function findingsOnNode(graph: AssuranceGraph, nodeId: string): FindingRef[] {
  const node = graph.byId[nodeId];
  if (!node) {
    return [];
  }
  const seen = new Set<string>();
  const refs: FindingRef[] = [];
  for (const ref of node.findings) {
    if (!seen.has(ref.findingId)) {
      seen.add(ref.findingId);
      refs.push(ref);
    }
  }
  for (const edge of incomingEdges(graph, nodeId)) {
    for (const ref of edge.findings) {
      if (!seen.has(ref.findingId)) {
        seen.add(ref.findingId);
        refs.push(ref);
      }
    }
  }
  return refs;
}

/** A finding selected by an overlay mode, with its exact source location. */
export interface OverlayViewFinding {
  findingId: string;
  producer: Finding["producer"];
  ruleId: string;
  title: string;
  severity: WorkspaceAssuranceSeverity;
  originalSeverity: Finding["severity"];
  isCriticalQuality: boolean;
  isSecurityRisk: boolean;
  /** Anchor shapes the finding sits on. */
  blockIds: string[];
  edgeIds: string[];
  /** The at-risk sub-path the finding propagates to (bounded). */
  propagatedBlockIds: string[];
  /** Exact file + line range that produced the finding. */
  location: Finding["location"];
  sourceRanges: Provenance[];
  reason: string;
}

/**
 * The filtered chart view behind the two overlay buttons. `inScope*` are the
 * anchor shapes to render; `atRiskNodeIds` are the propagated path a client may
 * dim. Everything else in the graph can be hidden so the chart shows ONLY the
 * critical security / quality issues.
 */
export interface OverlayView {
  mode: WorkspaceOverlayMode;
  inScopeNodeIds: string[];
  inScopeEdgeIds: string[];
  atRiskNodeIds: string[];
  findings: OverlayViewFinding[];
  summary: { criticalQuality: number; security: number; total: number };
}

function overlayModeSelects(
  mode: WorkspaceOverlayMode,
  attachment: WorkspaceFindingAttachment,
): boolean {
  switch (mode) {
    case "critical-quality":
      return attachment.isCriticalQuality;
    case "security":
      return attachment.isSecurityRisk;
    case "critical-quality-and-security":
      return attachment.isCriticalQuality || attachment.isSecurityRisk;
    case "none":
    default:
      return false;
  }
}

/**
 * Projects the overlay-filtered chart view for a mode. Deterministic and derived
 * only from the overlay indexes (which already carry the exact locations), so it
 * can back both the `?overlay=` graph filter and the dedicated overlay endpoint.
 */
export function projectOverlayView(input: {
  overlays: WorkspaceOverlayIndexes;
  mode: WorkspaceOverlayMode;
}): OverlayView {
  const chosen = input.overlays.attachments
    .filter((attachment) => overlayModeSelects(input.mode, attachment))
    .sort((a, b) => (a.findingId < b.findingId ? -1 : a.findingId > b.findingId ? 1 : 0));

  const nodeIds = new Set<string>();
  const edgeIds = new Set<string>();
  const atRisk = new Set<string>();

  const findings: OverlayViewFinding[] = chosen.map((attachment) => {
    attachment.blockIds.forEach((id) => nodeIds.add(id));
    attachment.edgeIds.forEach((id) => edgeIds.add(id));
    attachment.propagatedBlockIds.forEach((id) => atRisk.add(id));
    return {
      findingId: attachment.findingId,
      producer: attachment.producer,
      ruleId: attachment.ruleId,
      title: attachment.title,
      severity: attachment.severity,
      originalSeverity: attachment.originalSeverity,
      isCriticalQuality: attachment.isCriticalQuality,
      isSecurityRisk: attachment.isSecurityRisk,
      blockIds: attachment.blockIds,
      edgeIds: attachment.edgeIds,
      propagatedBlockIds: attachment.propagatedBlockIds,
      location: attachment.location,
      sourceRanges: attachment.sourceRanges,
      reason: attachment.reason,
    };
  });

  return {
    mode: input.mode,
    inScopeNodeIds: [...nodeIds].sort(),
    inScopeEdgeIds: [...edgeIds].sort(),
    atRiskNodeIds: [...atRisk].sort(),
    findings,
    summary: {
      criticalQuality: chosen.filter((a) => a.isCriticalQuality).length,
      security: chosen.filter((a) => a.isSecurityRisk).length,
      total: chosen.length,
    },
  };
}
