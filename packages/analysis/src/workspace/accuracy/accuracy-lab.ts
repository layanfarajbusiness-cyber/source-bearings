import type { WorkspaceInput, WorkspaceResult } from "../pipeline.types";
import { runWorkspacePipeline } from "../pipeline";
import type { GNode, NodeType } from "../substrate/node.types";
import type { GEdge, ConnStatus, EdgeType } from "../substrate/edge.types";
import type { Provenance } from "../substrate/provenance.types";
import { normalizePath } from "../substrate/ids";

export interface SourceRangeExpectation {
  file: string;
  startLine: number;
  endLine: number;
  startColumn?: number;
  endColumn?: number;
}

export interface BlockExpectation {
  id?: string;
  type?: NodeType;
  label?: string;
  file?: string;
  symbol?: string;
  sourceRange?: SourceRangeExpectation;
}

export type NodeRef = string | BlockExpectation;

export interface EdgeExpectation {
  id?: string;
  type?: EdgeType;
  status?: ConnStatus;
  from?: NodeRef;
  to?: NodeRef | null;
  sourceRange?: SourceRangeExpectation;
  targetRange?: SourceRangeExpectation;
  reasonIncludes?: string;
}

export interface WorkspaceTruthFixture {
  id: string;
  description: string;
  input: WorkspaceInput;
  incrementalInput?: WorkspaceInput;
  supportedCapabilities: string[];
  expectedBlockDefinitions?: BlockExpectation[];
  expectedComponentInstances?: BlockExpectation[];
  expectedBlocks?: BlockExpectation[];
  forbiddenBlocks?: BlockExpectation[];
  expectedContainmentEdges?: EdgeExpectation[];
  expectedRenderEdges?: EdgeExpectation[];
  expectedHandlerEdges?: EdgeExpectation[];
  expectedNavigationEdges?: EdgeExpectation[];
  expectedFormSubmissionEdges?: EdgeExpectation[];
  expectedRequestToEndpointEdges?: EdgeExpectation[];
  expectedEndpointToServiceEdges?: EdgeExpectation[];
  expectedServiceToDataEdges?: EdgeExpectation[];
  expectedSecurityControlEdges?: EdgeExpectation[];
  expectedTestRuntimeEdges?: EdgeExpectation[];
  expectedEdges?: EdgeExpectation[];
  forbiddenEdges?: EdgeExpectation[];
  expectedBrokenEdges?: EdgeExpectation[];
  expectedAmbiguousEdges?: EdgeExpectation[];
  expectedExternalEdges?: EdgeExpectation[];
  expectedUnknownEdges?: EdgeExpectation[];
  allowAdditionalBlocks?: boolean;
  allowAdditionalEdges?: boolean;
}

export interface AccuracyBucket {
  expected: number;
  actual: number;
  truePositive: number;
  falsePositive: number;
  falseNegative: number;
  precision: number;
  recall: number;
}

export interface SourceRangeAccuracy {
  expected: number;
  matched: number;
  accuracy: number;
}

export interface ConfidenceCalibrationBucket {
  confidence: string;
  total: number;
  correct: number;
  accuracy: number;
}

export interface ManifestAccuracyReport {
  fixtureId: string;
  description: string;
  supportedCapabilities: string[];
  block: AccuracyBucket;
  edge: AccuracyBucket;
  edgeByType: Record<string, AccuracyBucket>;
  targetResolutionAccuracy: SourceRangeAccuracy;
  falseBrokenRate: number;
  falseRedRate: number;
  sourceRangeAccuracy: SourceRangeAccuracy;
  confidenceCalibration: ConfidenceCalibrationBucket[];
  deterministicReplayEqual: boolean;
  fullVsIncrementalEqual: boolean | null;
  missingBlocks: BlockExpectation[];
  unexpectedBlocks: string[];
  missingEdges: EdgeExpectation[];
  unexpectedEdges: string[];
  notes: string[];
}

type PipelineRunner = (input: WorkspaceInput) => WorkspaceResult;

function ratio(numerator: number, denominator: number): number {
  if (denominator === 0) {
    return 1;
  }
  return numerator / denominator;
}

