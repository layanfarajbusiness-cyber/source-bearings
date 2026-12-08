import { describe, expect, it } from "vitest";
import { evaluateWorkspaceAccuracy, extractNextApp, runWorkspacePipeline } from "@procli/analysis/workspace";
import type { WorkspaceInput, WorkspaceTruthFixture } from "@procli/analysis/workspace";
import { edge, node, prov, scan } from "./fixtures";

function definitionInstanceInput(): WorkspaceInput {
  const page = node({
    type: "page",
    label: "SettingsPage",
    provenance: prov("app/settings/page.tsx", 1, 90, { symbol: "SettingsPage" }),
  });
  const definition = node({
    type: "component-definition",
    label: "SaveButton",
    provenance: prov("components/SaveButton.tsx", 3, 32, { symbol: "SaveButton" }),
  });
  const firstInstance = node({
    type: "component-instance",
    label: "SaveButton instance A",
    provenance: prov("app/settings/page.tsx", 20, 22, { symbol: "SettingsPage/SaveButton[0]" }),
    meta: { definitionId: definition.id, conditional: "isEditable" },
  });
  const secondInstance = node({
    type: "component-instance",
    label: "SaveButton instance B",
    provenance: prov("app/settings/page.tsx", 44, 48, { symbol: "SettingsPage/SaveButton[1]" }),
    meta: { definitionId: definition.id, repetition: "settings.map" },
  });
  const handler = node({
    type: "action",
    label: "handleSave",
    provenance: prov("components/SaveButton.tsx", 11, 18, { symbol: "handleSave" }),
  });
  const route = node({
    type: "api-route",
    label: "PATCH /api/settings",
    provenance: prov("app/api/settings/route.ts", 1, 80, { symbol: "PATCH" }),
    meta: { method: "PATCH", routePattern: "/api/settings" },
  });
  const service = node({
    type: "service",
    label: "settingsService.update",
    provenance: prov("server/settings-service.ts", 10, 50, { symbol: "updateSettings" }),
  });
  const table = node({
    type: "table",
    label: "settings",
    provenance: prov("prisma/schema.prisma", 20, 35, { symbol: "Settings" }),
  });

  return {
    scan: scan({ id: "accuracy-definition-instance" }),
    nodes: [page, definition, firstInstance, secondInstance, handler, route, service, table],
    edges: [
      edge({
        from: page.id,
        to: firstInstance.id,
        type: "contains",
        status: "structurally-verified",
        provenance: prov("app/settings/page.tsx", 20, 22, { symbol: "SettingsPage/contains/0" }),
      }),
      edge({
        from: page.id,
        to: secondInstance.id,
        type: "contains",
        status: "structurally-verified",
        provenance: prov("app/settings/page.tsx", 44, 48, { symbol: "SettingsPage/contains/1" }),
      }),
      edge({
        from: firstInstance.id,
        to: definition.id,
        type: "instance-of",
        status: "structurally-verified",
        provenance: prov("app/settings/page.tsx", 20, 22, { symbol: "SaveButton/jsx/0" }),
      }),
      edge({
        from: secondInstance.id,
        to: definition.id,
        type: "instance-of",
        status: "structurally-verified",
        provenance: prov("app/settings/page.tsx", 44, 48, { symbol: "SaveButton/jsx/1" }),
      }),
      edge({
        from: page.id,
        to: firstInstance.id,
        type: "renders",
        status: "structurally-verified",
        provenance: prov("app/settings/page.tsx", 20, 22, { symbol: "SettingsPage/render/0" }),
      }),
      edge({
        from: page.id,
        to: secondInstance.id,
        type: "renders",
        status: "structurally-verified",
        provenance: prov("app/settings/page.tsx", 44, 48, { symbol: "SettingsPage/render/1" }),
      }),
      edge({
        from: firstInstance.id,
        to: handler.id,
        type: "handles",
        status: "structurally-verified",
        provenance: prov("components/SaveButton.tsx", 21, 21, { symbol: "onClick/handleSave/0" }),
      }),
      edge({
        from: secondInstance.id,
        to: handler.id,
        type: "handles",
        status: "structurally-verified",
        provenance: prov("components/SaveButton.tsx", 21, 21, { symbol: "onClick/handleSave/1" }),
      }),
      edge({
        from: handler.id,
        to: route.id,
        type: "calls",
        status: "structurally-verified",
        provenance: prov("components/SaveButton.tsx", 14, 16, { symbol: "fetch/settings" }),
      }),
      edge({
        from: route.id,
        to: service.id,
        type: "calls",
        status: "structurally-verified",
        provenance: prov("app/api/settings/route.ts", 40, 44, { symbol: "PATCH/service" }),
      }),
      edge({
        from: service.id,
        to: table.id,
        type: "updates",
        status: "structurally-verified",
        provenance: prov("server/settings-service.ts", 22, 25, { symbol: "prisma.settings.update" }),
      }),
    ],
  };
}

