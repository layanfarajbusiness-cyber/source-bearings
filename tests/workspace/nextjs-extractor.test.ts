import { describe, expect, it } from "vitest";
import { extractNextApp, runWorkspacePipeline } from "@procli/analysis/workspace";
import type { SourceFile } from "@procli/analysis/workspace";
import { scan } from "./fixtures";

const PAGE = `"use client";
export default function Dashboard() {
  async function save() {
    try {
      await fetch("/api/items", {
        method: "POST",
        body: JSON.stringify({ name: "x" }),
      });
    } catch (err) {
      setError(err);
    }
  }
  return <button onClick={save}>Save</button>;
}
`;

const ROUTE = `import { getServerSession } from "next-auth";
import { z } from "zod";
const schema = z.object({ name: z.string() });
export async function POST(req: Request) {
  const session = await getServerSession();
  const body = schema.parse(await req.json());
  const item = await prisma.item.create({ data: { name: body.name } });
  return Response.json(item);
}
`;

const BROKEN_PAGE = `"use client";
export default function Reports() {
  async function load() {
    await fetch("/api/missing");
  }
  return null;
}
`;

function files(): SourceFile[] {
  return [
    { path: "app/dashboard/page.tsx", content: PAGE },
    { path: "app/api/items/route.ts", content: ROUTE },
    { path: "app/reports/page.tsx", content: BROKEN_PAGE },
  ];
}

const COMPONENT_PAGE = `"use client";
import { Button as PrimaryButton } from "../components/Button";
import * as Kit from "../components/kit";
import dynamic from "next/dynamic";
import { saveAction } from "../actions";
import { ExternalButton } from "@acme/ui";

const LazyCard = dynamic(() => import("../components/LazyCard"));

export default function Page() {
  const rows = [1, 2];
  function directSave() {}
  function checkoutSubmit() {}
  function useCheckoutActions() {
    return { submit: checkoutSubmit };
  }
  const actions = { save: directSave };
  const { save } = actions;
  const { submit } = useCheckoutActions();
  const buttonProps = { onClick: directSave };
  return (
    <>
      <PrimaryButton />
      {true && <PrimaryButton />}
      {rows.map((row) => <PrimaryButton key={row} />)}
      <Kit.Card />
      <LazyCard />
      <ExternalButton />
      <button onClick={directSave}>Direct</button>
      <button onClick={actions.save}>Object</button>
      <button onClick={save}>Destructured</button>
      <button onClick={submit}>Hook</button>
      <button {...buttonProps}>Spread</button>
      <button data-manifest-required-handler>Broken</button>
      <form action="/api/native" method="post">
        <button type="submit">Native</button>
      </form>
      <form action={saveAction}>
        <button type="submit">Server action</button>
      </form>
    </>
  );
}
`;

const BUTTON_COMPONENT = `export function Button() {
  return <button type="button">Save</button>;
}
`;

const KIT_COMPONENTS = `export function Card() {
  return <section>Card</section>;
}

export function Panel() {
  return <section>Panel</section>;
}
`;

const LAZY_CARD = `export default function LazyCard() {
  return <article>Lazy</article>;
}
`;

const SERVER_ACTIONS = `"use server";
export async function saveAction() {
  return { ok: true };
}
`;

const NATIVE_ROUTE = `export async function POST() {
  return Response.json({ ok: true });
}
`;

function componentFiles(): SourceFile[] {
  return [
    { path: "app/components/page.tsx", content: COMPONENT_PAGE },
    { path: "app/components/Button.tsx", content: BUTTON_COMPONENT },
    { path: "app/components/kit.tsx", content: KIT_COMPONENTS },
    { path: "app/components/LazyCard.tsx", content: LAZY_CARD },
    { path: "app/actions.ts", content: SERVER_ACTIONS },
    { path: "app/api/native/route.ts", content: NATIVE_ROUTE },
  ];
}

const REQUEST_PAGE = `"use client";
const API_BASE = "/api";
export function apiPost(path: string, body: unknown) {
  return fetch(\`/api\${path}\`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}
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
  async function saveDocument(id: string, payload: { title: string }) {
    await apiPost(\`/documents/\${id}\`, payload);
  }
  return null;
}
`;

const USER_ROUTE = `export async function PATCH() {
  return Response.json({ ok: true });
}
`;

const TEAM_ROUTE = `export async function GET() {
  return Response.json({ ok: true });
}
`;

const MESSAGE_ROUTE = `export async function POST() {
  return Response.json({ ok: true });
}
`;

const DOCUMENT_ROUTE = `import { z } from "zod";
const schema = z.object({ title: z.string() });
export async function POST(req: Request) {
  const body = schema.parse(await req.json());
  return Response.json({ id: "doc-1", title: body.title });
}
`;

