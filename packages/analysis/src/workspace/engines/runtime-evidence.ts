/**
 * Runtime evidence ingestion (§8) — earning the `runtime` evidence level
 * WITHOUT executing anything.
 *
 * Procli ingests existing outputs (test results, coverage, CI logs, optional
 * traces), parses them deterministically, and maps covered files/lines/endpoints
 * back onto graph edges. A path with an integration/E2E test that executed
 * becomes `runtime-verified`; one with only unit coverage stays structural.
 *
 * We accept a *normalized* report so the same mapping logic serves JUnit/JSON,
 * lcov, and trace inputs — the format-specific normalizers live at the ingest
 * boundary and are trivial to add.
 */
import type { AssuranceGraph } from "../substrate/graph.types";
import type { GEdge, ConnStatus } from "../substrate/edge.types";
import type { GNode } from "../substrate/node.types";
import { normalizePath } from "../substrate/ids";
import { strongerEvidence } from "../substrate/provenance.types";

export type CoverageKind = "unit" | "integration" | "e2e";

/** A file+line region proven to have executed under some test kind. */
export interface CoveredRegion {
  file: string;
  startLine: number;
  endLine: number;
  kind: CoverageKind;
}

/** An endpoint (method + route pattern) exercised by an executing test. */
export interface CoveredEndpoint {
  method: string;
  routePattern: string;
  kind: CoverageKind;
}

export interface RuntimeReport {
  /** Content hash of the source report, part of the scan cache key (§15). */
  reportHash: string;
  /** Commit the evidence was produced against. When supplied it must match the scan commit. */
  commit?: string;
  branch?: string;
  provider?: string;
  runId?: string;
  status?: "passed" | "failed" | "partial" | "cancelled";
  trusted?: boolean;
  regions: CoveredRegion[];
  endpoints: CoveredEndpoint[];
}

export type RuntimeEvidenceValidity =
  | "current"
  | "stale"
  | "insufficient-scope"
  | "failed"
  | "partial"
  | "unverifiable";

/**
 * What a pipeline run concluded about the runtime evidence it was given.
 *
 * This lives with the runtime engine rather than in `pipeline.types.ts`
 * because the rollup engine needs it, and the pipeline contract already
 * depends on the rollup. Declaring it here keeps that edge one-way.
 */
export interface WorkspaceRuntimeAssessment {
  supplied: boolean;
  validity: RuntimeEvidenceValidity | null;
  reason: string | null;
  provider: string | null;
  runId: string | null;
  commit: string | null;
  stampedNodeIds: string[];
  stampedEdgeIds: string[];
}

export interface RuntimeIngestResult {
  graph: AssuranceGraph;
  /** Edge ids that were stamped runtime. */
  stampedEdgeIds: string[];
  /** Node ids that were stamped runtime. */
  stampedNodeIds: string[];
  validity: RuntimeEvidenceValidity;
  reason: string;
}

function validateRuntimeReport(graph: AssuranceGraph, report: RuntimeReport): {
  validity: RuntimeEvidenceValidity;
  reason: string;
} {
  if (report.trusted === false || !report.reportHash) {
    return {
      validity: "unverifiable",
      reason: "Runtime evidence is missing a trusted provider or artifact identity.",
    };
  }
  if (report.commit && report.commit !== graph.scan.commit) {
    return {
      validity: "stale",
      reason: `Runtime evidence commit ${report.commit} does not match scan commit ${graph.scan.commit}.`,
    };
  }
  if (report.status === "failed" || report.status === "cancelled") {
    return {
      validity: "failed",
      reason: `Runtime evidence run status is ${report.status}.`,
    };
  }
  if (report.status === "partial") {
    return {
      validity: "partial",
      reason: "Runtime evidence run completed only partially.",
    };
  }
  if (report.regions.length === 0 && report.endpoints.length === 0) {
    return {
      validity: "insufficient-scope",
      reason: "Runtime evidence does not cover any source regions or endpoints.",
    };
  }
  return {
    validity: "current",
    reason: "Runtime evidence is current for this scan commit and has executable scope.",
  };
}