function definitionInstanceFixture(): WorkspaceTruthFixture {
  return {
    id: "definition-instance-containment",
    description: "One component definition rendered twice keeps one definition and two instances.",
    input: definitionInstanceInput(),
    incrementalInput: definitionInstanceInput(),
    supportedCapabilities: [
      "component definitions",
      "component instances",
      "containment",
      "render edges",
      "handler edges",
      "endpoint-to-service",
      "service-to-data",
    ],
    expectedBlocks: [
      { type: "page", label: "SettingsPage", sourceRange: { file: "app/settings/page.tsx", startLine: 1, endLine: 90 } },
      { type: "action", label: "handleSave", sourceRange: { file: "components/SaveButton.tsx", startLine: 11, endLine: 18 } },
      { type: "api-route", label: "PATCH /api/settings", sourceRange: { file: "app/api/settings/route.ts", startLine: 1, endLine: 80 } },
      { type: "service", label: "settingsService.update", sourceRange: { file: "server/settings-service.ts", startLine: 10, endLine: 50 } },
      { type: "table", label: "settings", sourceRange: { file: "prisma/schema.prisma", startLine: 20, endLine: 35 } },
    ],
    expectedBlockDefinitions: [
      { type: "component-definition", label: "SaveButton", sourceRange: { file: "components/SaveButton.tsx", startLine: 3, endLine: 32 } },
    ],
    expectedComponentInstances: [
      { type: "component-instance", label: "SaveButton instance A", sourceRange: { file: "app/settings/page.tsx", startLine: 20, endLine: 22 } },
      { type: "component-instance", label: "SaveButton instance B", sourceRange: { file: "app/settings/page.tsx", startLine: 44, endLine: 48 } },
    ],
    forbiddenBlocks: [
      { type: "component-definition", label: "SaveButton duplicate" },
    ],
    expectedContainmentEdges: [
      { type: "contains", from: "SettingsPage", to: "SaveButton instance A", sourceRange: { file: "app/settings/page.tsx", startLine: 20, endLine: 22 } },
      { type: "contains", from: "SettingsPage", to: "SaveButton instance B", sourceRange: { file: "app/settings/page.tsx", startLine: 44, endLine: 48 } },
    ],
    expectedRenderEdges: [
      { type: "instance-of", from: "SaveButton instance A", to: "SaveButton" },
      { type: "instance-of", from: "SaveButton instance B", to: "SaveButton" },
      { type: "renders", from: "SettingsPage", to: "SaveButton instance A" },
      { type: "renders", from: "SettingsPage", to: "SaveButton instance B" },
    ],
    expectedHandlerEdges: [
      { type: "handles", from: "SaveButton instance A", to: "handleSave", sourceRange: { file: "components/SaveButton.tsx", startLine: 21, endLine: 21 } },
      { type: "handles", from: "SaveButton instance B", to: "handleSave", sourceRange: { file: "components/SaveButton.tsx", startLine: 21, endLine: 21 } },
    ],
    expectedRequestToEndpointEdges: [
      { type: "calls", from: "handleSave", to: "PATCH /api/settings", sourceRange: { file: "components/SaveButton.tsx", startLine: 14, endLine: 16 } },
    ],
    expectedEndpointToServiceEdges: [
      { type: "calls", from: "PATCH /api/settings", to: "settingsService.update" },
    ],
    expectedServiceToDataEdges: [
      { type: "updates", from: "settingsService.update", to: "settings" },
    ],
  };
}

