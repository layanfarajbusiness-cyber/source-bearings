import { describe, expect, it } from "vitest";
import { runWorkspacePipeline } from "@procli/analysis/workspace";
import type { WorkspaceInput, RawConnection } from "@procli/analysis/workspace";
import { buildRouteCatalog } from "@procli/analysis/workspace/engines/route-catalog";
import { buildRouteChart } from "@procli/analysis/workspace/engines/route-chart";
import { scan, prov, node, edge } from "./fixtures";

/**
 * page(Checkout) --calls--> POST /api/orders --reads--> orders table
 *                                            \--calls--> POST /api/pricing (broken)
 * with an audit finding on the route and a quality finding on the table.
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

  const readEdge = edge({
    from: route.id,
    to: table.id,
    type: "reads",
    status: "structurally-verified",
    provenance: prov("app/api/orders/route.ts", 12, 12),
  });
  const brokenEdge = edge({
    from: route.id,
    to: null,
    type: "calls",
    status: "broken",
    provenance: prov("app/api/orders/route.ts", 20, 20),
    reason: "POST /api/pricing was not found in the repo.",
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
    nodes: [page, route, table],
    edges: [readEdge, brokenEdge],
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
        // A chart-tier quality rule: D-008 describes data access on the render
        // path, which changes how the route behaves.
        producer: "quality",
        ruleId: "D-008",
        severity: "high",
        title: "Database call inside UI",
        location: { file: "app/api/orders/route.ts", startLine: 12, endLine: 12 },
        meta: { confidence: "likely" },
      },
      {
        // A repository-scoped rule. True of the project, not of this route.
        producer: "quality",
        ruleId: "A-001",
        severity: "info",
        title: "Missing README",
        location: { file: "app/api/orders/route.ts", startLine: 5, endLine: 5 },
        meta: { confidence: "confirmed" },
      },
      {
        // A route-scoped rule that describes how the code reads, not how the
        // route behaves.
        producer: "quality",
        ruleId: "C-013",
        severity: "info",
        title: "Magic numbers in logic",
        location: { file: "app/api/orders/route.ts", startLine: 20, endLine: 20 },
        meta: { confidence: "likely" },
      },
      {
        // A rule id the current registry does not know, as engine history
        // would contain after a rule is renamed or removed.
        producer: "quality",
        ruleId: "Q01",
        severity: "high",
        title: "Table used without validation",
        location: { file: "app/api/orders/route.ts", startLine: 12, endLine: 12 },
      },
    ],
    enforceInvariants: false,
  };
}

function routeId(result: ReturnType<typeof runWorkspacePipeline>): string {
  const catalog = buildRouteCatalog(result);
  const route = catalog.routes.find((r) => r.pattern === "/api/orders");
  if (!route) throw new Error("route not found");
  return route.routeId;
}

describe("route chart", () => {
  it("assembles callers, downstream, broken connections and findings", () => {
    const result = runWorkspacePipeline(buildInput());
    const chart = buildRouteChart(result, routeId(result), { overlay: "all" });

    expect(chart.route.pattern).toBe("/api/orders");
    expect(chart.callers.map((n) => n.label)).toContain("Checkout");
    expect(chart.downstream.map((n) => n.label)).toContain("orders");
    expect(chart.brokenConnections.length).toBe(1);
    expect(chart.brokenConnections[0].reason).toContain("not found");

    // Drawn on the chart: the audit finding and the one quality rule that
    // changes how the route behaves. Not the missing README, not the magic
    // numbers, not the rule the registry no longer knows.
    expect(chart.findings.map((f) => f.ruleId).sort()).toEqual(["D-008", "P01"]);
    // Worst-first: critical before high.
    expect(chart.findings[0].severity).toBe("critical");
    expect(chart.summary.security).toBe(1);
    expect(chart.summary.quality).toBe(1);
    expect(chart.summary.brokenConnections).toBe(1);

    // Nothing was discarded: every attached finding is still on the object.
    expect(chart.summary.attachedTotal).toBe(5);
    expect(chart.allFindings.map((f) => f.ruleId).sort()).toEqual([
      "A-001",
      "C-013",
      "D-008",
      "P01",
      "Q01",
    ]);
  });

  it("routes each quality finding to the surface its rule's policy allows", () => {
    const result = runWorkspacePipeline(buildInput());
    const chart = buildRouteChart(result, routeId(result), { overlay: "all" });

    expect(chart.repositoryHealthFindings.map((f) => f.ruleId)).toEqual(["A-001"]);
    expect(chart.routeDetailFindings.map((f) => f.ruleId).sort()).toEqual(["C-013", "Q01"]);

    // Every non-chart finding says why it is not on the chart.
    for (const finding of [...chart.routeDetailFindings, ...chart.repositoryHealthFindings]) {
      expect(finding.surfaceReason.length).toBeGreaterThan(0);
    }

    const readme = chart.repositoryHealthFindings[0];
    expect(readme.surfaceReason).toContain("no route attribution");

    const unknown = chart.routeDetailFindings.find((f) => f.ruleId === "Q01");
    expect(unknown?.surfaceReason).toContain("not in the current registry");
  });

  it("keeps full provenance on every chart-visible finding", () => {
    const result = runWorkspacePipeline(buildInput());
    const chart = buildRouteChart(result, routeId(result), { overlay: "all" });

    for (const finding of chart.findings) {
      expect(finding.file.length).toBeGreaterThan(0);
      expect(finding.startLine).toBeGreaterThan(0);
      expect(finding.endLine).toBeGreaterThanOrEqual(finding.startLine);
      expect(finding.ruleId.length).toBeGreaterThan(0);
      expect(finding.confidence.length).toBeGreaterThan(0);
      expect(finding.evidenceTier.length).toBeGreaterThan(0);
      expect(finding.commit.length).toBeGreaterThan(0);
      expect(finding.sourceRanges.length).toBeGreaterThan(0);
    }
  });

  it("filters findings by overlay mode", () => {
    const result = runWorkspacePipeline(buildInput());
    const id = routeId(result);

    const security = buildRouteChart(result, id, { overlay: "security" });
    expect(security.findings.every((f) => f.bucket === "security")).toBe(true);
    expect(security.findings.length).toBe(1);

    const quality = buildRouteChart(result, id, { overlay: "quality" });
    expect(quality.findings.every((f) => f.bucket === "quality")).toBe(true);
    // The quality overlay no longer means "every quality finding". It means
    // the quality findings that change how this route behaves.
    expect(quality.findings.map((f) => f.ruleId)).toEqual(["D-008"]);
    // The rest are still present, on the surfaces they belong to.
    expect(quality.summary.attachedTotal).toBe(4);
  });

  it("flags a private route with no auth control", () => {
    const result = runWorkspacePipeline(buildInput());
    const chart = buildRouteChart(result, routeId(result), { overlay: "all" });
    expect(chart.summary.missingAuth).toBe(true);
  });

  it("throws for an unknown route id", () => {
    const result = runWorkspacePipeline(buildInput());
    expect(() => buildRouteChart(result, "n:api-route:doesnotexist")).toThrow(
      /Unknown route/,
    );
  });

  it("is deterministic for the same input", () => {
    const a = buildRouteChart(runWorkspacePipeline(buildInput()), routeId(runWorkspacePipeline(buildInput())), {
      overlay: "all",
    });
    const b = buildRouteChart(runWorkspacePipeline(buildInput()), routeId(runWorkspacePipeline(buildInput())), {
      overlay: "all",
    });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});
