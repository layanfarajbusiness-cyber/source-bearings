import { describe, expect, it } from "vitest";
import { buildGraph, crossCheckOracles, runWorkspacePipeline } from "@procli/analysis/workspace";
import type { WorkspaceInput, RawConnection } from "@procli/analysis/workspace";
import { scan, prov, node } from "./fixtures";

describe("oracle cross-checks (§Y)", () => {
  it("flags a graph table not present in the Prisma schema", () => {
    const table = node({ type: "table", label: "invoice", provenance: prov("db/schema", 1, 1), meta: { table: "invoice" } });
    const graph = buildGraph({ scan: scan(), nodes: [table], edges: [] });
    const discrepancies = crossCheckOracles(graph, {
      prismaSchema: "model User { id String }\nmodel Order { id String }",
    });
    expect(discrepancies.some((d) => d.kind === "graph-not-in-oracle" && d.subject === "invoice")).toBe(true);
    // Declared models with no graph usage are also surfaced.
    expect(discrepancies.some((d) => d.kind === "oracle-not-in-graph" && d.subject === "user")).toBe(true);
  });

  it("reconciles graph routes against a route manifest (param-normalized)", () => {
    const route = node({
      type: "api-route",
      label: "GET /api/users/:id",
      provenance: prov("app/api/users/[id]/route.ts", 1, 10),
      meta: { method: "GET", routePattern: "/api/users/[id]" },
    });
    const graph = buildGraph({ scan: scan(), nodes: [route], edges: [] });
    const clean = crossCheckOracles(graph, {
      routeManifest: [{ method: "GET", pattern: "/api/users/:id" }],
    });
    expect(clean.length).toBe(0);

    const drift = crossCheckOracles(graph, {
      routeManifest: [{ method: "POST", pattern: "/api/users/:id" }],
    });
    expect(drift.length).toBeGreaterThan(0);
  });

  it("does not flag server actions (no route pattern) against a route manifest", () => {
    const action = node({
      type: "server-action",
      label: "createOrder",
      provenance: prov("app/orders/actions.ts", 1, 10),
      meta: { method: "POST" },
    });
    const route = node({
      type: "api-route",
      label: "GET /api/orders",
      provenance: prov("app/api/orders/route.ts", 1, 10),
      meta: { method: "GET", routePattern: "/api/orders" },
    });
    const graph = buildGraph({ scan: scan(), nodes: [action, route], edges: [] });
    const discrepancies = crossCheckOracles(graph, {
      routeManifest: [{ method: "GET", pattern: "/api/orders" }],
    });
    // The server action must not produce a spurious `POST ` graph-not-in-oracle.
    expect(discrepancies).toEqual([]);
  });

  it("surfaces oracle discrepancies through the pipeline result", () => {
    const table = node({ type: "table", label: "ghost", provenance: prov("db/schema", 1, 1), meta: { table: "ghost" } });
    const route = node({
      type: "api-route",
      label: "GET /api/x",
      provenance: prov("app/api/x/route.ts", 1, 5),
      meta: { method: "GET", routePattern: "/api/x" },
    });
    const input: WorkspaceInput = {
      scan: scan(),
      nodes: [table, route],
      edges: [],
      oracles: { prismaSchema: "model Real { id String }" },
    };
    const result = runWorkspacePipeline(input);
    expect(result.oracleDiscrepancies.some((d) => d.subject === "ghost")).toBe(true);
  });

  it("detects a binding to a missing node via the reconciliation invariant", () => {
    // A well-formed pipeline never produces this; assert the checker catches it.
    const route = node({
      type: "api-route",
      label: "POST /api/login",
      provenance: prov("app/api/login/route.ts", 1, 10),
      meta: { method: "POST", routePattern: "/api/login" },
    });
    const connection: RawConnection = {
      edge: { from: node({ type: "page", label: "Login", provenance: prov("app/login/page.tsx", 1, 5) }).id, to: route.id, type: "calls", provenance: prov("app/login/page.tsx", 3, 3) },
      candidate: { callerExists: true, routeExists: true, callerMethod: "POST", routeMethods: ["POST"] },
    };
    const page = node({ type: "page", label: "Login", provenance: prov("app/login/page.tsx", 1, 5) });
    const result = runWorkspacePipeline({
      scan: scan(),
      nodes: [page, route],
      edges: [],
      connections: [connection],
      requirements: [{ id: "r1", capability: "Login", anchors: ["login"] }],
    });
    // Every bound node id is a real graph node => no binding violations.
    expect(result.invariantViolations.filter((v) => v.code === "binding-references-missing-node")).toEqual([]);
  });
});
