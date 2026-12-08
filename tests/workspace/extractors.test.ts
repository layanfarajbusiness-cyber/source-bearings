import { describe, expect, it } from "vitest";
import {
  extractNodeBackend,
  extractUniversal,
  extractWorkspaceInput,
  detectStack,
  runWorkspacePipeline,
  compareRequestToEndpoint,
  expressionShape,
  unknownShape,
  type WorkspaceEndpointContract,
  type WorkspaceRequestContract,
} from "@procli/analysis/workspace";
import type { SourceFile } from "@procli/analysis/workspace";
import { scan, prov } from "./fixtures";

const EXPRESS_SERVER = `const express = require("express");
const app = express();
app.get("/api/users/:id", async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.params.id } });
  res.json(user);
});
app.post("/api/users", async (req, res) => {
  const created = await prisma.user.create({ data: req.body });
  res.json(created);
});
app.listen(3000);
`;

const CLIENT = `export async function loadUser(id) {
  try {
    const res = await fetch("/api/users/" + id);
    return res.json();
  } catch (e) { console.error(e); }
}
export async function createUser(body) {
  return axios.post("/api/users", body);
}
`;

describe("Node backend extractor (§3-§4)", () => {
  it("extracts express routes with methods and patterns", () => {
    const input = extractNodeBackend({
      scan: scan(),
      files: [{ path: "src/server.js", content: EXPRESS_SERVER }],
    });
    const routes = input.nodes.filter((n) => n.type === "api-route");
    const patterns = routes.map((r) => r.meta.routePattern).sort();
    expect(patterns).toEqual(["/api/users", "/api/users/:id"]);
    // A write edge to the user table.
    expect(input.edges.some((e) => e.type === "writes")).toBe(true);
  });

  it("connects a client caller to a matching route", () => {
    const result = runWorkspacePipeline(
      extractNodeBackend({
        scan: scan(),
        files: [
          { path: "src/server.js", content: EXPRESS_SERVER },
          { path: "src/client.js", content: CLIENT },
        ],
      }),
    );
    const connected = result.graph.edges.filter(
      (e) => e.type === "calls" && (e.status === "structurally-verified" || e.status === "runtime-verified"),
    );
    expect(connected.length).toBeGreaterThanOrEqual(1);
  });
});

describe("Node backend extractor — request/route disambiguation", () => {
  const NOISY_CLIENT = `export function Comp() {
    const q = searchParams.get('query');
    const email = formData.get('email');
    cache.delete('key');
    map.set('a', 1);
    return api.post('/api/users', { q, email });
  }`;

  it("ignores non-HTTP .get/.delete look-alikes and keeps only real client calls", () => {
    const result = runWorkspacePipeline(
      extractNodeBackend({
        scan: scan(),
        files: [
          { path: "src/server.js", content: EXPRESS_SERVER },
          { path: "src/comp.js", content: NOISY_CLIENT },
        ],
      }),
    );
    const calls = result.graph.edges.filter((e) => e.type === "calls");
    // Only `api.post('/api/users', …)` is a real request; searchParams/formData/
    // cache/map calls must not become phantom (and thus broken) connections.
    expect(calls.length).toBe(1);
    expect(calls[0]?.status).not.toBe("broken");
    expect(result.graph.edges.some((e) => e.status === "broken")).toBe(false);
  });

  it("treats a wildcard app.all route as handling every method", () => {
    const ALL_SERVER = `const express = require('express');
    const app = express();
    app.all('/webhook', (req, res) => res.json({ ok: true }));`;
    const CLIENT_POST = `export function send() { return api.post('/webhook', {}); }`;
    const result = runWorkspacePipeline(
      extractNodeBackend({
        scan: scan(),
        files: [
          { path: "src/server.js", content: ALL_SERVER },
          { path: "src/client.js", content: CLIENT_POST },
        ],
      }),
    );
    const call = result.graph.edges.find((e) => e.type === "calls");
    expect(call).toBeDefined();
    // POST against an `.all` route must not be a method mismatch / broken.
    expect(call?.status).not.toBe("broken");
    expect(call?.to).not.toBeNull();
  });

  it("resolves a literal-prefix concatenation to a matchable parameterized path", () => {
    const PARAM_SERVER = `const express = require('express');
    const app = express();
    app.get('/api/users/:id', async (req, res) => {
      const user = await prisma.user.findUnique({ where: { id: req.params.id } });
      res.json(user);
    });`;
    // fetch inside an exported helper -> exercises the regex-fallback path.
    const PARAM_CLIENT = `export async function loadUser(id){
      const res = await fetch('/api/users/' + id);
      return res.json();
    }`;
    const result = runWorkspacePipeline(
      extractNodeBackend({
        scan: scan(),
        files: [
          { path: "src/server.js", content: PARAM_SERVER },
          { path: "src/client.js", content: PARAM_CLIENT },
        ],
      }),
    );
    const call = result.graph.edges.find((e) => e.type === "calls");
    // `"/api/users/" + id` must resolve to `/api/users/:id` and connect, not
    // collapse to `/api/users` and read as a false break.
    expect(call?.status).not.toBe("broken");
    expect(["structurally-verified", "runtime-verified"]).toContain(call?.status);
  });

  it("keeps an unknown-base concatenation dynamic, not a fabricated local path", () => {
    const SERVER = `const express = require('express');
    const app = express();
    app.get('/api/items', (req, res) => res.json([]));`;
    const CLIENT = `export function load(base){ return fetch(base + '/items'); }`;
    const result = runWorkspacePipeline(
      extractNodeBackend({
        scan: scan(),
        files: [
          { path: "src/server.js", content: SERVER },
          { path: "src/client.js", content: CLIENT },
        ],
      }),
    );
    const call = result.graph.edges.find((e) => e.type === "calls");
    // A dynamic base must NOT be turned into a bogus local path and marked broken.
    expect(call?.status).not.toBe("broken");
  });

  it("classifies an absolute external URL as external, not broken", () => {
    const HEALTH_SERVER = `const express = require('express');
    const app = express();
    app.get('/health', (req, res) => res.json({ ok: true }));`;
    const EXTERNAL_CLIENT = `export function charge() {
      return fetch('https://api.stripe.com/v1/charges', { method: 'POST' });
    }`;
    const result = runWorkspacePipeline(
      extractNodeBackend({
        scan: scan(),
        files: [
          { path: "src/server.js", content: HEALTH_SERVER },
          { path: "src/payments.js", content: EXTERNAL_CLIENT },
        ],
      }),
    );
    const call = result.graph.edges.find((e) => e.type === "calls");
    expect(call?.status).toBe("external");
  });
});

