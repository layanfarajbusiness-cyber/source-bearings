import { describe, expect, it } from "vitest";
import { runWorkspacePipeline } from "@procli/analysis/workspace";
import type { WorkspaceInput, RawConnection } from "@procli/analysis/workspace";
import { buildRouteCatalog, selectRoute } from "@procli/analysis/workspace/engines/route-catalog";
import { scan, prov, node, edge } from "./fixtures";

/**
 * A page that calls POST /api/orders, which reads an orders table; plus a
 * public webhook with no auth, and an orphan server action. Exercises the
 * catalog's kind grouping, health derivation, auth detection, and finding rollup.
 */
function buildInput(): WorkspaceInput {
  const page = node({
    type: "page",
    label: "Checkout",
    provenance: prov("app/checkout/page.tsx", 1, 40),
    meta: { routePattern: "/checkout" },
  });
  const route = node({
    type: "api-route",
    label: "POST /api/orders",
    provenance: prov("app/api/orders/route.ts", 1, 30),
    meta: { method: "POST", routePattern: "/api/orders" },
  });
  const table = node({
    type: "table",
    label: "orders",
    provenance: prov("prisma/schema.prisma", 10, 20),
    meta: { table: "orders" },
  });
  const webhook = node({
    type: "webhook",
    label: "POST /api/webhook/stripe",
    provenance: prov("app/api/webhook/stripe/route.ts", 1, 25),
    meta: { method: "POST", routePattern: "/api/webhook/stripe", publicEntry: true },
  });
  const action = node({
    type: "server-action",
    label: "archiveOrder",
    provenance: prov("app/actions/archive.ts", 1, 15),
    meta: { routePattern: "/actions/archiveOrder" },
  });

  const readEdge = edge({
    from: route.id,
    to: table.id,
    type: "reads",
    status: "structurally-verified",
    provenance: prov("app/api/orders/route.ts", 12, 12),
  });

  const connection: RawConnection = {
    edge: {
      from: page.id,
      to: route.id,
      type: "calls",
      provenance: prov("app/checkout/page.tsx", 18, 19),
    },
    candidate: {
      callerExists: true,
      routeExists: true,
      callerMethod: "POST",
      routeMethods: ["POST"],
    },
  };

  return {
    scan: scan(),
    nodes: [page, route, table, webhook, action],
    edges: [readEdge],
    connections: [connection],
    findings: [
      {
        producer: "audit",
        ruleId: "P01",
        severity: "critical",
        title: "Missing ownership check",
        location: { file: "app/api/orders/route.ts", startLine: 5, endLine: 5 },
      },
      {
        producer: "quality",
        ruleId: "Q01",
        severity: "critical",
        title: "God function",
        location: { file: "app/api/orders/route.ts", startLine: 8, endLine: 8 },
      },
    ],
    requirements: [{ id: "r1", capability: "Orders", anchors: ["orders", "checkout"] }],
    enforceInvariants: false,
  };
}

describe("route catalog", () => {
  it("enumerates every route kind with health, auth and finding rollups", () => {
    const result = runWorkspacePipeline(buildInput());
    const catalog = buildRouteCatalog(result);

    const patterns = catalog.routes.map((r) => `${r.kind}:${r.pattern}`);
    expect(patterns).toContain("api-route:/api/orders");
    expect(patterns).toContain("webhook:/api/webhook/stripe");
    expect(patterns).toContain("server-action:/actions/archiveOrder");
    expect(patterns).toContain("page:/checkout");

    const orders = catalog.routes.find((r) => r.pattern === "/api/orders");
    expect(orders?.method).toBe("POST");
    expect(orders?.callerCount).toBe(1);
    expect(orders?.downstreamCount).toBeGreaterThanOrEqual(1);
    expect(orders?.findings.security).toBe(1);
    expect(orders?.findings.quality).toBe(1);
    expect(orders?.findings.critical).toBe(2);

    const webhook = catalog.routes.find((r) => r.pattern === "/api/webhook/stripe");
    expect(webhook?.isPublic).toBe(true);

    expect(catalog.totals.routes).toBe(catalog.routes.length);
    expect(catalog.totals.withSecurityFindings).toBe(1);
    expect(catalog.totals.publicWithoutAuth).toBe(1);
  });

  it("is deterministic for the same input", () => {
    const a = buildRouteCatalog(runWorkspacePipeline(buildInput()));
    const b = buildRouteCatalog(runWorkspacePipeline(buildInput()));
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it("resolves a route selector by pattern, label and substring", () => {
    const catalog = buildRouteCatalog(runWorkspacePipeline(buildInput()));

    const byPattern = selectRoute(catalog, "/api/orders");
    expect("route" in byPattern && byPattern.route.pattern).toBe("/api/orders");

    const byLabel = selectRoute(catalog, "POST /api/orders");
    expect("route" in byLabel && byLabel.route.pattern).toBe("/api/orders");

    const bySubstring = selectRoute(catalog, "stripe");
    expect("route" in bySubstring && bySubstring.route.pattern).toBe(
      "/api/webhook/stripe",
    );

    const noMatch = selectRoute(catalog, "does-not-exist");
    expect("candidates" in noMatch && noMatch.candidates.length).toBe(0);
  });
});
