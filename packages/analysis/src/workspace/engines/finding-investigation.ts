import type { AssuranceGraph } from "../substrate/graph.types";
import type { GNode } from "../substrate/node.types";
import type { GEdge } from "../substrate/edge.types";
import { incomingEdges, outgoingEdges } from "../substrate/graph";
import type { Provenance } from "../substrate/provenance.types";
import type { Journey } from "./grouping";
import type { JourneyRollup } from "./rollup";
import type { WorkspaceFindingAttachment } from "./overlay-integration";

export interface FindingRelatedFile {
  filePath: string;
  startLine: number;
  endLine: number;
  relationship: GEdge["type"] | "finding-source";
  direction: "incoming" | "outgoing" | "source";
  depth: 0 | 1 | 2;
  status: GEdge["status"] | "observed";
  confidence: GNode["confidence"];
  reason: string;
}

export interface FindingPathStep {
  id: string;
  kind: "block" | "edge";
  label: string;
  type: string;
  filePath: string;
  startLine: number;
  endLine: number;
  status: string;
  role:
    | "source"
    | "entry"
    | "control"
    | "service"
    | "data"
    | "external"
    | "test"
    | "relationship"
    | "context";
}

export interface FindingControlSummary {
  kind: string;
  status: "present" | "missing" | "late" | "unknown";
  blockId?: string;
  edgeId?: string;
  reason: string;
}

export interface FindingVerificationSummary {
  testEdges: string[];
  runtimeVerifiedEdges: string[];
  status: "runtime-verified" | "structurally-verified" | "not-verified";
}

export interface WorkspaceFindingInvestigation {
  findingId: string;
  title: string;
  ruleId: string;
  producer: WorkspaceFindingAttachment["producer"];
  severity: WorkspaceFindingAttachment["severity"];
  confidence: WorkspaceFindingAttachment["confidence"];
  evidenceTier: WorkspaceFindingAttachment["evidenceTier"];
  directBlockIds: string[];
  directEdgeIds: string[];
  propagatedBlockIds: string[];
  affectedJourneyIds: string[];
  affectedCapabilities: string[];
  sourceRanges: Provenance[];
  affectedPath: FindingPathStep[];
  relatedFiles: FindingRelatedFile[];
  controls: FindingControlSummary[];
  dataSinks: string[];
  externalProviders: string[];
  verification: FindingVerificationSummary;
  recommendation: string;
  verificationRequirements: string[];
  limitations: string[];
}

const CONTROL_EDGE_TYPES = new Set<GEdge["type"]>([
  "authenticatesThrough",
  "authenticated-by",
  "authorizes",
  "authorized-by",
  "ownership-checked-by",
  "validates",
  "validated-by",
  "sanitized-by",
  "rate-limited-by",
  "idempotency-protected-by",
  "feature-gated-by",
]);

function nodeRole(node: GNode): FindingPathStep["role"] {
  if (node.type === "security-control") return "control";
  if (node.family === "backend" && (node.type === "api-route" || node.type === "server-action")) return "entry";
  if (node.family === "backend" && node.type === "service") return "service";
  if (node.family === "data") return node.type === "external-api" ? "external" : "data";
  if (node.type === "test") return "test";
  return "context";
}

function stepFromNode(node: GNode, role: FindingPathStep["role"] = nodeRole(node)): FindingPathStep {
  return {
    id: node.id,
    kind: "block",
    label: node.label,
    type: node.type,
    filePath: node.provenance.file,
    startLine: node.provenance.startLine,
    endLine: node.provenance.endLine,
    status: node.evidence,
    role,
  };
}

function stepFromEdge(edge: GEdge): FindingPathStep {
  return {
    id: edge.id,
    kind: "edge",
    label: `${edge.from} -> ${edge.to ?? "unresolved"}`,
    type: edge.type,
    filePath: edge.provenance.file,
    startLine: edge.provenance.startLine,
    endLine: edge.provenance.endLine,
    status: edge.status,
    role: CONTROL_EDGE_TYPES.has(edge.type) ? "control" : "relationship",
  };
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values)].sort();
}

function dedupeFiles(rows: FindingRelatedFile[]): FindingRelatedFile[] {
  const seen = new Set<string>();
  const result: FindingRelatedFile[] = [];
  for (const row of rows) {
    const key = [
      row.filePath,
      row.startLine,
      row.endLine,
      row.relationship,
      row.direction,
      row.depth,
      row.status,
      row.reason,
    ].join("\u0000");
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(row);
  }
  return result.sort((a, b) => {
    if (a.depth !== b.depth) return a.depth - b.depth;
    const left = `${a.relationship}:${a.filePath}:${a.startLine}:${a.reason}`;
    const right = `${b.relationship}:${b.filePath}:${b.startLine}:${b.reason}`;
    return left < right ? -1 : left > right ? 1 : 0;
  });
}