function requestFiles(): SourceFile[] {
  return [
    { path: "app/requests/page.tsx", content: REQUEST_PAGE },
    { path: "app/api/users/[id]/route.ts", content: USER_ROUTE },
    { path: "app/api/teams/[id]/route.ts", content: TEAM_ROUTE },
    { path: "app/api/messages/[id]/route.ts", content: MESSAGE_ROUTE },
    { path: "app/api/documents/[id]/route.ts", content: DOCUMENT_ROUTE },
  ];
}

function routeNormalizationFiles(): SourceFile[] {
  return [
    {
      path: "src/app/(dashboard)/users/[id]/layout.tsx",
      content: "export default function UserLayout({ children }) { return <section>{children}</section>; }",
    },
    {
      path: "src/app/(dashboard)/users/[id]/page.tsx",
      content: "export default function UserPage() { return <main>User</main>; }",
    },
    {
      path: "app/api/files/[...path]/route.ts",
      content: "export async function POST() { return Response.json({ ok: true }); }",
    },
    {
      path: "pages/api/users/[id].ts",
      content: "export default function handler(req, res) { if (req.method === 'PATCH') res.json({ ok: true }); }",
    },
    {
      path: "src/pages/reports/[[...slug]].tsx",
      content: "export default function Reports() { return <main>Reports</main>; }",
    },
  ];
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

function serviceTraceFiles(): SourceFile[] {
  return [
    { path: "app/documents/page.tsx", content: SERVICE_PAGE },
    { path: "app/api/documents/route.ts", content: SERVICE_ROUTE },
    { path: "services/documents.ts", content: DOCUMENT_SERVICE },
  ];
}

describe("Next.js App Router extractor (§3-§4)", () => {
  it("extracts page, route, and table nodes with correct URL patterns", () => {
    const input = extractNextApp({ scan: scan(), files: files() });
    const route = input.nodes.find((n) => n.type === "api-route");
    const page = input.nodes.find((n) => n.type === "page" && n.meta.path === "/dashboard");
    const table = input.nodes.find((n) => n.type === "table");

    expect(route?.meta.routePattern).toBe("/api/items");
    expect(route?.meta.methods).toBe("POST");
    expect(page).toBeDefined();
    expect(table?.label).toBe("item");
  });

  it("produces a structurally verified, method-matched call with auth+validation (no flags)", () => {
    const result = runWorkspacePipeline(extractNextApp({ scan: scan(), files: files() }));
    const call = result.graph.edges.find(
      (e) => e.type === "calls" && e.status === "structurally-verified",
    );
    expect(call).toBeDefined();
    expect(String(call?.meta.assuranceFlags ?? "")).not.toContain("no-auth");
    expect(String(call?.meta.assuranceFlags ?? "")).not.toContain("no-validation");
  });

  it("wires a write edge from the route to the table", () => {
    const result = runWorkspacePipeline(extractNextApp({ scan: scan(), files: files() }));
    const write = result.graph.edges.find((e) => e.type === "writes");
    expect(write).toBeDefined();
    expect(write?.status).toBe("structurally-verified");
  });

  it("normalizes App Router and Pages Router routes across supported roots", () => {
    const result = runWorkspacePipeline(extractNextApp({ scan: scan(), files: routeNormalizationFiles() }));
    const routes = result.graph.nodes.filter((node) => node.type === "api-route");
    const pages = result.graph.nodes.filter((node) => node.type === "page");
    const layout = result.graph.nodes.find((node) => node.type === "layout");
    const userPage = pages.find((node) => node.meta.path === "/users/:id");

    expect(routes.map((node) => node.meta.routePattern).sort()).toEqual([
      "/api/files/:path*",
      "/api/users/:id",
    ]);
    expect(routes.find((node) => node.meta.routePattern === "/api/users/:id")?.meta.methods).toBe("PATCH");
    expect(pages.map((node) => node.meta.path).sort()).toEqual([
      "/reports/:slug*",
      "/users/:id",
    ]);
    expect(layout?.meta.path).toBe("/users/:id");
    expect(
      result.graph.edges.some(
        (edge) =>
          edge.type === "contains" &&
          edge.from === layout?.id &&
          edge.to === userPage?.id &&
          edge.status === "structurally-verified",
      ),
    ).toBe(true);
  });

  it("marks a fetch to a non-existent route broken and flags it", () => {
    const result = runWorkspacePipeline(extractNextApp({ scan: scan(), files: files() }));
    const broken = result.graph.edges.find(
      (e) => e.type === "calls" && e.status === "broken",
    );
    expect(broken).toBeDefined();
    expect(broken?.to).toBeNull();
    expect(result.flags.some((f) => f.code === "call-without-route")).toBe(true);
  });

  it("is deterministic — identical files yield an identical graph", () => {
    const a = runWorkspacePipeline(extractNextApp({ scan: scan(), files: files() }));
    const b = runWorkspacePipeline(extractNextApp({ scan: scan(), files: files() }));
    expect(JSON.stringify(b.graph)).toEqual(JSON.stringify(a.graph));
  });

  it("extracts parser-backed component definitions, instances, containment, and render edges", () => {
    const result = runWorkspacePipeline(extractNextApp({ scan: scan(), files: componentFiles() }));
    const buttonDefinitions = result.graph.nodes.filter(
      (node) => node.type === "component-definition" && node.label === "Button",
    );
    const buttonInstances = result.graph.nodes.filter(
      (node) => node.type === "component-instance" && node.label === "PrimaryButton instance",
    );
    const page = result.graph.nodes.find((node) => node.type === "page" && node.meta.path === "/components");
    const instanceOfButton = result.graph.edges.filter(
      (edge) =>
        edge.type === "instance-of" &&
        edge.to === buttonDefinitions[0]?.id &&
        edge.status === "structurally-verified",
    );
    const pageRendersButton = result.graph.edges.filter(
      (edge) =>
        edge.type === "renders" &&
        edge.from === page?.id &&
        buttonInstances.some((instance) => instance.id === edge.to),
    );

    expect(buttonDefinitions).toHaveLength(1);
    expect(buttonInstances).toHaveLength(3);
    expect(instanceOfButton).toHaveLength(3);
    expect(pageRendersButton).toHaveLength(3);
    expect(buttonInstances.some((node) => String(node.meta.conditional ?? "").includes("true &&"))).toBe(true);
    expect(buttonInstances.some((node) => String(node.meta.repetition ?? "").includes("rows.map"))).toBe(true);
  });

  it("resolves aliased, namespace, lazy, and external component instance targets", () => {
    const result = runWorkspacePipeline(extractNextApp({ scan: scan(), files: componentFiles() }));
    const cardDefinition = result.graph.nodes.find(
      (node) => node.type === "component-definition" && node.label === "Card",
    );
    const lazyDefinition = result.graph.nodes.find(
      (node) => node.type === "component-definition" && node.label === "LazyCard",
    );
    const namespaceInstance = result.graph.nodes.find(
      (node) => node.type === "component-instance" && node.label === "Kit.Card instance",
    );
    const lazyInstance = result.graph.nodes.find(
      (node) => node.type === "component-instance" && node.label === "LazyCard instance",
    );
    const externalInstance = result.graph.nodes.find(
      (node) => node.type === "component-instance" && node.label === "ExternalButton instance",
    );

    expect(result.graph.edges.some((edge) => edge.from === namespaceInstance?.id && edge.to === cardDefinition?.id && edge.status === "structurally-verified")).toBe(true);
    expect(result.graph.edges.some((edge) => edge.from === lazyInstance?.id && edge.to === lazyDefinition?.id && edge.status === "structurally-verified")).toBe(true);
    expect(result.graph.edges.some((edge) => edge.from === externalInstance?.id && edge.to === null && edge.status === "external")).toBe(true);
  });

  it("uses the production handler resolver for direct, object, destructured, hook-return, spread, native form, and server-action edges", () => {
    const result = runWorkspacePipeline(extractNextApp({ scan: scan(), files: componentFiles() }));
    const handles = result.graph.edges.filter((edge) => edge.type === "handles");
    const submits = result.graph.edges.find((edge) => edge.type === "submits-to");
    const serverAction = result.graph.edges.find((edge) => edge.type === "invokes-server-action");
    const broken = handles.find((edge) => edge.status === "broken");
    const spread = handles.find((edge) => edge.status === "unknown" && edge.reason?.includes("Spread props"));

    expect(handles.filter((edge) => edge.status === "structurally-verified")).toHaveLength(4);
    expect(
      handles.some(
        (edge) =>
          edge.status === "structurally-verified" &&
          edge.resolutionPath?.some((step) => step.resolver === "hook-return-handler-resolver"),
      ),
    ).toBe(true);
    expect(spread?.to).toBeNull();
    expect(spread?.candidateTargetIds.length).toBe(1);
    expect(broken?.to).toBeNull();
    expect(broken?.reason).toContain("Required interactive control");
    expect(submits?.status).toBe("structurally-verified");
    expect(submits?.to).not.toBeNull();
    expect(serverAction?.status).toBe("structurally-verified");
    expect(serverAction?.to).not.toBeNull();
  });

  it("matches template URLs, dynamic route params, configured local bases, and Axios calls", () => {
    const result = runWorkspacePipeline(extractNextApp({ scan: scan(), files: requestFiles() }));
    const verifiedCalls = result.graph.edges.filter(
      (edge) => edge.type === "calls" && edge.status === "structurally-verified",
    );
    const urls = new Set(verifiedCalls.map((edge) => String(edge.meta.requestUrl ?? "")));
    const resolvers = new Set(verifiedCalls.map((edge) => String(edge.meta.requestResolver ?? "")));

    expect(urls).toContain("/api/users/:id");
    expect(urls).toContain("/api/teams/:id");
    expect(urls).toContain("/api/messages/:id");
    expect(urls).toContain("/api/documents/:id");
    expect(resolvers).toContain("template-route");
    expect(resolvers).toContain("configured-local-base");
    expect(resolvers).toContain("axios");
    expect(resolvers).toContain("request-wrapper");
  });

  it("attaches normalized request and endpoint contracts to wrapper request edges", () => {
    const result = runWorkspacePipeline(extractNextApp({ scan: scan(), files: requestFiles() }));
    const wrapper = result.graph.edges.find(
      (edge) => edge.type === "calls" && edge.meta.requestResolver === "request-wrapper",
    );
    const attrs = wrapper?.attributes as
      | {
          requestContract?: { method: string; canonicalTarget: string | null; body?: { expression: string | null } };
          endpointContract?: { methods: string[]; canonicalPath: string | null; validationBlockIds: string[] };
          contractChecks?: Array<{ field: string; result: string; reason: string }>;
        }
      | undefined;

    expect(wrapper?.status).toBe("structurally-verified");
    expect(wrapper?.targetRange?.file).toBe("app/api/documents/[id]/route.ts");
    expect(wrapper?.resolutionPath?.some((step) => step.resolver === "request-helper-resolution")).toBe(true);
    expect(attrs?.requestContract).toMatchObject({
      method: "POST",
      canonicalTarget: "/api/documents/:id",
    });
    expect(attrs?.requestContract?.body?.expression).toBe("payload");
    expect(attrs?.endpointContract).toMatchObject({
      methods: ["POST"],
      canonicalPath: "/api/documents/:id",
    });
    expect(attrs?.endpointContract?.validationBlockIds.length).toBeGreaterThan(0);
    expect(attrs?.contractChecks?.some((check) => check.field === "method" && check.result === "pass")).toBe(true);
    expect(attrs?.contractChecks?.some((check) => check.field === "validation" && check.result === "pass")).toBe(true);
  });

  it("marks a definite method mismatch broken after route matching succeeds", () => {
    const result = runWorkspacePipeline(extractNextApp({ scan: scan(), files: requestFiles() }));
    const broken = result.graph.edges.find(
      (edge) =>
        edge.type === "calls" &&
        edge.status === "broken" &&
        edge.reason?.includes("HTTP method mismatch"),
    );

    expect(broken?.to).toBeNull();
    expect(broken?.meta.requestUrl).toBe("/api/users/:id");
    expect(broken?.meta.requestMethod).toBe("POST");
  });

  it("keeps endpoint-to-service-to-data layers visible for imported service calls", () => {
    const result = runWorkspacePipeline(extractNextApp({ scan: scan(), files: serviceTraceFiles() }));
    const route = result.graph.nodes.find((node) => node.type === "api-route" && node.meta.routePattern === "/api/documents");
    const service = result.graph.nodes.find((node) => node.type === "service" && node.label === "createDocument");
    const table = result.graph.nodes.find((node) => node.type === "table" && node.label === "document");
    const routeToService = result.graph.edges.find(
      (edge) => edge.type === "calls" && edge.from === route?.id && edge.to === service?.id,
    );
    const serviceToTable = result.graph.edges.find(
      (edge) => edge.type === "writes" && edge.from === service?.id && edge.to === table?.id,
    );
    const requestEdge = result.graph.edges.find(
      (edge) => edge.type === "calls" && edge.from !== route?.id && edge.to === route?.id,
    );

    expect(service).toBeDefined();
    expect(routeToService?.status).toBe("structurally-verified");
    expect(routeToService?.targetRange?.file).toBe("services/documents.ts");
    expect(routeToService?.resolutionPath?.some((step) => step.resolver === "service-symbol-call-tracer")).toBe(true);
    expect(serviceToTable?.status).toBe("structurally-verified");
    expect(serviceToTable?.meta).toMatchObject({ operation: "write", table: "document" });
    expect(String(requestEdge?.meta.assuranceFlags ?? "")).not.toContain("stub-service");
    expect(String(requestEdge?.meta.assuranceFlags ?? "")).not.toContain("no-persistence");
  });
});
