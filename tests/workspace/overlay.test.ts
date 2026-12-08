import { describe, expect, it } from "vitest";
import {
  buildGraph,
  integrateFindings,
  isCriticalQualityFinding,
  isSecurityRiskFinding,
  projectOverlayView,
} from "@procli/analysis/workspace";
import type { Finding } from "@procli/analysis/workspace";
import { scan, prov, node, edge } from "./fixtures";

describe("overlay integration (§7)", () => {
  it("attaches a finding to the tightest covering node and propagates path risk", () => {
    const route = node({
      type: "api-route",
      label: "POST /api/docs",
      provenance: prov("app/api/docs/route.ts", 1, 50),
    });
    const service = node({
      type: "service",
      label: "docService",
      provenance: prov("app/services/doc.ts", 1, 40),
    });
    const graph = buildGraph({
      scan: scan(),
      nodes: [route, service],
      edges: [
        edge({ from: route.id, to: service.id, type: "calls", status: "structurally-verified", provenance: prov("app/api/docs/route.ts", 30, 32) }),
      ],
    });

    const finding: Finding = {
      producer: "audit",
      ruleId: "idor-ownership",
      severity: "high",
      title: "Object ownership not verified",
      location: { file: "app/api/docs/route.ts", startLine: 34, endLine: 40 },
    };

    const result = integrateFindings(graph, [finding]);
    const attachedRoute = result.graph.byId[route.id];
    expect(attachedRoute.findings.length).toBe(1);
    expect(attachedRoute.findings[0].ruleId).toBe("idor-ownership");
    expect(result.overlays.summary.security.total).toBe(1);
    expect(result.overlays.securityFindingIds).toEqual([result.pathRisks[0].findingId]);
    expect(result.overlays.attachments[0]).toMatchObject({
      producer: "audit",
      ruleId: "idor-ownership",
      severity: "high",
      isSecurityRisk: true,
      blockIds: [route.id],
    });

    // Path risk covers the route and everything downstream (the service).
    expect(result.pathRisks.length).toBe(1);
    expect(result.pathRisks[0].affectedNodeIds).toContain(route.id);
    expect(result.pathRisks[0].affectedNodeIds).toContain(service.id);
  });

  it("projects the overlay-filtered chart view per button, with propagation", () => {
    const route = node({ type: "api-route", label: "POST /api/docs", provenance: prov("app/api/docs/route.ts", 1, 50) });
    const service = node({ type: "service", label: "docService", provenance: prov("app/services/doc.ts", 1, 40) });
    const graph = buildGraph({
      scan: scan(),
      nodes: [route, service],
      edges: [
        edge({ from: route.id, to: service.id, type: "calls", status: "structurally-verified", provenance: prov("app/api/docs/route.ts", 30, 32) }),
      ],
    });
    const { overlays } = integrateFindings(graph, [
      { producer: "audit", ruleId: "idor", severity: "high", title: "Ownership missing", location: { file: "app/api/docs/route.ts", startLine: 34, endLine: 40 } },
      { producer: "quality", ruleId: "critical-quality-path", severity: "critical", title: "Critical quality", location: { file: "app/services/doc.ts", startLine: 5, endLine: 6 }, meta: { confidence: "strong" } },
    ]);

    const security = projectOverlayView({ overlays, mode: "security" });
    expect(security.findings.map((f) => f.ruleId)).toEqual(["idor"]);
    expect(security.inScopeNodeIds).toContain(route.id);
    // Path propagation: the downstream service is at risk from the route finding.
    expect(security.atRiskNodeIds).toContain(service.id);
    expect(security.findings[0].location).toMatchObject({ file: "app/api/docs/route.ts", startLine: 34 });

    const quality = projectOverlayView({ overlays, mode: "critical-quality" });
    expect(quality.findings.map((f) => f.ruleId)).toEqual(["critical-quality-path"]);
    expect(quality.inScopeNodeIds).toContain(service.id);

    const both = projectOverlayView({ overlays, mode: "critical-quality-and-security" });
    expect(both.summary).toMatchObject({ security: 1, criticalQuality: 1, total: 2 });

    // The unfiltered ("none") mode overrides nothing.
    const none = projectOverlayView({ overlays, mode: "none" });
    expect(none.findings).toEqual([]);
    expect(none.inScopeNodeIds).toEqual([]);
  });

  it("reports findings that match no element as unattached", () => {
    const route = node({ type: "api-route", label: "R", provenance: prov("a.ts", 1, 10) });
    const graph = buildGraph({ scan: scan(), nodes: [route], edges: [] });
    const result = integrateFindings(graph, [
      {
        producer: "quality",
        ruleId: "x",
        severity: "low",
        title: "elsewhere",
        location: { file: "other.ts", startLine: 1, endLine: 2 },
      },
    ]);
    expect(result.unattached.length).toBe(1);
    expect(result.graph.byId[route.id].findings.length).toBe(0);
  });

  it("does not mutate the input graph", () => {
    const route = node({ type: "api-route", label: "R", provenance: prov("a.ts", 1, 10) });
    const graph = buildGraph({ scan: scan(), nodes: [route], edges: [] });
    integrateFindings(graph, [
      { producer: "audit", ruleId: "r", severity: "high", title: "t", location: { file: "a.ts", startLine: 2, endLine: 3 } },
    ]);
    expect(graph.byId[route.id].findings.length).toBe(0);
  });

  it("normalizes critical quality findings without promoting weak inference", () => {
    const criticalQuality: Finding = {
      producer: "quality",
      ruleId: "god-file-on-critical-path",
      severity: "critical",
      title: "Critical path is hard to maintain",
      location: { file: "app/api/docs/route.ts", startLine: 2, endLine: 3 },
      meta: { confidence: "strong", evidenceTier: "structural" },
    };
    const weakQuality: Finding = {
      producer: "quality",
      ruleId: "name-looks-risky",
      severity: "critical",
      title: "Weak inferred smell",
      location: { file: "app/api/docs/route.ts", startLine: 4, endLine: 5 },
      meta: { confidence: "weak", evidenceTier: "inferred" },
    };

    expect(isCriticalQualityFinding(criticalQuality)).toBe(true);
    expect(isCriticalQualityFinding(weakQuality)).toBe(false);

    const route = node({
      type: "api-route",
      label: "POST /api/docs",
      provenance: prov("app/api/docs/route.ts", 1, 50),
    });
    const graph = buildGraph({ scan: scan(), nodes: [route], edges: [] });
    const result = integrateFindings(graph, [criticalQuality, weakQuality]);

    expect(result.overlays.summary.totalFindings).toBe(2);
    expect(result.overlays.summary.criticalQuality.total).toBe(1);
    expect(result.overlays.summary.modeCounts["critical-quality"]).toBe(1);
    expect(result.overlays.attachments.find((a) => a.ruleId === "name-looks-risky")?.isCriticalQuality).toBe(false);
  });

  it("classifies Audit high and critical findings as security risks", () => {
    const auditFinding: Finding = {
      producer: "audit",
      ruleId: "missing-ownership",
      severity: "high",
      title: "Missing ownership filter",
      location: { file: "app/api/docs/route.ts", startLine: 2, endLine: 3 },
      meta: { confidence: "strong" },
    };

    expect(isSecurityRiskFinding(auditFinding)).toBe(true);
    const route = node({
      type: "api-route",
      label: "POST /api/docs",
      provenance: prov("app/api/docs/route.ts", 1, 50),
    });
    const graph = buildGraph({ scan: scan(), nodes: [route], edges: [] });
    const result = integrateFindings(graph, [auditFinding]);

    expect(result.overlays.summary.security.total).toBe(1);
    expect(result.overlays.byBlockId[route.id]).toEqual(result.overlays.securityFindingIds);
  });
});