function relatedFileFromNode(node: GNode, reason: string): FindingRelatedFile {
  return {
    filePath: node.provenance.file,
    startLine: node.provenance.startLine,
    endLine: node.provenance.endLine,
    relationship: "finding-source",
    direction: "source",
    depth: 0,
    status: "observed",
    confidence: node.confidence,
    reason,
  };
}

function relatedFileFromEdge(
  graph: AssuranceGraph,
  edge: GEdge,
  direction: "incoming" | "outgoing",
  depth: 1 | 2,
): FindingRelatedFile {
  const targetId = direction === "outgoing" ? edge.to : edge.from;
  const target = targetId ? graph.byId[targetId] : undefined;
  const provenance = target?.provenance ?? edge.provenance;
  return {
    filePath: provenance.file,
    startLine: provenance.startLine,
    endLine: provenance.endLine,
    relationship: edge.type,
    direction,
    depth,
    status: edge.status,
    confidence:
      edge.evidence === "inferred" || edge.status === "unknown" || edge.status === "ambiguous"
        ? "inferred"
        : "certain",
    reason: edge.reason ?? `${edge.type} relationship participates in this finding's affected path.`,
  };
}

function affectedJourneys(input: {
  attachment: WorkspaceFindingAttachment;
  journeys: Journey[];
  rollups: JourneyRollup[];
}): { ids: string[]; capabilities: string[] } {
  const affectedIds = new Set([
    ...input.attachment.blockIds,
    ...input.attachment.propagatedBlockIds,
  ]);
  const ids: string[] = [];
  const capabilities: string[] = [];
  for (const journey of input.journeys) {
    if (journey.orderedNodeIds.some((id) => affectedIds.has(id))) {
      ids.push(journey.id);
      capabilities.push(journey.capability);
    }
  }
  for (const rollup of input.rollups) {
    if (ids.includes(rollup.journeyId)) {
      capabilities.push(rollup.capability);
    }
  }
  return { ids: uniqueSorted(ids), capabilities: uniqueSorted(capabilities) };
}

function inferMissingControls(attachment: WorkspaceFindingAttachment): FindingControlSummary[] {
  if (!attachment.isSecurityRisk) return [];
  const rule = `${attachment.ruleId} ${attachment.title}`.toLowerCase();
  const controls: FindingControlSummary[] = [];
  if (rule.includes("ownership") || rule.includes("idor") || rule.includes("object")) {
    controls.push({
      kind: "ownership",
      status: "missing",
      reason: "Security finding indicates object ownership is missing or unverified on this path.",
    });
  }
  if (rule.includes("auth") && !rule.includes("authorization")) {
    controls.push({
      kind: "authentication",
      status: "missing",
      reason: "Security finding indicates authentication is missing or insufficient on this path.",
    });
  }
  if (rule.includes("authorization") || rule.includes("permission") || rule.includes("role")) {
    controls.push({
      kind: "authorization",
      status: "missing",
      reason: "Security finding indicates authorization is missing or insufficient on this path.",
    });
  }
  if (rule.includes("validat") || rule.includes("schema")) {
    controls.push({
      kind: "validation",
      status: "missing",
      reason: "Security finding indicates server-side validation is missing or insufficient on this path.",
    });
  }
  if (rule.includes("rate") || rule.includes("abuse")) {
    controls.push({
      kind: "rate-limit",
      status: "missing",
      reason: "Security finding indicates abuse or rate limiting is missing on this path.",
    });
  }
  return controls;
}

function recommendation(attachment: WorkspaceFindingAttachment): string {
  const meta = attachment.meta;
  const candidate =
    meta.recommendation ??
    meta.fix ??
    meta.remediation ??
    meta.guidance ??
    meta.suggestedFix;
  if (typeof candidate === "string" && candidate.trim()) {
    return candidate.trim();
  }
  if (attachment.isSecurityRisk) {
    return "Repair the missing or insufficient control at the earliest backend boundary before the sensitive sink, then rescan and attach a targeted integration or E2E proof.";
  }
  if (attachment.isCriticalQuality) {
    return "Reduce the critical implementation risk at the directly attached block or edge, keep the affected journey covered by tests, then rescan to confirm the finding no longer attaches.";
  }
  return "Review the attached graph object, apply the producer recommendation, then rescan to verify the finding is resolved.";
}