function spreadPropsFixture(): WorkspaceTruthFixture {
  const page = node({
    type: "page",
    label: "CheckoutPage",
    provenance: prov("app/checkout/page.tsx", 1, 50, { symbol: "CheckoutPage" }),
  });
  const instance = node({
    type: "component-instance",
    label: "CheckoutButton instance",
    provenance: prov("app/checkout/page.tsx", 24, 24, { symbol: "CheckoutButton/spread" }),
  });
  const unknownHandler = edge({
    from: instance.id,
    to: null,
    type: "handles",
    status: "unknown",
    evidence: "inferred",
    reason: "Spread props may supply the handler, but no concrete candidate was proven.",
    provenance: prov("app/checkout/page.tsx", 24, 24, { symbol: "CheckoutButton/spread-props" }),
  });

  return {
    id: "spread-props-unknown-handler",
    description: "Spread props keep a possible handler as unknown instead of false broken.",
    input: {
      scan: scan({ id: "accuracy-spread-props" }),
      nodes: [page, instance],
      edges: [
        edge({
          from: page.id,
          to: instance.id,
          type: "contains",
          status: "structurally-verified",
          provenance: prov("app/checkout/page.tsx", 24, 24, { symbol: "CheckoutPage/contains" }),
        }),
        unknownHandler,
      ],
    },
    supportedCapabilities: ["component instances", "containment", "spread-props handler uncertainty"],
    expectedBlocks: [
      { type: "page", label: "CheckoutPage" },
      { type: "component-instance", label: "CheckoutButton instance", sourceRange: { file: "app/checkout/page.tsx", startLine: 24, endLine: 24 } },
    ],
    expectedContainmentEdges: [
      { type: "contains", from: "CheckoutPage", to: "CheckoutButton instance" },
    ],
    expectedUnknownEdges: [
      {
        type: "handles",
        from: "CheckoutButton instance",
        to: null,
        reasonIncludes: "Spread props may supply the handler",
        sourceRange: { file: "app/checkout/page.tsx", startLine: 24, endLine: 24 },
      },
    ],
    expectedBrokenEdges: [],
  };
}

const REQUEST_PAGE = `"use client";
const API_BASE = "/api";
export default function Requests() {
  async function patchUser(id: string) {
    await fetch(\`/api/users/\${id}\`, { method: "PATCH" });
  }
  async function loadTeam(id: string) {
    await fetch(\`\${API_BASE}/teams/\${id}\`);
  }
  async function sendMessage(id: string) {
    await api.post(\`/api/messages/\${id}\`);
  }
  async function wrongMethod(id: string) {
    await fetch(\`/api/users/\${id}\`, { method: "POST" });
  }
  return null;
}
`;

function requestFixture(): WorkspaceTruthFixture {
  return {
    id: "request-to-endpoint-production-extractor",
    description: "Production extractor resolves request callers to dynamic Next.js route handlers.",
    input: extractNextApp({
      scan: scan({ id: "accuracy-request-to-endpoint" }),
      files: [
        { path: "app/requests/page.tsx", content: REQUEST_PAGE },
        { path: "app/api/users/[id]/route.ts", content: "export async function PATCH() { return Response.json({ ok: true }); }" },
        { path: "app/api/teams/[id]/route.ts", content: "export async function GET() { return Response.json({ ok: true }); }" },
        { path: "app/api/messages/[id]/route.ts", content: "export async function POST() { return Response.json({ ok: true }); }" },
      ],
    }),
    supportedCapabilities: [
      "template request URLs",
      "configured local API base",
      "Axios request calls",
      "dynamic Next route parameters",
      "HTTP method mismatch",
    ],
    expectedRequestToEndpointEdges: [
      { type: "calls", from: "/requests", to: "PATCH /api/users/:id", status: "structurally-verified" },
      { type: "calls", from: "/requests", to: "GET /api/teams/:id", status: "structurally-verified" },
      { type: "calls", from: "/requests", to: "POST /api/messages/:id", status: "structurally-verified" },
    ],
    expectedBrokenEdges: [
      {
        type: "calls",
        from: "/requests",
        to: null,
        reasonIncludes: "HTTP method mismatch",
      },
    ],
    allowAdditionalBlocks: true,
    allowAdditionalEdges: true,
  };
}

const SERVICE_PAGE = `"use client";
export default function DocumentsPage() {
  async function save() {
    try {
      await fetch("/api/documents", {
        method: "POST",
        body: JSON.stringify({ title: "A" }),
      });
    } catch (error) {
      setError(error);
    }
  }
  return <button onClick={save}>Save document</button>;
}
`;

const SERVICE_ROUTE = `import { z } from "zod";
import { createDocument } from "@/services/documents";

const schema = z.object({ title: z.string() });

export async function POST(req: Request) {
  const body = schema.parse(await req.json());
  const document = await createDocument(body);
  return Response.json(document);
}
`;

const DOCUMENT_SERVICE = `export async function createDocument(input: { title: string }) {
  return prisma.document.create({
    data: { title: input.title },
  });
}
`;

