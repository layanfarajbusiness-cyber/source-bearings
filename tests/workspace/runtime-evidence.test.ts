import { describe, expect, it } from "vitest";
import { buildGraph, ingestRuntimeEvidence, runWorkspacePipeline } from "@procli/analysis/workspace";
import type { RuntimeReport } from "@procli/analysis/workspace";
import { edge, node, prov, scan } from "./fixtures";

function graphWithStructurallyVerifiedRequest() {
  const page = node({
    type: "page",
    label: "Checkout page",
    provenance: prov("app/checkout/page.tsx", 1, 40),
  });
  const route = node({
    type: "api-route",
    label: "POST /api/checkout",
    provenance: prov("app/api/checkout/route.ts", 1, 80),
    meta: { method: "POST", routePattern: "/api/checkout" },
  });
  const requestEdge = edge({
    from: page.id,
    to: route.id,
    type: "calls",
    status: "structurally-verified",
    provenance: prov("app/checkout/page.tsx", 22, 24),
  });

  return {
    page,
    route,
    requestEdge,
    graph: buildGraph({
      scan: scan(),
      nodes: [page, route],
      edges: [requestEdge],
    }),
  };
}

function runtimeReport(overrides: Partial<RuntimeReport> = {}): RuntimeReport {
  return {
    reportHash: "runtime-report-1",
    commit: "abc123",
    provider: "ci",
    runId: "run-1",
    status: "passed",
    trusted: true,
    regions: [],
    endpoints: [{ method: "POST", routePattern: "/api/checkout", kind: "e2e" }],
    ...overrides,
  };
}

describe("Manifest runtime evidence validity", () => {
  it("promotes structurally verified endpoint edges only for current successful evidence", () => {
    const { graph, requestEdge } = graphWithStructurallyVerifiedRequest();

    const result = ingestRuntimeEvidence(graph, runtimeReport());
    const promoted = result.graph.edges.find((edge) => edge.id === requestEdge.id);

    expect(result.validity).toBe("current");
    expect(result.stampedEdgeIds).toEqual([requestEdge.id]);
    expect(promoted?.status).toBe("runtime-verified");
    expect(promoted?.evidence).toBe("runtime");
  });

  it.each([
    ["stale", runtimeReport({ commit: "other-commit" })],
    ["failed", runtimeReport({ status: "failed" })],
    ["partial", runtimeReport({ status: "partial" })],
    ["unverifiable", runtimeReport({ trusted: false })],
    ["insufficient-scope", runtimeReport({ regions: [], endpoints: [] })],
  ] as const)("keeps %s runtime evidence from upgrading graph truth", (validity, report) => {
    const { graph, requestEdge } = graphWithStructurallyVerifiedRequest();

    const result = ingestRuntimeEvidence(graph, report);
    const edgeAfterIngest = result.graph.edges.find((edge) => edge.id === requestEdge.id);

    expect(result.validity).toBe(validity);
    expect(result.stampedEdgeIds).toEqual([]);
    expect(edgeAfterIngest?.status).toBe("structurally-verified");
    expect(edgeAfterIngest?.evidence).toBe("structural");
  });

  it("surfaces rejected runtime evidence through the full pipeline rollup", () => {
    const { page, route, requestEdge } = graphWithStructurallyVerifiedRequest();

    const result = runWorkspacePipeline({
      scan: scan(),
      nodes: [page, route],
      edges: [requestEdge],
      requirements: [
        {
          id: "req-checkout",
          capability: "Checkout",
          anchors: ["checkout"],
          expects: { tests: "e2e" },
        },
      ],
      runtimeReport: runtimeReport({ commit: "other-commit" }),
    });
    const edgeAfterIngest = result.graph.edges.find((candidate) => candidate.id === requestEdge.id);
    const checkout = result.rollup.journeys.find((journey) => journey.capability === "Checkout");

    expect(result.runtime).toMatchObject({
      supplied: true,
      validity: "stale",
      provider: "ci",
      runId: "run-1",
      commit: "other-commit",
      stampedEdgeIds: [],
    });
    expect(edgeAfterIngest?.status).toBe("structurally-verified");
    expect(checkout?.status).toBe("partial");
    expect(checkout?.reasons.some((reason) => reason.includes("runtime evidence was rejected as stale"))).toBe(true);
  });
});
