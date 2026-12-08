import { describe, expect, it } from "vitest";
import {
  runWorkspacePipeline,
  diffScans,
  serializeWorkspace,
  deserializeGraph,
} from "@procli/analysis/workspace";
import type { WorkspaceInput, RawConnection } from "@procli/analysis/workspace";
import { scan, prov, node, edge } from "./fixtures";

function slice(overrides: Partial<WorkspaceInput> = {}): WorkspaceInput {
  const page = node({ type: "page", label: "Login", provenance: prov("app/login/page.tsx", 1, 20) });
  const route = node({
    type: "api-route",
    label: "POST /api/login",
    provenance: prov("app/login/api/route.ts", 1, 30),
    meta: { method: "POST", routePattern: "/api/login" },
  });
  const connection: RawConnection = {
    edge: { from: page.id, to: route.id, type: "calls", provenance: prov("app/login/page.tsx", 8, 9) },
    candidate: { callerExists: true, routeExists: true, callerMethod: "POST", routeMethods: ["POST"] },
  };
  return {
    scan: scan(),
    nodes: [page, route],
    edges: [],
    connections: [connection],
    findings: [
      {
        producer: "audit",
        ruleId: "idor",
        severity: "high",
        title: "ownership missing",
        location: { file: "app/login/api/route.ts", startLine: 10, endLine: 12 },
      },
    ],
    ...overrides,
  };
}

describe("diff engine (§16)", () => {
  it("reports a connection that newly broke between scans", () => {
    const before = runWorkspacePipeline(slice());

    // Second scan: same route now missing => the call breaks.
    const brokenSlice = slice();
    brokenSlice.scan = scan({ id: "scan-2", repoHash: "hash-2" });
    brokenSlice.connections = [
      {
        edge: brokenSlice.connections![0].edge,
        candidate: { callerExists: true, routeExists: false, callerMethod: "POST" },
      },
    ];
    // Drop the now-missing route node so the graph reflects reality.
    brokenSlice.nodes = brokenSlice.nodes.filter((n) => n.type !== "api-route");
    const after = runWorkspacePipeline(brokenSlice);

    const diff = diffScans({
      since: { graph: before.graph, journeys: before.rollup.journeys },
      current: { graph: after.graph, journeys: after.rollup.journeys },
    });

    expect(diff.newlyBroken.length).toBe(1);
    expect(diff.newlyBroken[0].currentStatus).toBe("broken");
    expect(diff.removedNodeIds.length).toBeGreaterThan(0);
  });

  it("counts a broken->external transition as newly fixed (reverse of newly broken)", () => {
    const page = node({ type: "page", label: "Login", provenance: prov("app/login/page.tsx", 1, 20) });
    const connEdge = {
      from: page.id,
      to: null,
      type: "calls" as const,
      provenance: prov("app/login/page.tsx", 8, 9),
    };
    const before = runWorkspacePipeline({
      scan: scan({ id: "s1", repoHash: "h1" }),
      nodes: [page],
      edges: [],
      connections: [
        { edge: connEdge, candidate: { callerExists: true, routeExists: false, callerMethod: "POST" } },
      ],
    });
    const after = runWorkspacePipeline({
      scan: scan({ id: "s2", repoHash: "h2" }),
      nodes: [page],
      edges: [],
      connections: [
        {
          edge: connEdge,
          candidate: { callerExists: true, routeExists: false, routeExternal: true, callerMethod: "POST" },
        },
      ],
    });
    const diff = diffScans({
      since: { graph: before.graph, journeys: before.rollup.journeys },
      current: { graph: after.graph, journeys: after.rollup.journeys },
    });
    expect(diff.newlyFixed.length).toBe(1);
    expect(diff.newlyFixed[0].previousStatus).toBe("broken");
    expect(diff.newlyFixed[0].currentStatus).toBe("external");
  });

  it("is symmetric-free and deterministic", () => {
    const a = runWorkspacePipeline(slice());
    const b = runWorkspacePipeline(slice());
    const diff = diffScans({
      since: { graph: a.graph, journeys: a.rollup.journeys },
      current: { graph: b.graph, journeys: b.rollup.journeys },
    });
    expect(diff.newlyBroken).toEqual([]);
    expect(diff.statusChanges).toEqual([]);
  });
});

describe("persistence serialization (§15)", () => {
  it("round-trips the graph (nodes, edges, findings) through row shapes", () => {
    const result = runWorkspacePipeline(slice());
    const persisted = serializeWorkspace(result);
    const restored = deserializeGraph(persisted);

    expect(restored.nodes.length).toBe(result.graph.nodes.length);
    expect(restored.edges.length).toBe(result.graph.edges.length);

    // The high finding on the route survives the round-trip attached to a node.
    const restoredRoute = restored.nodes.find((n) => n.type === "api-route");
    expect(restoredRoute?.findings.some((f) => f.ruleId === "idor")).toBe(true);

    // Findings table has one row for the single finding.
    expect(persisted.findings.length).toBe(1);
    expect(persisted.findings[0].severity).toBe("high");
    expect(persisted.findings[0].title).toBe("ownership missing");
  });

  it("serializes reconciliation, claims, and journeys as rows", () => {
    const input = slice();
    input.requirements = [{ id: "r1", capability: "Login", anchors: ["login"] }];
    input.claims = [{ id: "c1", text: "login works", templateId: "authentication-implemented" }];
    const persisted = serializeWorkspace(runWorkspacePipeline(input));
    expect(persisted.reconciliation.some((r) => r.requirementId === "r1")).toBe(true);
    expect(persisted.claims.some((c) => c.id === "c1")).toBe(true);
    expect(persisted.journeys.length).toBeGreaterThan(0);
  });

  it("serializes scope-drift reconciliation rows with a nullable requirement id", () => {
    const persisted = serializeWorkspace(runWorkspacePipeline(slice({ requirements: [] })));
    const drift = persisted.reconciliation.find((r) => r.requirementId === null);

    expect(drift?.rowId).toMatch(/^scope-drift:/);
    expect(drift?.state).toBe("present-but-not-intended");
  });

  it("serializes runtime-backed graph elements as runtime evidence rows", () => {
    const input = slice({
      runtimeReport: {
        reportHash: "ci-1",
        regions: [],
        endpoints: [{ method: "POST", routePattern: "/api/login", kind: "e2e" }],
      },
    });
    const persisted = serializeWorkspace(runWorkspacePipeline(input));

    expect(persisted.runtimeEvidence.some((row) => row.kind === "edge" && row.covered)).toBe(true);
    expect(persisted.runtimeAssessment).toMatchObject({
      supplied: true,
      validity: "current",
    });
  });

  it("serializes rejected runtime evidence even when nothing is promoted", () => {
    const input = slice({
      runtimeReport: {
        reportHash: "ci-stale",
        commit: "old-commit",
        provider: "ci",
        runId: "run-stale",
        status: "passed",
        trusted: true,
        regions: [],
        endpoints: [{ method: "POST", routePattern: "/api/login", kind: "e2e" }],
      },
    });
    const persisted = serializeWorkspace(runWorkspacePipeline(input));

    expect(persisted.runtimeEvidence).toEqual([]);
    expect(persisted.runtimeAssessment).toMatchObject({
      supplied: true,
      validity: "stale",
      provider: "ci",
      runId: "run-stale",
      commit: "old-commit",
    });
  });
});