function coversRegion(
  region: CoveredRegion,
  file: string,
  startLine: number,
  endLine: number,
): boolean {
  return (
    normalizePath(region.file) === normalizePath(file) &&
    startLine >= region.startLine &&
    endLine <= region.endLine
  );
}

function bestCoverageKind(
  file: string,
  startLine: number,
  endLine: number,
  regions: CoveredRegion[],
): CoverageKind | undefined {
  let best: CoverageKind | undefined;
  const rank: Record<CoverageKind, number> = { unit: 1, integration: 2, e2e: 3 };
  for (const region of regions) {
    if (coversRegion(region, file, startLine, endLine)) {
      if (!best || rank[region.kind] > rank[best]) {
        best = region.kind;
      }
    }
  }
  return best;
}

/** A structurally verified edge covered by integration/e2e is promoted to runtime-verified. */
function promoteStatus(status: ConnStatus, kind: CoverageKind): ConnStatus {
  if (status === "structurally-verified" && (kind === "integration" || kind === "e2e")) {
    return "runtime-verified";
  }
  return status;
}

/**
 * Stamps runtime evidence onto the graph. An edge/node whose range is covered by
 * an executing test gains `runtime` evidence; a structurally verified edge
 * covered by an integration/e2e test is promoted to `runtime-verified`. Pure —
 * returns a new graph.
 */
export function ingestRuntimeEvidence(
  graph: AssuranceGraph,
  report: RuntimeReport,
): RuntimeIngestResult {
  const stampedEdgeIds: string[] = [];
  const stampedNodeIds: string[] = [];
  const validity = validateRuntimeReport(graph, report);

  if (validity.validity !== "current") {
    return {
      graph,
      stampedEdgeIds,
      stampedNodeIds,
      validity: validity.validity,
      reason: validity.reason,
    };
  }

  const nodes: GNode[] = graph.nodes.map((node) => {
    const kind = bestCoverageKind(
      node.provenance.file,
      node.provenance.startLine,
      node.provenance.endLine,
      report.regions,
    );
    if (!kind) {
      return node;
    }
    stampedNodeIds.push(node.id);
    return { ...node, evidence: strongerEvidence(node.evidence, "runtime") };
  });

  const nodeByType = new Map(nodes.map((n) => [n.id, n]));

  const edges: GEdge[] = graph.edges.map((edge) => {
    // Region coverage.
    let kind = bestCoverageKind(
      edge.provenance.file,
      edge.provenance.startLine,
      edge.provenance.endLine,
      report.regions,
    );

    // Endpoint coverage: an edge into an api-route node whose method+pattern
    // matches a covered endpoint.
    if (!kind && edge.to) {
      const target = nodeByType.get(edge.to);
      if (target && (target.type === "api-route" || target.type === "server-action")) {
        const method = String(target.meta.method ?? "").toUpperCase();
        const pattern = String(target.meta.routePattern ?? target.meta.route ?? "");
        for (const endpoint of report.endpoints) {
          if (
            endpoint.method.toUpperCase() === method &&
            normalizePath(endpoint.routePattern) === normalizePath(pattern)
          ) {
            kind = endpoint.kind;
            break;
          }
        }
      }
    }

    if (!kind) {
      return edge;
    }
    stampedEdgeIds.push(edge.id);
    return {
      ...edge,
      evidence: strongerEvidence(edge.evidence, "runtime"),
      status: promoteStatus(edge.status, kind),
    };
  });

  const next: AssuranceGraph = {
    ...graph,
    nodes,
    edges,
    byId: Object.fromEntries(nodes.map((n) => [n.id, n])),
    outgoing: {},
    incoming: {},
  };
  for (const node of nodes) {
    next.outgoing[node.id] = [];
    next.incoming[node.id] = [];
  }
  for (const edge of edges) {
    (next.outgoing[edge.from] ??= []).push(edge);
    if (edge.to !== null) {
      (next.incoming[edge.to] ??= []).push(edge);
    }
  }

  return {
    graph: next,
    stampedEdgeIds,
    stampedNodeIds,
    validity: validity.validity,
    reason: validity.reason,
  };
}
