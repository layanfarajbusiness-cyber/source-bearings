import { describe, expect, it } from "vitest";
import { extractWorkspaceInput, runWorkspacePipeline, computeInputsHash } from "@procli/analysis/workspace";
import type { RawConnection, SourceFile } from "@procli/analysis/workspace";
import { scan, prov, node, edge } from "./fixtures";

const FALSE_SUCCESS_PAGE = `"use client";
export default function Signup() {
  function submit() {
    fetch("/api/register", { method: "POST", body: "{}" });
    toast.success("Account created!");
  }
  return <button onClick={submit}>Sign up</button>;
}
`;

const MOCK_ROUTE = `export async function GET() {
  const users = mockData.users;
  return Response.json(users);
}
`;

const ENV_ROUTE = `export async function POST() {
  const key = process.env.SECRET_API_KEY;
  const url = process.env.DOCUMENTED_URL;
  return Response.json({ ok: true });
}
`;

function files(): SourceFile[] {
  return [
    { path: "app/signup/page.tsx", content: FALSE_SUCCESS_PAGE },
    { path: "app/register/api/route.ts", content: `export async function POST(){return Response.json({});}` },
    { path: "app/items/api/route.ts", content: MOCK_ROUTE },
    { path: "app/config/api/route.ts", content: ENV_ROUTE },
    { path: ".env.example", content: "DOCUMENTED_URL=\n" },
  ];
}

describe("diagnostics flag completeness (§L)", () => {
  it("flags success shown before backend confirmation (false-success)", () => {
    const { input } = extractWorkspaceInput({ scan: scan(), files: files() });
    const result = runWorkspacePipeline(input);
    expect(result.flags.some((f) => f.code === "false-success")).toBe(true);
  });

  it("flags a production path still using mock data", () => {
    const { input } = extractWorkspaceInput({ scan: scan(), files: files() });
    const result = runWorkspacePipeline(input);
    expect(result.flags.some((f) => f.code === "production-mock-data")).toBe(true);
  });

  it("flags an undocumented env var but not a documented one", () => {
    const { input } = extractWorkspaceInput({ scan: scan(), files: files() });
    const result = runWorkspacePipeline(input);
    const undocumented = result.flags.filter((f) => f.code === "undocumented-env-var");
    expect(undocumented.some((f) => f.message.includes("SECRET_API_KEY"))).toBe(true);
    expect(undocumented.some((f) => f.message.includes("DOCUMENTED_URL"))).toBe(false);
  });

  it("flags env vars as undocumented when no env contract exists", () => {
    const withoutEnvExample = files().filter((file) => file.path !== ".env.example");
    const { input } = extractWorkspaceInput({ scan: scan(), files: withoutEnvExample });
    const result = runWorkspacePipeline(input);
    const undocumented = result.flags.filter((f) => f.code === "undocumented-env-var");

    expect(undocumented.some((f) => f.message.includes("SECRET_API_KEY"))).toBe(true);
    expect(undocumented.some((f) => f.message.includes("DOCUMENTED_URL"))).toBe(true);
  });

  it("flags an async path with no loading state", () => {
    const { input } = extractWorkspaceInput({ scan: scan(), files: files() });
    const result = runWorkspacePipeline(input);
    expect(result.flags.some((f) => f.code === "async-without-loading-state")).toBe(true);
  });

  it("flags an async path with no error state", () => {
    const { input } = extractWorkspaceInput({ scan: scan(), files: files() });
    const result = runWorkspacePipeline(input);
    expect(result.flags.some((f) => f.code === "async-without-error-state")).toBe(true);
  });

  it("does not confuse missing authorization with missing authentication", () => {
    const page = node({ type: "page", label: "Docs", provenance: prov("app/docs/page.tsx", 1, 20) });
    const route = node({
      type: "api-route",
      label: "GET /api/docs/:id",
      provenance: prov("app/api/docs/[id]/route.ts", 1, 30),
      meta: { method: "GET", routePattern: "/api/docs/:id" },
    });
    const connection: RawConnection = {
      edge: { from: page.id, to: route.id, type: "calls", provenance: prov("app/docs/page.tsx", 8, 8) },
      candidate: {
        callerExists: true,
        routeExists: true,
        callerMethod: "GET",
        routeMethods: ["GET"],
        authRequired: false,
        ownershipExpected: true,
        authorizationPresent: false,
        failureHandled: true,
      },
    };

    const result = runWorkspacePipeline({
      scan: scan(),
      nodes: [page, route],
      edges: [],
      connections: [connection],
    });

    expect(result.flags.some((f) => f.code === "query-without-ownership")).toBe(true);
    expect(result.flags.some((f) => f.code === "private-route-without-auth")).toBe(false);
  });

  it("does not flag a server action reached by a form submission as caller-less", () => {
    const form = node({ type: "form", label: "OrderForm", provenance: prov("app/orders/form.tsx", 1, 20) });
    const action = node({
      type: "server-action",
      label: "createOrder",
      provenance: prov("app/orders/actions.ts", 1, 20),
    });
    const result = runWorkspacePipeline({
      scan: scan(),
      nodes: [form, action],
      edges: [
        edge({
          from: form.id,
          to: action.id,
          type: "invokes-server-action",
          status: "structurally-verified",
          provenance: prov("app/orders/form.tsx", 5, 6),
        }),
      ],
    });
    expect(
      result.flags.some((f) => f.code === "route-without-caller" && f.anchorNodeId === action.id),
    ).toBe(false);
  });

  it("still flags a server action with no caller at all", () => {
    const action = node({
      type: "server-action",
      label: "orphanAction",
      provenance: prov("app/x/actions.ts", 1, 20),
    });
    const result = runWorkspacePipeline({ scan: scan(), nodes: [action], edges: [] });
    expect(
      result.flags.some((f) => f.code === "route-without-caller" && f.anchorNodeId === action.id),
    ).toBe(true);
  });

  it("flags a requirement with no implementation and an unsupported claim", () => {
    const { input } = extractWorkspaceInput({ scan: scan(), files: files() });
    const result = runWorkspacePipeline({
      ...input,
      requirements: [{ id: "r1", capability: "Payments export", anchors: ["payments"] }],
      claims: [{ id: "c1", text: "billing is fully implemented", templateId: "persistence-implemented" }],
    });
    expect(result.flags.some((f) => f.code === "requirement-without-implementation")).toBe(true);
    expect(result.flags.some((f) => f.code === "ai-claim-incomplete")).toBe(true);
  });

  it("busts the content-addressed cache when requirements change (§AA)", () => {
    const base = computeInputsHash({ repoHash: "h" });
    const withReq = computeInputsHash({
      repoHash: "h",
      requirements: [{ id: "r1", capability: "Login" }],
    });
    expect(base).not.toEqual(withReq);
    // Same inputs => same key (reproducible).
    expect(computeInputsHash({ repoHash: "h" })).toEqual(base);
  });
});
