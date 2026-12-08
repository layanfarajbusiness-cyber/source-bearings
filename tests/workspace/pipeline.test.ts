import { describe, expect, it } from "vitest";
import {
  runWorkspacePipeline,
  assertClientSafe,
  buildNodeId,
} from "@procli/analysis/workspace";
import type { WorkspaceInput, RawConnection } from "@procli/analysis/workspace";
import { scan, prov, node, edge } from "./fixtures";

function buildSlice(): WorkspaceInput {
  const page = node({
    type: "page",
    label: "Login",
    provenance: prov("app/login/page.tsx", 1, 20),
  });
  const route = node({
    type: "api-route",
    label: "POST /api/login",
    provenance: prov("app/login/api/route.ts", 1, 30),
    meta: { method: "POST", routePattern: "/api/login" },
  });
  const service = node({
    type: "service",
    label: "authService",
    provenance: prov("app/login/service.ts", 1, 40),
  });
  const table = node({
    type: "table",
    label: "users",
    provenance: prov("prisma/schema.prisma", 1, 5),
    meta: { table: "users" },
  });
  const control = node({
    type: "security-control",
    label: "session guard",
    provenance: prov("app/login/api/route.ts", 2, 4),
  });
  const validator = node({
    type: "client-validator",
    label: "loginSchema",
    provenance: prov("app/login/api/route.ts", 5, 7),
  });
  const test = node({
    type: "test",
    label: "login e2e",
    provenance: prov("tests/e2e/login.spec.ts", 1, 30),
  });

  const connection: RawConnection = {
    edge: {
      from: page.id,
      to: route.id,
      type: "calls",
      provenance: prov("app/login/page.tsx", 8, 9),
    },
    candidate: {
      callerExists: true,
      routeExists: true,
      callerMethod: "POST",
      routeMethods: ["POST"],
      requestShapeMatches: true,
      responseShapeMatches: true,
      authRequired: true,
      authPresent: true,
      validationPresent: true,
      serviceReached: true,
      persistencePresent: true,
      failureHandled: true,
      testKind: "e2e",
    },
  };

  return {
    scan: scan(),
    nodes: [page, route, service, table, control, validator, test],
    edges: [
      edge({ from: route.id, to: service.id, type: "calls", status: "structurally-verified", provenance: prov("app/login/api/route.ts", 10, 12) }),
      edge({ from: service.id, to: table.id, type: "writes", status: "structurally-verified", provenance: prov("app/login/service.ts", 20, 22) }),
      edge({ from: route.id, to: control.id, type: "authenticatesThrough", status: "structurally-verified", provenance: prov("app/login/api/route.ts", 2, 4) }),
      edge({ from: route.id, to: validator.id, type: "validates", status: "structurally-verified", provenance: prov("app/login/api/route.ts", 5, 7) }),
      edge({ from: route.id, to: test.id, type: "testedBy", status: "runtime-verified", evidence: "runtime", provenance: prov("app/login/api/route.ts", 1, 30) }),
    ],
    connections: [connection],
    requirements: [
      {
        id: "req-1",
        capability: "Login",
        anchors: ["login"],
        expects: { auth: true, validation: true, tests: "e2e" },
      },
    ],
    claims: [
      { id: "claim-1", text: "authentication is fully implemented", templateId: "authentication-implemented" },
    ],
  };
}