function rangesEqual(actual: Provenance | null | undefined, expected: SourceRangeExpectation): boolean {
  if (!actual) {
    return false;
  }
  return (
    normalizePath(actual.file) === normalizePath(expected.file) &&
    actual.startLine === expected.startLine &&
    actual.endLine === expected.endLine &&
    (expected.startColumn === undefined || actual.startColumn === expected.startColumn) &&
    (expected.endColumn === undefined || actual.endColumn === expected.endColumn)
  );
}

function nodeMatches(node: GNode, expected: BlockExpectation): boolean {
  if (expected.id && node.id !== expected.id) {
    return false;
  }
  if (expected.type && node.type !== expected.type) {
    return false;
  }
  if (expected.label && node.label !== expected.label) {
    return false;
  }
  if (expected.file && normalizePath(node.provenance.file) !== normalizePath(expected.file)) {
    return false;
  }
  if (expected.symbol && node.provenance.symbol !== expected.symbol) {
    return false;
  }
  if (expected.sourceRange && !rangesEqual(node.provenance, expected.sourceRange)) {
    return false;
  }
  return true;
}

function nodeRefMatches(nodeId: string, ref: NodeRef, nodesById: Map<string, GNode>): boolean {
  const node = nodesById.get(nodeId);
  if (!node) {
    return false;
  }
  if (typeof ref === "string") {
    return nodeId === ref || node.label === ref;
  }
  return nodeMatches(node, ref);
}

function edgeMatches(edge: GEdge, expected: EdgeExpectation, nodesById: Map<string, GNode>): boolean {
  if (expected.id && edge.id !== expected.id) {
    return false;
  }
  if (expected.type && edge.type !== expected.type) {
    return false;
  }
  if (expected.status && edge.status !== expected.status) {
    return false;
  }
  if (expected.from && !nodeRefMatches(edge.from, expected.from, nodesById)) {
    return false;
  }
  if (expected.to === null && edge.to !== null) {
    return false;
  }
  if (expected.to !== undefined && expected.to !== null) {
    if (!edge.to || !nodeRefMatches(edge.to, expected.to, nodesById)) {
      return false;
    }
  }
  if (expected.sourceRange && !rangesEqual(edge.sourceRange ?? edge.provenance, expected.sourceRange)) {
    return false;
  }
  if (expected.targetRange && !rangesEqual(edge.targetRange, expected.targetRange)) {
    return false;
  }
  if (expected.reasonIncludes && !(edge.reason ?? "").includes(expected.reasonIncludes)) {
    return false;
  }
  return true;
}

function withoutBlockRange(expected: BlockExpectation): BlockExpectation {
  const { sourceRange, ...rest } = expected;
  return rest;
}

function withoutEdgeRanges(expected: EdgeExpectation): EdgeExpectation {
  const { sourceRange, targetRange, ...rest } = expected;
  return rest;
}

function expectedBlocks(fixture: WorkspaceTruthFixture): BlockExpectation[] {
  return [
    ...(fixture.expectedBlocks ?? []),
    ...(fixture.expectedBlockDefinitions ?? []),
    ...(fixture.expectedComponentInstances ?? []),
  ];
}

function statusEdges(
  edges: EdgeExpectation[] | undefined,
  status: ConnStatus,
): EdgeExpectation[] {
  return (edges ?? []).map((edge) => ({ ...edge, status: edge.status ?? status }));
}

function expectedEdges(fixture: WorkspaceTruthFixture): EdgeExpectation[] {
  return [
    ...(fixture.expectedEdges ?? []),
    ...(fixture.expectedContainmentEdges ?? []),
    ...(fixture.expectedRenderEdges ?? []),
    ...(fixture.expectedHandlerEdges ?? []),
    ...(fixture.expectedNavigationEdges ?? []),
    ...(fixture.expectedFormSubmissionEdges ?? []),
    ...(fixture.expectedRequestToEndpointEdges ?? []),
    ...(fixture.expectedEndpointToServiceEdges ?? []),
    ...(fixture.expectedServiceToDataEdges ?? []),
    ...(fixture.expectedSecurityControlEdges ?? []),
    ...(fixture.expectedTestRuntimeEdges ?? []),
    ...statusEdges(fixture.expectedBrokenEdges, "broken"),
    ...statusEdges(fixture.expectedAmbiguousEdges, "ambiguous"),
    ...statusEdges(fixture.expectedExternalEdges, "external"),
    ...statusEdges(fixture.expectedUnknownEdges, "unknown"),
  ];
}

