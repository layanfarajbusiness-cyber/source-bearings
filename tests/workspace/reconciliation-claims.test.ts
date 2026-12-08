import { describe, expect, it } from "vitest";
import { buildGraph, reconcile, verifyClaims } from "@procli/analysis/workspace";
import { scan, prov, node, edge } from "./fixtures";

describe("reconciliation (§9) and claim verification (§10)", () => {
  it("marks a requirement with no implementation as intended-but-absent", () => {
    const graph = buildGraph({ scan: scan(), nodes: [], edges: [] });
    const result = reconcile(graph, [
      { id: "r1", capability: "Password reset" },
    ]);
    expect(result.rows[0].state).toBe("intended-but-absent");
    expect(result.rows[0].boundBy).toBe("none");
  });

  it("marks contradictory when expects.auth is unmet", () => {
    const page = node({ type: "page", label: "Billing", provenance: prov("app/billing/page.tsx") });
    const route = node({
      type: "api-route",
      label: "POST /api/billing",
      provenance: prov("app/billing/api/route.ts"),
      meta: { method: "POST", routePattern: "/api/billing" },
    });
    const graph = buildGraph({
      scan: scan(),
      nodes: [page, route],
      edges: [
        edge({ from: page.id, to: route.id, type: "calls", status: "structurally-verified", provenance: prov("app/billing/page.tsx", 3, 4) }),
      ],
    });
    const result = reconcile(graph, [
      { id: "r1", capability: "Billing", anchors: ["billing"], expects: { auth: true } },
    ]);
    expect(result.rows[0].state).toBe("contradictory");
  });

  it("detects scope drift (present-but-not-intended)", () => {
    const route = node({
      type: "api-route",
      label: "GET /api/debug",
      provenance: prov("app/debug/api/route.ts"),
      meta: { method: "GET", routePattern: "/api/debug" },
    });
    const graph = buildGraph({ scan: scan(), nodes: [route], edges: [] });
    const result = reconcile(graph, []);
    expect(result.rows.some((r) => r.state === "present-but-not-intended")).toBe(true);
  });

  it("returns partially-supported for a claim with some evidence missing", () => {
    // Auth endpoint + validation exist, but no session-verify edge and no test.
    const route = node({
      type: "api-route",
      label: "POST /api/login",
      provenance: prov("app/login/api/route.ts"),
      meta: { method: "POST", routePattern: "/api/login" },
    });
    const validator = node({ type: "client-validator", label: "schema", provenance: prov("app/login/api/route.ts", 5, 6) });
    const loginPage = node({ type: "page", label: "Login", provenance: prov("app/login/page.tsx") });
    const graph = buildGraph({
      scan: scan(),
      nodes: [route, validator, loginPage],
      edges: [
        edge({ from: route.id, to: validator.id, type: "validates", status: "structurally-verified", provenance: prov("app/login/api/route.ts", 5, 6) }),
      ],
    });
    const result = verifyClaims(graph, [
      { id: "c1", text: "auth is done", templateId: "authentication-implemented" },
    ]);
    expect(result.evaluations[0].verdict).toBe("partially-supported");
    expect(result.evaluations[0].unmetItems.map((u) => u.key)).toContain("integration-test");
  });

  it("infers a template by keyword and marks the binding inferred", () => {
    const route = node({
      type: "api-route",
      label: "POST /api/login",
      provenance: prov("app/login/api/route.ts"),
      meta: { method: "POST", routePattern: "/api/login" },
    });
    const graph = buildGraph({ scan: scan(), nodes: [route], edges: [] });
    const result = verifyClaims(graph, [
      { id: "c1", text: "login and authentication work end to end" },
    ]);
    expect(result.evaluations[0].boundBy).toBe("keyword-inferred");
    expect(result.evaluations[0].templateId).toBe("authentication-implemented");
  });
});