function serviceTraceFixture(): WorkspaceTruthFixture {
  return {
    id: "endpoint-service-data-production-extractor",
    description: "Production extractor keeps endpoint-to-service-to-data edges visible.",
    input: extractNextApp({
      scan: scan({ id: "accuracy-service-data" }),
      files: [
        { path: "app/documents/page.tsx", content: SERVICE_PAGE },
        { path: "app/api/documents/route.ts", content: SERVICE_ROUTE },
        { path: "services/documents.ts", content: DOCUMENT_SERVICE },
      ],
    }),
    supportedCapabilities: [
      "request-to-endpoint",
      "endpoint-to-service",
      "service-to-data",
      "Prisma tracing",
    ],
    expectedBlocks: [
      { type: "page", label: "/documents" },
      { type: "api-route", label: "POST /api/documents" },
      { type: "service", label: "createDocument" },
      { type: "table", label: "document" },
    ],
    expectedRequestToEndpointEdges: [
      {
        type: "calls",
        from: "/documents",
        to: "POST /api/documents",
        status: "structurally-verified",
        sourceRange: { file: "app/documents/page.tsx", startLine: 5, endLine: 5 },
      },
    ],
    expectedEndpointToServiceEdges: [
      {
        type: "calls",
        from: "POST /api/documents",
        to: "createDocument",
        status: "structurally-verified",
        sourceRange: { file: "app/api/documents/route.ts", startLine: 8, endLine: 8 },
      },
    ],
    expectedServiceToDataEdges: [
      {
        type: "writes",
        from: "createDocument",
        to: "document",
        status: "structurally-verified",
        sourceRange: { file: "services/documents.ts", startLine: 2, endLine: 2 },
      },
    ],
    allowAdditionalBlocks: true,
    allowAdditionalEdges: true,
  };
}

describe("Manifest accuracy laboratory", () => {
  it("measures block, edge, target, source-range and replay accuracy on definition/instance truth", () => {
    const report = evaluateWorkspaceAccuracy(definitionInstanceFixture());

    expect(report.block.precision).toBe(1);
    expect(report.block.recall).toBe(1);
    expect(report.edge.precision).toBe(1);
    expect(report.edge.recall).toBe(1);
    expect(report.edgeByType["instance-of"].precision).toBe(1);
    expect(report.edgeByType.handles.recall).toBe(1);
    expect(report.targetResolutionAccuracy.accuracy).toBe(1);
    expect(report.sourceRangeAccuracy.accuracy).toBe(1);
    expect(report.falseBrokenRate).toBe(0);
    expect(report.falseRedRate).toBe(0);
    expect(report.deterministicReplayEqual).toBe(true);
    expect(report.fullVsIncrementalEqual).toBe(true);
  });

  it("classifies spread-prop handler uncertainty without a broken false red", () => {
    const report = evaluateWorkspaceAccuracy(spreadPropsFixture());

    expect(report.edge.precision).toBe(1);
    expect(report.edge.recall).toBe(1);
    expect(report.falseBrokenRate).toBe(0);
    expect(report.falseRedRate).toBe(0);
    expect(report.missingEdges).toEqual([]);

    const result = runWorkspacePipeline(spreadPropsFixture().input);
    const unknown = result.graph.edges.find((edge) => edge.type === "handles" && edge.status === "unknown");
    expect(unknown?.to).toBeNull();
    expect(unknown?.reason).toContain("Spread props");
  });

  it("measures production request-to-endpoint extraction by edge type", () => {
    const report = evaluateWorkspaceAccuracy(requestFixture());

    expect(report.edgeByType.calls.precision).toBe(1);
    expect(report.edgeByType.calls.recall).toBe(1);
    expect(report.falseBrokenRate).toBe(0);
    expect(report.targetResolutionAccuracy.accuracy).toBe(1);
  });

  it("measures endpoint-to-service-to-data extraction by edge family", () => {
    const report = evaluateWorkspaceAccuracy(serviceTraceFixture());

    expect(report.edgeByType.calls.precision).toBe(1);
    expect(report.edgeByType.calls.recall).toBe(1);
    expect(report.edgeByType.writes.precision).toBe(1);
    expect(report.edgeByType.writes.recall).toBe(1);
    expect(report.targetResolutionAccuracy.accuracy).toBe(1);
    expect(report.sourceRangeAccuracy.accuracy).toBe(1);
    expect(report.falseBrokenRate).toBe(0);
  });
});
