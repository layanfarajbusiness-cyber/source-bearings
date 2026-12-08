import type {
  GNode,
  GEdge,
  ScanMeta,
  Provenance,
  NodeType,
  EdgeType,
  ConnStatus,
  EvidenceLevel,
} from "@procli/analysis/workspace";
import { buildNodeId, buildEdgeId, nodeFamilyForType } from "@procli/analysis/workspace";

export function scan(overrides: Partial<ScanMeta> = {}): ScanMeta {
  return {
    id: "scan-1",
    repo: "acme/app",
    branch: "main",
    commit: "abc123",
    repoHash: "hash-1",
    stack: "next-app-router",
    coverage: 0.9,
    ...overrides,
  };
}

export function prov(
  file: string,
  startLine = 1,
  endLine = 10,
  extra: Partial<Provenance> = {},
): Provenance {
  const { symbol, ...rest } = extra;
  return {
    repo: "acme/app",
    branch: "main",
    commit: "abc123",
    file,
    symbol: symbol ?? file,
    startLine,
    endLine,
    startColumn: 1,
    endColumn: 1,
    fileContentHash: `hash:${file}`,
    producer: "manifest-test-fixture",
    producerVersion: "test-v1",
    reason: "Test fixture provenance.",
    ...rest,
  };
}

export function node(input: {
  type: NodeType;
  label: string;
  provenance: Provenance;
  evidence?: EvidenceLevel;
  meta?: Record<string, string | number | boolean>;
}): GNode {
  return {
    id: buildNodeId({ type: input.type, provenance: input.provenance }),
    family: nodeFamilyForType(input.type),
    type: input.type,
    label: input.label,
    provenance: input.provenance,
    evidence: input.evidence ?? "observed",
    confidence: "certain",
    findings: [],
    meta: input.meta ?? {},
  };
}

export function edge(input: {
  from: string;
  to: string | null;
  type: EdgeType;
  status: ConnStatus;
  provenance: Provenance;
  evidence?: EvidenceLevel;
  reason?: string | null;
  meta?: Record<string, string | number | boolean>;
}): GEdge {
  return {
    id: buildEdgeId({
      from: input.from,
      to: input.to,
      type: input.type,
      provenance: input.provenance,
    }),
    from: input.from,
    to: input.to,
    type: input.type,
    status: input.status,
    evidence: input.evidence ?? "structural",
    provenance: input.provenance,
    reason: input.reason ?? null,
    findings: [],
    meta: input.meta ?? {},
  };
}