describe("manifest pipeline (§2, §19 vertical slice)", () => {
  it("proves requirement -> UI -> backend -> DB -> tests -> acceptance", () => {
    const result = runWorkspacePipeline(buildSlice());

    // Connection verified to runtime.
    const callEdge = result.graph.edges.find((e) => e.type === "calls" && e.status === "runtime-verified");
    expect(callEdge).toBeDefined();

    // No structural invariant violations.
    expect(result.invariantViolations).toEqual([]);

    // Reconciliation: requirement is implemented and verified.
    const row = result.reconciliation.rows.find((r) => r.requirementId === "req-1");
    expect(row?.state).toBe("implemented-and-verified");

    // Claim is supported.
    const claim = result.claims.evaluations.find((c) => c.claimId === "claim-1");
    expect(claim?.verdict).toBe("supported");
    expect(claim?.unmetItems).toEqual([]);

    // Journey rolls up to ready.
    const login = result.rollup.journeys.find((j) => j.capability === "Login");
    expect(login?.status).toBe("ready");

    // Client map exposes the capability with verified cells.
    const cap = result.clientMap.capabilities.find((c) => c.capability === "Login");
    expect(cap?.status).toBe("ready");
    expect(cap?.security).toBe("verified");
    expect(cap?.tests).toBe("verified");
  });

  it("produces a redacted client map that leaks no internal fields", () => {
    const result = runWorkspacePipeline(buildSlice());
    expect(() => assertClientSafe(result.clientMap)).not.toThrow();
    // The internal map DOES carry internal fields, so the guard must reject it.
    expect(() => assertClientSafe(result.internalMap)).toThrow(/leak/i);
  });

  it("is fully deterministic — identical inputs yield identical output", () => {
    const first = runWorkspacePipeline(buildSlice());
    const second = runWorkspacePipeline(buildSlice());
    expect(JSON.stringify(second)).toEqual(JSON.stringify(first));
  });

  it("applies the integration-test gate per journey, not scan-wide", () => {
    const ordersPage = node({ type: "page", label: "Orders", provenance: prov("app/orders/page.tsx", 1, 20) });
    const ordersRoute = node({
      type: "api-route",
      label: "POST /api/orders",
      provenance: prov("app/orders/api/route.ts", 1, 30),
      meta: { method: "POST", routePattern: "/api/orders" },
    });
    const profilePage = node({ type: "page", label: "Profile", provenance: prov("app/profile/page.tsx", 1, 20) });
    const profileRoute = node({
      type: "api-route",
      label: "GET /api/profile",
      provenance: prov("app/profile/api/route.ts", 1, 30),
      meta: { method: "GET", routePattern: "/api/profile" },
    });
    const result = runWorkspacePipeline({
      scan: scan(),
      nodes: [ordersPage, ordersRoute, profilePage, profileRoute],
      edges: [],
      connections: [
        {
          edge: { from: ordersPage.id, to: ordersRoute.id, type: "calls", provenance: prov("app/orders/page.tsx", 8, 9) },
          candidate: { callerExists: true, routeExists: true, callerMethod: "POST", routeMethods: ["POST"] },
        },
        {
          edge: { from: profilePage.id, to: profileRoute.id, type: "calls", provenance: prov("app/profile/page.tsx", 8, 9) },
          candidate: { callerExists: true, routeExists: true, callerMethod: "GET", routeMethods: ["GET"] },
        },
      ],
      requirements: [
        { id: "r-orders", capability: "Orders", anchors: ["orders"], expects: { tests: "e2e" } },
        { id: "r-profile", capability: "Profile", anchors: ["profile"], expects: { tests: "unit" } },
      ],
    });

    const orders = result.rollup.journeys.find((j) => j.capability === "Orders");
    const profile = result.rollup.journeys.find((j) => j.capability === "Profile");
    // Orders demands E2E and has no runtime evidence -> partial.
    expect(orders?.status).toBe("partial");
    // Profile only demands unit tests, so the E2E gate must NOT drag it to partial.
    expect(profile?.status).not.toBe("partial");
  });

  it("marks a missing backend route broken and blocks the journey", () => {
    const input = buildSlice();
    // Rewire the page's connection to a route that does not exist.
    input.connections = [
      {
        edge: {
          from: buildNodeId({ type: "page", provenance: prov("app/login/page.tsx", 1, 20) }),
          to: buildNodeId({ type: "api-route", provenance: prov("app/login/api/route.ts", 1, 30) }),
          type: "calls",
          provenance: prov("app/login/page.tsx", 8, 9),
        },
        candidate: {
          callerExists: true,
          routeExists: false,
          callerMethod: "POST",
        },
      },
    ];
    const result = runWorkspacePipeline(input);
    const brokenCall = result.graph.edges.find((e) => e.type === "calls" && e.status === "broken");
    expect(brokenCall).toBeDefined();
    expect(brokenCall?.to).toBeNull();
    expect(result.flags.some((f) => f.code === "call-without-route")).toBe(true);
  });
});