export function buildFindingInvestigation(input: {
  graph: AssuranceGraph;
  attachment: WorkspaceFindingAttachment;
  journeys: Journey[];
  rollups: JourneyRollup[];
}): WorkspaceFindingInvestigation {
  const affectedBlockIds = uniqueSorted([
    ...input.attachment.blockIds,
    ...input.attachment.propagatedBlockIds,
  ]);
  const directEdges = input.attachment.edgeIds
    .map((id) => input.graph.edges.find((edge) => edge.id === id))
    .filter((edge): edge is GEdge => Boolean(edge));
  const relatedEdges = new Map<string, GEdge>();
  const relatedFiles: FindingRelatedFile[] = [];
  const pathSteps: FindingPathStep[] = [];
  const controls: FindingControlSummary[] = [];
  const dataSinks: string[] = [];
  const externalProviders: string[] = [];
  const testEdges: string[] = [];
  const runtimeVerifiedEdges: string[] = [];

  for (const blockId of affectedBlockIds) {
    const node = input.graph.byId[blockId];
    if (!node) continue;
    pathSteps.push(stepFromNode(node, input.attachment.blockIds.includes(blockId) ? "source" : nodeRole(node)));
    relatedFiles.push(
      relatedFileFromNode(
        node,
        input.attachment.blockIds.includes(blockId)
          ? "Direct source-range attachment for this finding."
          : "Bounded propagated impact from the directly attached finding.",
      ),
    );
    if (node.family === "data") {
      if (node.type === "external-api") externalProviders.push(node.id);
      else dataSinks.push(node.id);
    }
    for (const edge of [...outgoingEdges(input.graph, blockId), ...incomingEdges(input.graph, blockId)]) {
      relatedEdges.set(edge.id, edge);
    }
  }

  for (const edge of directEdges) {
    relatedEdges.set(edge.id, edge);
  }

  for (const edge of [...relatedEdges.values()].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    pathSteps.push(stepFromEdge(edge));
    if (CONTROL_EDGE_TYPES.has(edge.type)) {
      controls.push({
        kind: edge.type,
        status: edge.status === "broken" ? "missing" : edge.status === "unknown" ? "unknown" : "present",
        edgeId: edge.id,
        reason: edge.reason ?? `${edge.type} control edge is present on the affected path.`,
      });
    }
    if (edge.type === "testedBy" || edge.type === "tested-by") {
      testEdges.push(edge.id);
    }
    if (edge.status === "runtime-verified" || edge.evidence === "runtime") {
      runtimeVerifiedEdges.push(edge.id);
    }
    relatedFiles.push(relatedFileFromEdge(input.graph, edge, "outgoing", 1));
    relatedFiles.push(relatedFileFromEdge(input.graph, edge, "incoming", 1));
    if (edge.to) {
      const target = input.graph.byId[edge.to];
      if (target?.family === "data") {
        if (target.type === "external-api") externalProviders.push(target.id);
        else dataSinks.push(target.id);
      }
    }
  }

  controls.push(...inferMissingControls(input.attachment));
  const journeys = affectedJourneys({
    attachment: input.attachment,
    journeys: input.journeys,
    rollups: input.rollups,
  });
  const verification: FindingVerificationSummary = {
    testEdges: uniqueSorted(testEdges),
    runtimeVerifiedEdges: uniqueSorted(runtimeVerifiedEdges),
    status:
      runtimeVerifiedEdges.length > 0
        ? "runtime-verified"
        : testEdges.length > 0
          ? "structurally-verified"
          : "not-verified",
  };

  const limitations: string[] = [];
  if (input.attachment.sourceRanges.length === 0) {
    limitations.push("No exact source range was available for this finding attachment.");
  }
  if (journeys.ids.length === 0) {
    limitations.push("No deterministic journey membership was found for this attachment.");
  }
  if (input.attachment.evidenceTier === "inferred" || input.attachment.confidence === "weak") {
    limitations.push("Evidence is weak or inferred; do not treat this as a hard blocker without review.");
  }
  if (verification.status === "not-verified") {
    limitations.push("No commit-bound test or runtime evidence is attached to this affected path.");
  }

  return {
    findingId: input.attachment.findingId,
    title: input.attachment.title,
    ruleId: input.attachment.ruleId,
    producer: input.attachment.producer,
    severity: input.attachment.severity,
    confidence: input.attachment.confidence,
    evidenceTier: input.attachment.evidenceTier,
    directBlockIds: uniqueSorted(input.attachment.blockIds),
    directEdgeIds: uniqueSorted(input.attachment.edgeIds),
    propagatedBlockIds: uniqueSorted(input.attachment.propagatedBlockIds),
    affectedJourneyIds: journeys.ids,
    affectedCapabilities: journeys.capabilities,
    sourceRanges: input.attachment.sourceRanges,
    affectedPath: pathSteps.sort((a, b) => {
      const role = `${a.role}:${a.filePath}:${a.startLine}:${a.id}`;
      const other = `${b.role}:${b.filePath}:${b.startLine}:${b.id}`;
      return role < other ? -1 : role > other ? 1 : 0;
    }),
    relatedFiles: dedupeFiles(relatedFiles),
    controls,
    dataSinks: uniqueSorted(dataSinks),
    externalProviders: uniqueSorted(externalProviders),
    verification,
    recommendation: recommendation(input.attachment),
    verificationRequirements: [
      "Rescan the same repository at the corrected commit.",
      "Confirm the finding no longer attaches to the affected block, edge, or journey.",
      verification.status === "runtime-verified"
        ? "Keep runtime evidence commit-matched after the repair."
        : "Add or ingest an integration, E2E, contract, or trace proof for the affected path.",
    ],
    limitations,
  };
}
