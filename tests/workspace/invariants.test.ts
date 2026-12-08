import { describe, expect, it } from "vitest";
import { buildGraph, checkInvariants, assertInvariants, InvariantError } from "@procli/analysis/workspace";
import { scan, prov, node, edge } from "./fixtures";

describe("structural invariants (§17)", () => {
  it("passes a well-formed graph", () => {
    const page = node({ type: "page", label: "Login", provenance: prov("app/login/page.tsx") });
    const route = node({
      type: "api-route",
      label: "POST /api/login",
      provenance: prov("app/api/login/route.ts"),
      meta: { method: "POST", routePattern: "/api/login" },
    });
    const graph = buildGraph({
      scan: scan(),
      nodes: [page, route],
      edges: [
        edge({ from: page.id, to: route.id, type: "calls", status: "structurally-verified", provenance: prov("app/login/page.tsx", 5, 6) }),
      ],
    });
    expect(checkInvariants(graph)).toEqual([]);
    expect(graph.edges[0]).toMatchObject({
      graphVersion: "manifest-graph-v1",
      scanId: "scan-1",
      directness: "direct",
      sourceRange: graph.edges[0].provenance,
      targetRange: route.provenance,
    });
    expect(graph.edges[0].evidenceIds?.length).toBeGreaterThan(0);
    expect(graph.edges[0].resolutionPath?.[0]).toMatchObject({
      resolver: "manifest-graph-assembler",
      status: "resolved",
    });
  });

  it("flags a broken edge without a reason", () => {
    const page = node({ type: "page", label: "Login", provenance: prov("app/login/page.tsx") });
    const graph = buildGraph({
      scan: scan(),
      nodes: [page],
      edges: [
        edge({ from: page.id, to: null, type: "calls", status: "broken", provenance: prov("app/login/page.tsx", 5, 6), reason: null }),
      ],
    });
    const violations = checkInvariants(graph);
    expect(violations.some((v) => v.code === "broken-without-reason")).toBe(true);
    expect(() => assertInvariants(graph)).toThrow(InvariantError);
  });

  it("flags provenance missing branch, commit, or symbol", () => {
    const base = prov("app/login/page.tsx");
    const cases = [
      { ...base, branch: "" },
      { ...base, commit: "" },
      { ...base, symbol: "" },
    ];

    for (const provenance of cases) {
      const page = node({ type: "page", label: "Login", provenance });
      const graph = buildGraph({ scan: scan(), nodes: [page], edges: [] });
      expect(checkInvariants(graph).some((v) => v.code === "missing-provenance")).toBe(true);
    }
  });

  it("flags a dangling edge source", () => {
    const page = node({ type: "page", label: "Login", provenance: prov("app/login/page.tsx") });
    const graph = buildGraph({
      scan: scan(),
      nodes: [page],
      edges: [
        edge({ from: "n:page:deadbeef", to: page.id, type: "renders", status: "structurally-verified", provenance: prov("app/login/page.tsx", 5, 6) }),
      ],
    });
    expect(checkInvariants(graph).some((v) => v.code === "dangling-edge-source")).toBe(true);
  });

  it("flags a concrete edge target that is missing even when marked external", () => {
    const page = node({ type: "page", label: "Login", provenance: prov("app/login/page.tsx") });
    const graph = buildGraph({
      scan: scan(),
      nodes: [page],
      edges: [
        edge({
          from: page.id,
          to: "n:external-api:missing",
          type: "calls",
          status: "external",
          provenance: prov("app/login/page.tsx", 5, 6),
        }),
      ],
    });

    expect(checkInvariants(graph).some((v) => v.code === "dangling-edge-target")).toBe(true);
  });

  it("flags runtime-verified edges that lack runtime evidence", () => {
    const page = node({ type: "page", label: "Login", provenance: prov("app/login/page.tsx") });
    const route = node({ type: "api-route", label: "POST /api/login", provenance: prov("app/api/login/route.ts") });
    const graph = buildGraph({
      scan: scan(),
      nodes: [page, route],
      edges: [
        edge({
          from: page.id,
          to: route.id,
          type: "calls",
          status: "runtime-verified",
          evidence: "structural",
          provenance: prov("app/login/page.tsx", 5, 6),
        }),
      ],
    });

    expect(checkInvariants(graph).some((v) => v.code === "runtime-without-runtime-evidence")).toBe(true);
  });

  it("flags duplicate routes (same method + pattern)", () => {
    const a = node({ type: "api-route", label: "POST /api/x", provenance: prov("app/api/x/route.ts"), meta: { method: "POST", routePattern: "/api/x" } });
    const b = node({ type: "api-route", label: "POST /api/x dup", provenance: prov("app/api/x2/route.ts"), meta: { method: "POST", routePattern: "/api/x" } });
    const graph = buildGraph({ scan: scan(), nodes: [a, b], edges: [] });
    expect(checkInvariants(graph).some((v) => v.code === "duplicate-route")).toBe(true);
  });

  it("blocks confirmed render and handler edges with corrupted source or target ranges", () => {
    const page = node({ type: "page", label: "Settings", provenance: prov("app/settings/page.tsx", 1, 80) });
    const instance = node({ type: "component-instance", label: "Button instance", provenance: prov("app/settings/page.tsx", 20, 20) });
    const handler = node({ type: "action", label: "save", provenance: prov("app/settings/page.tsx", 5, 10) });
    const render = edge({
      from: page.id,
      to: instance.id,
      type: "renders",
      status: "structurally-verified",
      provenance: prov("app/settings/page.tsx", 20, 20),
    });
    render.sourceRange = { ...render.provenance, startLine: 0 };
    const handles = edge({
      from: instance.id,
      to: handler.id,
      type: "handles",
      status: "structurally-verified",
      provenance: prov("app/settings/page.tsx", 20, 20),
    });
    handles.targetRange = { ...handler.provenance, endLine: 0 };

    const graph = buildGraph({ scan: scan(), nodes: [page, instance, handler], edges: [render, handles] });
    const codes = checkInvariants(graph).map((violation) => violation.code);

    expect(codes).toContain("confirmed-edge-without-source-range");
    expect(codes).toContain("confirmed-edge-without-target-range");
  });

  it("blocks component instance edges that confuse definitions and instances", () => {
    const page = node({ type: "page", label: "Settings", provenance: prov("app/settings/page.tsx", 1, 80) });
    const definition = node({ type: "component-definition", label: "Button", provenance: prov("components/Button.tsx", 1, 10) });
    const graph = buildGraph({
      scan: scan(),
      nodes: [page, definition],
      edges: [
        edge({
          from: page.id,
          to: definition.id,
          type: "instance-of",
          status: "structurally-verified",
          provenance: prov("app/settings/page.tsx", 20, 20),
        }),
      ],
    });

    expect(checkInvariants(graph).some((v) => v.code === "instance-edge-source-not-instance")).toBe(true);
  });

  it("blocks rendered instances with multiple immediate render parents", () => {
    const pageA = node({ type: "page", label: "A", provenance: prov("app/a/page.tsx", 1, 80) });
    const pageB = node({ type: "page", label: "B", provenance: prov("app/b/page.tsx", 1, 80) });
    const instance = node({ type: "component-instance", label: "Shared instance", provenance: prov("app/shared.tsx", 20, 20) });
    const graph = buildGraph({
      scan: scan(),
      nodes: [pageA, pageB, instance],
      edges: [
        edge({ from: pageA.id, to: instance.id, type: "renders", status: "structurally-verified", provenance: prov("app/a/page.tsx", 20, 20) }),
        edge({ from: pageB.id, to: instance.id, type: "renders", status: "structurally-verified", provenance: prov("app/b/page.tsx", 20, 20) }),
      ],
    });

    expect(checkInvariants(graph).some((v) => v.code === "multiple-render-parents")).toBe(true);
  });
});