function scoreBlocks(
  actual: GNode[],
  expected: BlockExpectation[],
  forbidden: BlockExpectation[],
  allowAdditional: boolean,
): { bucket: AccuracyBucket; missing: BlockExpectation[]; unexpected: string[] } {
  const used = new Set<number>();
  const missing: BlockExpectation[] = [];

  for (const item of expected) {
    const index = actual.findIndex((node, i) => !used.has(i) && nodeMatches(node, item));
    if (index === -1) {
      missing.push(item);
    } else {
      used.add(index);
    }
  }

  const forbiddenIndexes = new Set<number>();
  for (const item of forbidden) {
    actual.forEach((node, index) => {
      if (nodeMatches(node, item)) {
        forbiddenIndexes.add(index);
      }
    });
  }

  const unexpected = actual
    .filter((node, index) => (!allowAdditional && !used.has(index)) || forbiddenIndexes.has(index))
    .map((node) => node.id);
  const falsePositive = unexpected.length;
  const truePositive = used.size;

  return {
    bucket: {
      expected: expected.length,
      actual: allowAdditional ? truePositive + falsePositive : actual.length,
      truePositive,
      falsePositive,
      falseNegative: missing.length,
      precision: ratio(truePositive, truePositive + falsePositive),
      recall: ratio(truePositive, expected.length),
    },
    missing,
    unexpected,
  };
}

function scoreEdges(
  actual: GEdge[],
  expected: EdgeExpectation[],
  forbidden: EdgeExpectation[],
  allowAdditional: boolean,
  nodesById: Map<string, GNode>,
): { bucket: AccuracyBucket; missing: EdgeExpectation[]; unexpected: string[] } {
  const used = new Set<number>();
  const missing: EdgeExpectation[] = [];

  for (const item of expected) {
    const index = actual.findIndex((edge, i) => !used.has(i) && edgeMatches(edge, item, nodesById));
    if (index === -1) {
      missing.push(item);
    } else {
      used.add(index);
    }
  }

  const forbiddenIndexes = new Set<number>();
  for (const item of forbidden) {
    actual.forEach((edge, index) => {
      if (edgeMatches(edge, item, nodesById)) {
        forbiddenIndexes.add(index);
      }
    });
  }

  const unexpected = actual
    .filter((edge, index) => (!allowAdditional && !used.has(index)) || forbiddenIndexes.has(index))
    .map((edge) => edge.id);
  const falsePositive = unexpected.length;
  const truePositive = used.size;

  return {
    bucket: {
      expected: expected.length,
      actual: allowAdditional ? truePositive + falsePositive : actual.length,
      truePositive,
      falsePositive,
      falseNegative: missing.length,
      precision: ratio(truePositive, truePositive + falsePositive),
      recall: ratio(truePositive, expected.length),
    },
    missing,
    unexpected,
  };
}

function scoreEdgesByType(input: {
  actual: GEdge[];
  expected: EdgeExpectation[];
  forbidden: EdgeExpectation[];
  allowAdditional: boolean;
  nodesById: Map<string, GNode>;
}): Record<string, AccuracyBucket> {
  const types = new Set<string>();
  for (const expected of input.expected) {
    if (expected.type) {
      types.add(expected.type);
    }
  }
  for (const actual of input.actual) {
    types.add(actual.type);
  }

  const buckets: Record<string, AccuracyBucket> = {};
  for (const type of [...types].sort()) {
    const expected = input.expected.filter((edge) => edge.type === type);
    const actual = input.actual.filter((edge) => edge.type === type);
    const forbidden = input.forbidden.filter((edge) => edge.type === type);
    buckets[type] = scoreEdges(
      actual,
      expected,
      forbidden,
      input.allowAdditional,
      input.nodesById,
    ).bucket;
  }
  return buckets;
}

