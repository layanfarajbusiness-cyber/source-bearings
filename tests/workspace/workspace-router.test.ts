import { describe, expect, it, beforeEach } from "vitest";
import { runWorkspacePipeline } from "@procli/analysis/workspace";
import type { WorkspaceInput, RawConnection } from "@procli/analysis/workspace";
import {
  createInMemoryWorkspaceStore,
  type WorkspaceStore,
} from "@procli/persistence/workspace/workspace-store";
import {
  routeManifest,
  type WorkspaceRole,
} from "@procli/application/workspace/workspace-router";
import { scan, prov, node, edge } from "./fixtures";

function buildInput(id = "scan-1", repoHash = "hash-1"): WorkspaceInput {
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
    scan: scan({ id, repoHash }),
    nodes: [page, route],
    edges: [],
    connections: [connection],
    requirements: [{ id: "r1", capability: "Login", anchors: ["login"] }],
  };
}

function call(
  store: WorkspaceStore,
  method: string,
  path: string,
  role: WorkspaceRole = "engineering",
  body?: unknown,
) {
  const [pathOnly, queryString] = path.split("?");
  const query: Record<string, string> = {};
  if (queryString) {
    for (const [k, v] of new URLSearchParams(queryString)) {
      query[k] = v;
    }
  }
  return routeManifest(
    {
      method,
      segments: pathOnly.split("/").filter(Boolean),
      query,
      body,
      role,
    },
    store,
  );
}

async function status(promise: Promise<{ status: number }>): Promise<number> {
  return (await promise).status;
}