describe("Universal fallback extractor (§3)", () => {
  const files: SourceFile[] = [
    { path: "lib/a.ts", content: `import { b } from "./b";\nimport fs from "node:fs";\nexport const a = 1;` },
    { path: "lib/b.ts", content: `export const b = 2;` },
    { path: "ui/App.tsx", content: `import { a } from "../lib/a";\nexport default function App(){return null;}` },
  ];

  it("maps files to inferred nodes and import edges", () => {
    const input = extractUniversal({ scan: scan(), files });
    // Every node is inferred — never asserted as fact.
    expect(input.nodes.every((n) => n.evidence === "inferred" && n.confidence === "inferred")).toBe(true);
    // The UI file is a component; library files are services.
    expect(input.nodes.find((n) => n.provenance.file === "ui/App.tsx")?.type).toBe("component");
    // Relative import resolves; package import is external.
    const resolved = input.edges.find((e) => e.type === "imports" && e.status === "structurally-verified");
    const external = input.edges.find((e) => e.status === "external");
    expect(resolved).toBeDefined();
    expect(external).toBeDefined();
  });

  it("runs cleanly through the pipeline at low evidence", () => {
    const result = runWorkspacePipeline(extractUniversal({ scan: scan({ coverage: 0.3 }), files }));
    expect(result.invariantViolations).toEqual([]);
    expect(result.graph.nodes.length).toBe(3);
  });
});

describe("Extractor dispatcher (§3)", () => {
  it("detects the node backend stack", () => {
    expect(detectStack([{ path: "src/server.js", content: EXPRESS_SERVER }])).toBe("node-backend");
  });

  it("detects the Next.js App Router stack", () => {
    expect(
      detectStack([{ path: "app/dashboard/page.tsx", content: "export default function P(){return null;}" }]),
    ).toBe("next-app-router");
  });

  it("does not misdetect an axios SPA (no server framework) as a node backend", () => {
    const SPA = `import axios from 'axios';
    const api = axios.create({ baseURL: '/api' });
    export function Users() {
      api.get('/users');
      return null;
    }`;
    // `api.get('/users')` is an axios call, not a route registration; without a
    // server framework present the repo must fall back to universal.
    expect(detectStack([{ path: "src/Users.tsx", content: SPA }])).toBe("universal");
  });

  it("does not report validation as passing without real validation evidence", () => {
    const range = prov("app/api/x/route.ts", 1, 20);
    const endpoint: WorkspaceEndpointContract = {
      id: "endpoint-contract:x",
      endpointBlockId: "route-x",
      protocol: "http",
      methods: ["POST"],
      canonicalPath: "/api/x",
      pathParameters: null,
      queryParameters: null,
      headers: null,
      // The extractor always supplies a (truthy) unknown shape when nothing was
      // proven; that must NOT be treated as validation evidence.
      input: unknownShape("Endpoint request input shape could not be proven.", range),
      output: null,
      validationBlockIds: [],
      sourceRange: range,
      confidence: "certain",
    };
    const request: WorkspaceRequestContract = {
      id: "request-contract:x",
      protocol: "http",
      callerBlockId: "caller-x",
      method: "POST",
      rawTarget: "/api/x",
      canonicalTarget: "/api/x",
      targetKind: "local",
      pathParameters: null,
      queryParameters: null,
      headers: null,
      body: null,
      expectedResponse: null,
      declarationRange: range,
      confidence: "certain",
      evidenceIds: ["ev:x"],
      limitations: [],
    };

    const unproven = compareRequestToEndpoint({ request, endpoint, errorHandled: true });
    expect(unproven.find((c) => c.field === "validation")?.result).toBe("unknown");

    const withBlock = compareRequestToEndpoint({
      request,
      endpoint: { ...endpoint, validationBlockIds: ["route-x"] },
      errorHandled: true,
    });
    expect(withBlock.find((c) => c.field === "validation")?.result).toBe("pass");

    const withKnownShape = compareRequestToEndpoint({
      request,
      endpoint: {
        ...endpoint,
        input: expressionShape({ expression: "loginSchema.parse(body)", sourceRange: range, reason: "validated" }),
      },
      errorHandled: true,
    });
    expect(withKnownShape.find((c) => c.field === "validation")?.result).toBe("pass");
  });

  it("falls back to universal and stamps stack + coverage", () => {
    const { input, stack } = extractWorkspaceInput({
      scan: scan(),
      files: [{ path: "lib/a.ts", content: "export const a = 1;" }],
    });
    expect(stack).toBe("universal");
    expect(input.scan.stack).toBe("universal");
    expect(input.scan.coverage).toBeGreaterThan(0);
  });
});