function sourceRangeAccuracy(input: {
  expectedBlocks: BlockExpectation[];
  expectedEdges: EdgeExpectation[];
  nodes: GNode[];
  edges: GEdge[];
  nodesById: Map<string, GNode>;
}): SourceRangeAccuracy {
  let expected = 0;
  let matched = 0;

  for (const block of input.expectedBlocks) {
    if (!block.sourceRange) {
      continue;
    }
    expected += 1;
    const withoutRange = withoutBlockRange(block);
    const actual = input.nodes.find((node) => nodeMatches(node, withoutRange));
    if (actual && rangesEqual(actual.provenance, block.sourceRange)) {
      matched += 1;
    }
  }

  for (const edge of input.expectedEdges) {
    if (!edge.sourceRange) {
      continue;
    }
    expected += 1;
    const withoutRanges = withoutEdgeRanges(edge);
    const actual = input.edges.find((candidate) =>
      edgeMatches(candidate, withoutRanges, input.nodesById),
    );
    if (actual && rangesEqual(actual.sourceRange ?? actual.provenance, edge.sourceRange)) {
      matched += 1;
    }
  }

  return {
    expected,
    matched,
    accuracy: ratio(matched, expected),
  };
}

function targetResolutionAccuracy(input: {
  expectedEdges: EdgeExpectation[];
  edges: GEdge[];
  nodesById: Map<string, GNode>;
}): SourceRangeAccuracy {
  const withTargets = input.expectedEdges.filter((edge) => edge.to !== undefined && edge.to !== null);
  const matched = withTargets.filter((edge) =>
    input.edges.some((candidate) => edgeMatches(candidate, edge, input.nodesById)),
  ).length;

  return {
    expected: withTargets.length,
    matched,
    accuracy: ratio(matched, withTargets.length),
  };
}

function confidenceCalibration(input: {
  nodes: GNode[];
  edges: GEdge[];
  expectedBlocks: BlockExpectation[];
  expectedEdges: EdgeExpectation[];
  nodesById: Map<string, GNode>;
}): ConfidenceCalibrationBucket[] {
  const buckets = new Map<string, { total: number; correct: number }>();
  const add = (confidence: string, correct: boolean): void => {
    const existing = buckets.get(confidence) ?? { total: 0, correct: 0 };
    existing.total += 1;
    if (correct) {
      existing.correct += 1;
    }
    buckets.set(confidence, existing);
  };

  for (const node of input.nodes) {
    const correct = input.expectedBlocks.some((expected) => nodeMatches(node, expected));
    add(node.confidence, correct);
  }
  for (const edge of input.edges) {
    const confidence = String(edge.attributes?.confidence ?? edge.evidence);
    const correct = input.expectedEdges.some((expected) =>
      edgeMatches(edge, expected, input.nodesById),
    );
    add(confidence, correct);
  }

  return [...buckets.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([confidence, bucket]) => ({
      confidence,
      total: bucket.total,
      correct: bucket.correct,
      accuracy: ratio(bucket.correct, bucket.total),
    }));
}

function falseBrokenRate(input: {
  edges: GEdge[];
  expectedBroken: EdgeExpectation[];
  nodesById: Map<string, GNode>;
}): number {
  const actualBroken = input.edges.filter((edge) => edge.status === "broken");
  if (actualBroken.length === 0) {
    return 0;
  }
  const unexpectedBroken = actualBroken.filter(
    (edge) =>
      !input.expectedBroken.some((expected) =>
        edgeMatches(edge, { ...expected, status: expected.status ?? "broken" }, input.nodesById),
      ),
  );
  return ratio(unexpectedBroken.length, actualBroken.length);
}