describe("manifest router (§16)", () => {
  let store: WorkspaceStore;

  beforeEach(() => {
    store = createInMemoryWorkspaceStore();
  });

  it("creates a scan and returns a summary", async () => {
    const res = await call(store, "POST", "scan", "engineering", buildInput());
    expect(res.status).toBe(201);
    expect((res.body as { scanId: string }).scanId).toBe("scan-1");
  });

  it("runs the extractor when a source-file snapshot is posted", async () => {
    const server = `const express = require("express");
const app = express();
app.get("/api/users/:id", async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.params.id } });
  res.json(user);
});
app.listen(3000);`;
    const client = `export async function loadUser(id) {
  const res = await fetch("/api/users/" + id);
  return res.json();
}`;
    const res = await call(store, "POST", "scan", "engineering", {
      scan: { id: "scan-src", repo: "acme/app", branch: "main", commit: "c1", repoHash: "hash-src", stack: "", coverage: 0 },
      files: [
        { path: "src/server.js", content: server },
        { path: "src/client.js", content: client },
      ],
      requirements: [{ id: "r1", capability: "Users", anchors: ["users"] }],
    });
    expect(res.status).toBe(201);
    expect((res.body as { scanId: string }).scanId).toBe("scan-src");
    expect((res.body as { stack: string }).stack).toBe("node-backend");

    const graph = await call(store, "GET", "scan/scan-src/graph", "engineering");
    expect(graph.status).toBe(200);
    const body = graph.body as { nodes: Array<{ type: string }>; edges: Array<{ type: string }> };
    expect(body.nodes.some((n) => n.type === "api-route")).toBe(true);
    expect(body.edges.some((e) => e.type === "calls")).toBe(true);
  });

  it("rejects a body that is neither a graph nor a source-file snapshot", async () => {
    const res = await call(store, "POST", "scan", "engineering", { scan: { id: "x", repoHash: "h" } });
    expect(res.status).toBe(400);
  });

  it("dedupes by repoHash (content-addressed)", async () => {
    await call(store, "POST", "scan", "engineering", buildInput("scan-1", "hash-x"));
    const again = await call(store, "POST", "scan", "engineering", buildInput("scan-2", "hash-x"));
    expect(again.status).toBe(200);
    expect((again.body as { deduped: boolean }).deduped).toBe(true);
    expect((again.body as { scanId: string }).scanId).toBe("scan-1");
  });

  it("rejects scan creation from a client role", async () => {
    const res = await call(store, "POST", "scan", "client", buildInput());
    expect(res.status).toBe(403);
  });

  it("stores project requirements and applies them by requirementSetId during scan", async () => {
    const saved = await call(store, "POST", "project/project-1/requirements", "engineering", {
      requirements: [{ id: "req-login", capability: "Login", anchors: ["login"] }],
    });
    expect(saved.status).toBe(201);
    expect((saved.body as { contentHash: string }).contentHash).toBeTruthy();

    const get = await call(store, "GET", "project/project-1/requirements");
    expect(get.status).toBe(200);
    expect((get.body as { requirements: unknown[] }).requirements.length).toBe(1);

    const input = buildInput("scan-req", "hash-req") as WorkspaceInput & { requirementSetId?: string };
    input.requirements = [];
    input.requirementSetId = "project-1";
    const scanResponse = await call(store, "POST", "scan", "engineering", input);
    expect(scanResponse.status).toBe(201);

    const reconciliation = await call(store, "GET", "scan/scan-req/reconciliation");
    expect(
      (reconciliation.body as { rows: Array<{ requirementId: string | null }> }).rows.some(
        (row) => row.requirementId === "req-login",
      ),
    ).toBe(true);
  });

  it("serves the route catalog and a per-route chart", async () => {
    await call(store, "POST", "scan", "engineering", buildInput());

    const routes = await call(store, "GET", "scan/scan-1/routes", "engineering");
    expect(routes.status).toBe(200);
    const catalog = routes.body as {
      routes: Array<{ routeId: string; pattern: string; kind: string }>;
      totals: { routes: number };
    };
    const login = catalog.routes.find((r) => r.pattern === "/api/login");
    expect(login).toBeDefined();
    expect(catalog.totals.routes).toBe(catalog.routes.length);

    const chart = await call(
      store,
      "GET",
      `scan/scan-1/route/${encodeURIComponent(login!.routeId)}/chart?overlay=all`,
      "engineering",
    );
    expect(chart.status).toBe(200);
    const chartBody = chart.body as { route: { pattern: string }; overlay: string };
    expect(chartBody.route.pattern).toBe("/api/login");
    expect(chartBody.overlay).toBe("all");
  });

  it("resolves a route chart by METHOD PATTERN selector and honors the overlay filter", async () => {
    await call(store, "POST", "scan", "engineering", buildInput());
    const chart = await call(
      store,
      "GET",
      `scan/scan-1/route/${encodeURIComponent("POST /api/login")}/chart?overlay=security`,
      "engineering",
    );
    expect(chart.status).toBe(200);
    expect((chart.body as { overlay: string }).overlay).toBe("security");
  });

  it("serves the journey, flow chart and style panel over HTTP", async () => {
    // A snapshot with real navigation: the home page links to /orders, and the
    // orders page carries a class defined in a stylesheet.
    const posted = await call(store, "POST", "scan", "engineering", {
      scan: {
        id: "scan-ux",
        repo: "acme/shop",
        branch: "main",
        commit: "c".repeat(40),
        repoHash: "hash-ux",
        stack: "",
        coverage: 0,
      },
      files: [
        {
          path: "app/page.tsx",
          content: `import Link from "next/link";
import "./globals.css";
export default function Home() {
  return <Link className="cta" href="/orders">Orders</Link>;
}`,
        },
        {
          path: "app/orders/page.tsx",
          content: `export default function Orders() { return <div>orders</div>; }`,
        },
        { path: "app/globals.css", content: `.cta { color: rebeccapurple; }` },
      ],
    });
    expect(posted.status).toBe(201);

    const routes = await call(store, "GET", "scan/scan-ux/routes", "engineering");
    const catalog = routes.body as { routes: Array<{ routeId: string; pattern: string }> };
    const home = catalog.routes.find((route) => route.pattern === "/");
    expect(home).toBeDefined();

    const journey = await call(
      store,
      "GET",
      `scan/scan-ux/route/${encodeURIComponent(home!.routeId)}/journey`,
      "engineering",
    );
    expect(journey.status).toBe(200);
    const journeyBody = journey.body as {
      stops: Array<{ pattern: string }>;
      transitions: Array<{ kind: string; toLabel: string | null }>;
    };
    expect(journeyBody.stops.map((stop) => stop.pattern)).toContain("/orders");
    expect(journeyBody.transitions.some((transition) => transition.kind === "link")).toBe(true);

    const flow = await call(store, "GET", "scan/scan-ux/flow", "engineering");
    expect(flow.status).toBe(200);
    expect((flow.body as { summary: { transitions: number } }).summary.transitions).toBeGreaterThan(
      0,
    );

    const styles = await call(
      store,
      "GET",
      `scan/scan-ux/styles/${encodeURIComponent(home!.routeId)}`,
      "engineering",
    );
    expect(styles.status).toBe(200);
    const stylesBody = styles.body as {
      styles: { bindings: Array<{ token: string }>; rules: Array<{ selector: string }> };
    };
    expect(stylesBody.styles.bindings.map((binding) => binding.token)).toContain("cta");
    expect(stylesBody.styles.rules.map((rule) => rule.selector)).toContain(".cta");

    const sheets = await call(store, "GET", "scan/scan-ux/styles", "engineering");
    expect(sheets.status).toBe(200);
    expect(
      (sheets.body as { stylesheets: Array<{ file: string }> }).stylesheets.map((s) => s.file),
    ).toEqual(["app/globals.css"]);

    // Every one of these is engineering-only, like the rest of the internal graph.
    expect(await status(call(store, "GET", "scan/scan-ux/flow", "client"))).toBe(403);
    expect(await status(call(store, "GET", "scan/scan-ux/styles", "client"))).toBe(403);
  });

  it("returns 404 for an unknown node in the style panel", async () => {
    await call(store, "POST", "scan", "engineering", buildInput());
    expect(await status(call(store, "GET", "scan/scan-1/styles/n:page:nope", "engineering"))).toBe(
      404,
    );
  });

  it("returns 404 for an unknown route selector and 403 for client role", async () => {
    await call(store, "POST", "scan", "engineering", buildInput());
    const missing = await call(store, "GET", "scan/scan-1/route/nope-nope/chart", "engineering");
    expect(missing.status).toBe(404);
    const denied = await call(store, "GET", "scan/scan-1/routes", "client");
    expect(denied.status).toBe(403);
  });

  it("serves the internal graph only to engineering", async () => {
    await call(store, "POST", "scan", "engineering", buildInput());
    expect(await status(call(store, "GET", "scan/scan-1/graph", "engineering"))).toBe(200);
    expect(await status(call(store, "GET", "scan/scan-1/graph", "client"))).toBe(403);
  });

  it("serves graph journeys and journey readiness rollups for canvas path reconstruction", async () => {
    await call(store, "POST", "scan", "engineering", buildInput());

    const res = await call(store, "GET", "scan/scan-1/graph", "engineering");

    expect(res.status).toBe(200);
    const body = res.body as {
      journeys: Array<{ id: string; orderedNodeIds: string[] }>;
      rollups: Array<{ journeyId: string; status: string; reasons: string[] }>;
    };
    expect(body.journeys.length).toBeGreaterThan(0);
    expect(body.journeys[0]?.orderedNodeIds.length).toBeGreaterThan(0);
    expect(body.rollups.length).toBeGreaterThan(0);
    expect(body.rollups.some((rollup) => rollup.journeyId === body.journeys[0]?.id)).toBe(true);
    expect(body.rollups[0]?.status).toBeTruthy();
    expect(Array.isArray(body.rollups[0]?.reasons)).toBe(true);
  });

  it("surfaces runtime assessment through status, graph, flags, and finding detail", async () => {
    const input = buildInput("scan-runtime", "hash-runtime");
    input.requirements = [
      { id: "req-login", capability: "Login", anchors: ["login"], expects: { tests: "e2e" } },
    ];
    input.runtimeReport = {
      reportHash: "runtime-stale",
      commit: "old-commit",
      provider: "ci",
      runId: "run-stale",
      status: "passed",
      trusted: true,
      regions: [],
      endpoints: [{ method: "POST", routePattern: "/api/login", kind: "e2e" }],
    };
    input.findings = [
      {
        producer: "audit",
        ruleId: "authz-missing",
        severity: "high",
        title: "Authorization missing",
        location: { file: "app/login/api/route.ts", startLine: 3, endLine: 4 },
        meta: { confidence: "strong" },
      },
    ];
    const created = await call(store, "POST", "scan", "engineering", input);
    expect(created.status).toBe(201);

    const statusResponse = await call(store, "GET", "scan/scan-runtime");
    expect(statusResponse.status).toBe(200);
    expect((statusResponse.body as { runtime: { validity: string; reason: string } }).runtime).toMatchObject({
      validity: "stale",
    });
    expect((statusResponse.body as { runtime: { reason: string } }).runtime.reason).toContain("old-commit");

    const graph = await call(store, "GET", "scan/scan-runtime/graph");
    expect((graph.body as { runtime: { validity: string } }).runtime.validity).toBe("stale");
    const rollupReasons = (graph.body as { rollups: Array<{ reasons: string[] }> }).rollups.flatMap((row) => row.reasons);
    expect(rollupReasons.some((reason) => reason.includes("runtime evidence was rejected as stale"))).toBe(true);

    const flags = await call(store, "GET", "scan/scan-runtime/flags");
    expect((flags.body as { runtime: { validity: string } }).runtime.validity).toBe("stale");

    const findingId = (graph.body as {
      overlays: { securityFindingIds: string[] };
    }).overlays.securityFindingIds[0];
    const detail = await call(store, "GET", `scan/scan-runtime/findings/${findingId}`);
    expect((detail.body as { runtime: { runId: string } }).runtime.runId).toBe("run-stale");
  });

  it("serves a redacted client-map with no internal fields", async () => {
    await call(store, "POST", "scan", "engineering", buildInput());
    const res = await call(store, "GET", "scan/scan-1/client-map", "client");
    expect(res.status).toBe(200);
    const serialized = JSON.stringify(res.body);
    expect(serialized).not.toContain("provenance");
    expect(serialized).not.toContain("startLine");
    expect(serialized).not.toContain("app/login/page.tsx");
    expect((res.body as { capabilities: unknown[] }).capabilities.length).toBeGreaterThan(0);
  });

  it("serves an engineering node hover summary with exact source and related-file counts", async () => {
    const input = buildInput();
    const page = input.nodes.find((n) => n.type === "page")!;
    await call(store, "POST", "scan", "engineering", input);

    const res = await call(store, "GET", `scan/scan-1/node/${page.id}/hover`, "engineering");

    expect(res.status).toBe(200);
    const body = res.body as {
      blockId: string;
      primarySource: { filePath: string; startLine: number; endLine: number; commitSha: string };
      relatedSummary: { directCount: number; transitiveCount: number; byRelationship: Record<string, number> };
      topRelatedFiles: Array<{ filePath: string; relationship: string; direction: string; depth: number; reason: string }>;
      limitations: string[];
    };
    expect(body.blockId).toBe(page.id);
    expect(body.primarySource).toMatchObject({
      filePath: "app/login/page.tsx",
      startLine: 1,
      endLine: 20,
      commitSha: "abc123",
    });
    expect(body.relatedSummary.directCount).toBe(1);
    expect(body.relatedSummary.byRelationship.calls).toBe(1);
    expect(body.topRelatedFiles[0]).toMatchObject({
      filePath: "app/login/api/route.ts",
      relationship: "calls",
      direction: "outgoing",
      depth: 1,
    });
    expect(body.topRelatedFiles[0]?.reason).toContain("calls relationship");
    expect(body.primarySource).toMatchObject({
      startColumn: 1,
      endColumn: 1,
      fileContentHash: "hash:app/login/page.tsx",
      producer: "manifest-test-fixture",
      producerVersion: "test-v1",
    });
    expect(body.limitations).toEqual([]);
  });

  it("keeps same-file related rows distinct when relationship types differ", async () => {
    const page = node({ type: "page", label: "Settings", provenance: prov("app/settings/page.tsx", 1, 40) });
    const route = node({ type: "api-route", label: "POST /api/settings", provenance: prov("app/api/settings/route.ts", 1, 30) });
    const validator = node({ type: "client-validator", label: "SettingsSchema", provenance: prov("app/api/settings/route.ts", 5, 9) });
    await store.saveScan(
      runWorkspacePipeline({
        scan: scan({ id: "scan-related", repoHash: "hash-related" }),
        nodes: [page, route, validator],
        edges: [
          edge({ from: page.id, to: route.id, type: "calls", status: "structurally-verified", provenance: prov("app/settings/page.tsx", 12, 14) }),
          edge({ from: page.id, to: validator.id, type: "validates", status: "structurally-verified", provenance: prov("app/settings/page.tsx", 10, 11) }),
        ],
      }),
    );

    const res = await call(store, "GET", `scan/scan-related/node/${page.id}/hover`, "engineering");
    expect(res.status).toBe(200);
    const related = (res.body as { topRelatedFiles: Array<{ filePath: string; relationship: string }> }).topRelatedFiles;
    expect(
      related.filter((row) => row.filePath === "app/api/settings/route.ts").map((row) => row.relationship).sort(),
    ).toEqual(["calls", "validates"]);
  });

  it("serves edge hover evidence for unresolved relationships without fabricating a target", async () => {
    const input = buildInput("scan-broken", "hash-broken");
    input.nodes = input.nodes.filter((n) => n.type !== "api-route");
    input.connections = [
      {
        edge: input.connections![0].edge,
        candidate: { callerExists: true, routeExists: false, callerMethod: "POST" },
      },
    ];
    await store.saveScan(runWorkspacePipeline(input));
    const graph = await call(store, "GET", "scan/scan-broken/graph");
    const brokenEdge = (graph.body as { edges: Array<{ id: string; status: string }> }).edges.find(
      (candidate) => candidate.status === "broken",
    )!;

    const res = await call(store, "GET", `scan/scan-broken/edge/${brokenEdge.id}/hover`, "engineering");

    expect(res.status).toBe(200);
    const body = res.body as {
      target: unknown;
      unresolvedTarget: string | null;
      declaredAt: { filePath: string; startLine: number; endLine: number };
      status: string;
      directness: string;
      evidenceIds: string[];
      reason: string;
      candidateTargetIds: string[];
      resolverSteps: string[];
    };
    expect(body.target).toBeNull();
    expect(body.unresolvedTarget).toContain("Frontend call has no matching backend route");
    expect(body.declaredAt).toMatchObject({
      filePath: "app/login/page.tsx",
      startLine: 8,
      endLine: 9,
    });
    expect(body.status).toBe("broken");
    expect(body.directness).toBe("direct");
    expect(body.evidenceIds.length).toBeGreaterThan(0);
    expect(body.reason).toContain("Frontend call has no matching backend route");
    expect(body.candidateTargetIds.length).toBeGreaterThan(0);
    expect(body.resolverSteps.some((step) => step.includes("connection-verification"))).toBe(true);
  });

  it("keeps hover source traceability engineering-only", async () => {
    const input = buildInput();
    const page = input.nodes.find((n) => n.type === "page")!;
    await call(store, "POST", "scan", "engineering", input);

    const res = await call(store, "GET", `scan/scan-1/node/${page.id}/hover`, "client");

    expect(res.status).toBe(403);
  });

  it("serves canonical source evidence for nodes and edges", async () => {
    const input = buildInput();
    const page = input.nodes.find((n) => n.type === "page")!;
    await call(store, "POST", "scan", "engineering", input);

    const nodeEvidence = await call(store, "GET", `scan/scan-1/source-evidence/${page.id}`, "engineering");
    expect(nodeEvidence.status).toBe(200);
    expect(nodeEvidence.body).toMatchObject({
      scanId: "scan-1",
      elementId: page.id,
      elementKind: "node",
      primary: {
        file: "app/login/page.tsx",
        startLine: 1,
        endLine: 20,
        startColumn: 1,
        endColumn: 1,
        fileContentHash: "hash:app/login/page.tsx",
        producer: "manifest-test-fixture",
        producerVersion: "test-v1",
      },
    });

    const graph = await call(store, "GET", "scan/scan-1/graph");
    const callEdge = (graph.body as { edges: Array<{ id: string; type: string }> }).edges.find(
      (candidate) => candidate.type === "calls",
    )!;
    const edgeEvidence = await call(store, "GET", `scan/scan-1/source-evidence/${callEdge.id}`, "engineering");
    expect(edgeEvidence.status).toBe(200);
    expect(edgeEvidence.body).toMatchObject({
      scanId: "scan-1",
      elementId: callEdge.id,
      elementKind: "edge",
      primary: {
        file: "app/login/page.tsx",
        startLine: 8,
        endLine: 9,
        fileContentHash: "hash:app/login/page.tsx",
      },
    });
    expect((edgeEvidence.body as { related: unknown[] }).related.length).toBeGreaterThanOrEqual(2);
  });

  it("keeps source evidence engineering-only", async () => {
    const input = buildInput();
    const page = input.nodes.find((n) => n.type === "page")!;
    await call(store, "POST", "scan", "engineering", input);

    const res = await call(store, "GET", `scan/scan-1/source-evidence/${page.id}`, "client");

    expect(res.status).toBe(403);
  });

  it("does not pretend completed synchronous scans can be cancelled", async () => {
    await call(store, "POST", "scan", "engineering", buildInput());

    const res = await call(store, "POST", "scan/scan-1/cancel", "engineering");

    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({
      scanId: "scan-1",
      cancelled: false,
    });
  });

  it("returns reconciliation, claims, journeys, and flags", async () => {
    await call(store, "POST", "scan", "engineering", buildInput());
    const scanStatus = await call(store, "GET", "scan/scan-1");
    expect(scanStatus.status).toBe(200);
    expect((scanStatus.body as { status: string; stage: string; pct: number }).status).toBe("finished");
    expect((scanStatus.body as { status: string; stage: string; pct: number }).stage).toBe("complete");
    expect((scanStatus.body as { status: string; stage: string; pct: number }).pct).toBe(100);
    expect(await status(call(store, "GET", "scan"))).toBe(200);
    expect(await status(call(store, "GET", "scan/scan-1/reconciliation"))).toBe(200);
    expect(await status(call(store, "GET", "scan/scan-1/claims"))).toBe(200);
    expect(await status(call(store, "GET", "scan/scan-1/journeys"))).toBe(200);
    expect(await status(call(store, "GET", "scan/scan-1/flags"))).toBe(200);
  });

  it("serves overlay summaries and finding detail from complete attached findings", async () => {
    const input = buildInput("scan-overlays", "hash-overlays");
    input.findings = [
      {
        producer: "quality",
        ruleId: "critical-quality-path",
        severity: "critical",
        title: "Critical quality risk on path",
        location: { file: "app/login/page.tsx", startLine: 4, endLine: 5 },
        meta: { confidence: "strong" },
      },
      {
        producer: "audit",
        ruleId: "authz-missing",
        severity: "high",
        title: "Authorization missing",
        location: { file: "app/login/api/route.ts", startLine: 3, endLine: 4 },
        meta: { confidence: "strong" },
      },
    ];
    await call(store, "POST", "scan", "engineering", input);

    const statusResponse = await call(store, "GET", "scan/scan-overlays");
    expect(statusResponse.status).toBe(200);
    expect((statusResponse.body as { counts: { criticalQuality: number; securityRisks: number } }).counts).toMatchObject({
      criticalQuality: 1,
      securityRisks: 1,
    });

    const graph = await call(store, "GET", "scan/scan-overlays/graph?overlay=critical-quality-and-security");
    expect(graph.status).toBe(200);
    const overlays = (graph.body as {
      overlays: {
        summary: { totalFindings: number; criticalQuality: { total: number }; security: { total: number } };
        criticalQualityFindingIds: string[];
        securityFindingIds: string[];
        byJourneyId: Record<string, string[]>;
        byCapabilityId: Record<string, string[]>;
      };
      overlayMode: string;
    }).overlays;
    expect((graph.body as { overlayMode: string }).overlayMode).toBe("critical-quality-and-security");
    expect(overlays.summary.totalFindings).toBe(2);
    expect(overlays.summary.criticalQuality.total).toBe(1);
    expect(overlays.summary.security.total).toBe(1);
    expect(Object.values(overlays.byJourneyId).flat()).toContain(overlays.criticalQualityFindingIds[0]);
    expect(Object.values(overlays.byCapabilityId).flat()).toContain(overlays.criticalQualityFindingIds[0]);

    const detail = await call(
      store,
      "GET",
      `scan/scan-overlays/findings/${overlays.criticalQualityFindingIds[0]}`,
    );
    expect(detail.status).toBe(200);
    expect(detail.body).toMatchObject({
      attachment: {
        producer: "quality",
        ruleId: "critical-quality-path",
        isCriticalQuality: true,
        blockIds: expect.any(Array),
      },
      investigation: {
        findingId: overlays.criticalQualityFindingIds[0],
        ruleId: "critical-quality-path",
        directBlockIds: expect.any(Array),
        affectedPath: expect.any(Array),
        relatedFiles: expect.any(Array),
        verificationRequirements: expect.any(Array),
      },
    });
    const investigation = (detail.body as {
      investigation: {
        affectedCapabilities: string[];
        relatedFiles: Array<{ filePath: string; startLine: number; endLine: number; reason: string }>;
        limitations: string[];
      };
    }).investigation;
    expect(investigation.affectedCapabilities).toContain("Login");
    expect(investigation.relatedFiles.some((file) => file.filePath === "app/login/page.tsx")).toBe(true);
  });

  it("serves the overlay-filtered chart view for the two buttons", async () => {
    const input = buildInput("scan-ov2", "hash-ov2");
    input.findings = [
      {
        producer: "quality",
        ruleId: "critical-quality-path",
        severity: "critical",
        title: "Critical quality risk",
        location: { file: "app/login/page.tsx", startLine: 4, endLine: 5 },
        meta: { confidence: "strong" },
      },
      {
        producer: "audit",
        ruleId: "authz-missing",
        severity: "high",
        title: "Authorization missing",
        location: { file: "app/login/api/route.ts", startLine: 3, endLine: 4 },
        meta: { confidence: "strong" },
      },
    ];
    await call(store, "POST", "scan", "engineering", input);

    const security = await call(store, "GET", "scan/scan-ov2/overlay?mode=security", "engineering");
    expect(security.status).toBe(200);
    const secBody = security.body as {
      mode: string;
      findings: Array<{ ruleId: string; bucket: string; location: { file: string; startLine: number } }>;
      inScopeNodeIds: string[];
      summary: { security: number; criticalQuality: number };
    };
    expect(secBody.mode).toBe("security");
    expect(secBody.findings.map((f) => f.ruleId)).toEqual(["authz-missing"]);
    expect(secBody.findings[0].location).toMatchObject({ file: "app/login/api/route.ts", startLine: 3 });
    expect(secBody.summary.security).toBe(1);
    expect(secBody.inScopeNodeIds.length).toBeGreaterThan(0);

    const quality = await call(store, "GET", "scan/scan-ov2/overlay?mode=critical-quality", "engineering");
    const qBody = quality.body as { findings: Array<{ ruleId: string }>; summary: { criticalQuality: number } };
    expect(qBody.findings.map((f) => f.ruleId)).toEqual(["critical-quality-path"]);
    expect(qBody.summary.criticalQuality).toBe(1);

    const both = await call(store, "GET", "scan/scan-ov2/overlay?mode=critical-quality-and-security", "engineering");
    expect((both.body as { findings: unknown[] }).findings.length).toBe(2);

    // The graph endpoint carries the same view under ?overlay=.
    const graph = await call(store, "GET", "scan/scan-ov2/graph?overlay=security", "engineering");
    expect((graph.body as { overlayView: { summary: { security: number } } }).overlayView.summary.security).toBe(1);

    // The overlay view carries source ranges, so the client role must be denied.
    const denied = await call(store, "GET", "scan/scan-ov2/overlay?mode=security", "client");
    expect(denied.status).toBe(403);
  });

  it("exposes node family and exact-line findings on shape click", async () => {
    const input = buildInput("scan-ov3", "hash-ov3");
    const page = input.nodes.find((n) => n.type === "page")!;
    input.findings = [
      {
        producer: "quality",
        ruleId: "critical-quality-path",
        severity: "critical",
        title: "Critical quality risk",
        location: { file: "app/login/page.tsx", startLine: 4, endLine: 5 },
        meta: { confidence: "strong" },
      },
    ];
    await call(store, "POST", "scan", "engineering", input);

    const hover = await call(store, "GET", `scan/scan-ov3/node/${page.id}/hover`, "engineering");
    const body = hover.body as {
      family: string;
      kind: string;
      findings: Array<{ ruleId: string; bucket: string; location: { file: string; startLine: number; endLine: number } }>;
    };
    expect(body.family).toBe("frontend");
    expect(body.kind).toBe("page");
    expect(
      body.findings.some(
        (f) => f.ruleId === "critical-quality-path" && f.bucket === "critical-quality" && f.location.startLine === 4,
      ),
    ).toBe(true);
  });

  it("404s on an unknown scan", async () => {
    expect(await status(call(store, "GET", "scan/nope/graph"))).toBe(404);
  });

  it("no longer serves acceptance; it moved to /v1/collaboration", async () => {
    // The decisions recorded there are immutable, signed, and bound to one
    // snapshot. This endpoint recorded a one-shot, per-capability sign-off with
    // no snapshot binding, so it could not say which commit was accepted.
    const post = await call(store, "POST", "scan/scan-1/acceptance", "client", {
      capability: "Login",
      decision: "approve",
    });
    expect(post.status).toBe(404);

    const get = await call(store, "GET", "scan/scan-1/acceptance", "engineering");
    expect(get.status).toBe(404);
  });

  it("diffs two scans via ?since=", async () => {
    await call(store, "POST", "scan", "engineering", buildInput("scan-1", "h1"));

    // A second scan where the route is gone => broken connection.
    const broken = buildInput("scan-2", "h2");
    broken.nodes = broken.nodes.filter((n) => n.type !== "api-route");
    broken.connections = [
      {
        edge: broken.connections![0].edge,
        candidate: { callerExists: true, routeExists: false, callerMethod: "POST" },
      },
    ];
    await store.saveScan(runWorkspacePipeline(broken));

    const res = await call(store, "GET", "scan/scan-2/diff?since=scan-1");
    expect(res.status).toBe(200);
    expect((res.body as { newlyBroken: unknown[] }).newlyBroken.length).toBe(1);
  });
});