function falseRedRate(input: {
  result: WorkspaceResult;
  expectedBroken: EdgeExpectation[];
  nodesById: Map<string, GNode>;
}): number {
  const unexpectedBroken = falseBrokenRate({
    edges: input.result.graph.edges,
    expectedBroken: input.expectedBroken,
    nodesById: input.nodesById,
  });
  const hardFlags = input.result.flags.filter(
    (flag) => flag.severity === "critical" || flag.severity === "high",
  );
  if (hardFlags.length === 0) {
    return unexpectedBroken;
  }
  const expectedEvidence = new Set(
    input.expectedBroken.flatMap((edge) =>
      input.result.graph.edges
        .filter((candidate) =>
          edgeMatches(candidate, { ...edge, status: edge.status ?? "broken" }, input.nodesById),
        )
        .map((candidate) => candidate.id),
    ),
  );
  const unexpectedFlags = hardFlags.filter((flag) =>
    flag.evidence.every((evidenceId) => !expectedEvidence.has(evidenceId)),
  );
  return ratio(unexpectedFlags.length, hardFlags.length);
}

export function evaluateWorkspaceAccuracy(
  fixture: WorkspaceTruthFixture,
  runPipeline: PipelineRunner = runWorkspacePipeline,
): ManifestAccuracyReport {
  const first = runPipeline(fixture.input);
  const second = runPipeline(fixture.input);
  const deterministicReplayEqual = JSON.stringify(first.graph) === JSON.stringify(second.graph);
  const incremental = fixture.incrementalInput ? runPipeline(fixture.incrementalInput) : null;
  const fullVsIncrementalEqual = incremental
    ? JSON.stringify(first.graph) === JSON.stringify(incremental.graph)
    : null;

  const nodesById = new Map(first.graph.nodes.map((node) => [node.id, node]));
  const expectedBlockList = expectedBlocks(fixture);
  const expectedEdgeList = expectedEdges(fixture);
  const blockScore = scoreBlocks(
    first.graph.nodes,
    expectedBlockList,
    fixture.forbiddenBlocks ?? [],
    fixture.allowAdditionalBlocks ?? false,
  );
  const edgeScore = scoreEdges(
    first.graph.edges,
    expectedEdgeList,
    fixture.forbiddenEdges ?? [],
    fixture.allowAdditionalEdges ?? false,
    nodesById,
  );
  const expectedBroken = statusEdges(fixture.expectedBrokenEdges, "broken");

  return {
    fixtureId: fixture.id,
    description: fixture.description,
    supportedCapabilities: fixture.supportedCapabilities,
    block: blockScore.bucket,
    edge: edgeScore.bucket,
    edgeByType: scoreEdgesByType({
      actual: first.graph.edges,
      expected: expectedEdgeList,
      forbidden: fixture.forbiddenEdges ?? [],
      allowAdditional: fixture.allowAdditionalEdges ?? false,
      nodesById,
    }),
    targetResolutionAccuracy: targetResolutionAccuracy({
      expectedEdges: expectedEdgeList,
      edges: first.graph.edges,
      nodesById,
    }),
    falseBrokenRate: falseBrokenRate({
      edges: first.graph.edges,
      expectedBroken,
      nodesById,
    }),
    falseRedRate: falseRedRate({
      result: first,
      expectedBroken,
      nodesById,
    }),
    sourceRangeAccuracy: sourceRangeAccuracy({
      expectedBlocks: expectedBlockList,
      expectedEdges: expectedEdgeList,
      nodes: first.graph.nodes,
      edges: first.graph.edges,
      nodesById,
    }),
    confidenceCalibration: confidenceCalibration({
      nodes: first.graph.nodes,
      edges: first.graph.edges,
      expectedBlocks: expectedBlockList,
      expectedEdges: expectedEdgeList,
      nodesById,
    }),
    deterministicReplayEqual,
    fullVsIncrementalEqual,
    missingBlocks: blockScore.missing,
    unexpectedBlocks: blockScore.unexpected,
    missingEdges: edgeScore.missing,
    unexpectedEdges: edgeScore.unexpected,
    notes: [
      ...(fullVsIncrementalEqual === null
        ? ["Full-vs-incremental equality was not measured because no incremental input was supplied."]
        : []),
    ],
  };
}

export const runManifestAccuracyFixture = evaluateWorkspaceAccuracy;
