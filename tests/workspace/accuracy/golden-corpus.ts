import type { CorpusScenario } from "@procli/analysis/workspace/accuracy/corpus-eval";

/**
 * Labeled golden corpus for the manifest accuracy gate. Each scenario is a small
 * real repo whose correct answer is known; the gate extracts + runs the pipeline
 * and asserts the aggregate false-positive / false-negative rate stays < 2%.
 *
 * Scenarios deliberately cover the accuracy-critical decisions: connected vs
 * broken vs external vs dynamic, wildcard routes, param routes, method
 * mismatches, control synthesis, stack detection, and the phantom-signal guards
 * (searchParams.get / formData.get / cache.get, axios-SPA misdetection).
 */
export const GOLDEN_CORPUS: CorpusScenario[] = [
  {
    id: "next-connected",
    description: "Next page fetches an existing route (GET).",
    files: [
      {
        path: "app/users/page.tsx",
        content: `export default function Users(){\n  fetch("/api/users");\n  return null;\n}`,
      },
      {
        path: "app/api/users/route.ts",
        content: `export async function GET(){ return Response.json([]); }`,
      },
    ],
    expect: { stack: "next-app-router", routes: 1, connectedCalls: 1 },
  },
  {
    id: "next-broken-missing-route",
    description: "Next page calls a route that does not exist.",
    files: [
      {
        path: "app/orders/page.tsx",
        content: `export default function Orders(){\n  fetch("/api/orders");\n  return null;\n}`,
      },
      {
        path: "app/api/users/route.ts",
        content: `export async function GET(){ return Response.json([]); }`,
      },
    ],
    expect: { stack: "next-app-router", routes: 1, brokenCalls: 1 },
  },
  {
    id: "next-method-mismatch",
    description: "Next POST call to a GET-only route is a definite break.",
    files: [
      {
        path: "app/x/page.tsx",
        content: `export default function X(){\n  fetch("/api/x", { method: "POST", body: "{}" });\n  return null;\n}`,
      },
      {
        path: "app/api/x/route.ts",
        content: `export async function GET(){ return Response.json({}); }`,
      },
    ],
    expect: { stack: "next-app-router", routes: 1, brokenCalls: 1 },
  },
  {
    id: "next-external",
    description: "Next page calls an absolute external provider.",
    files: [
      {
        path: "app/pay/page.tsx",
        content: `export default function Pay(){\n  fetch("https://api.stripe.com/v1/charges", { method: "POST" });\n  return null;\n}`,
      },
      {
        path: "app/api/health/route.ts",
        content: `export async function GET(){ return Response.json({ ok: true }); }`,
      },
    ],
    expect: { stack: "next-app-router", routes: 1, externalCalls: 1 },
  },
  {
    id: "next-phantom-noise",
    description: "searchParams.get / formData.get must not become phantom calls.",
    files: [
      {
        path: "app/search/page.tsx",
        content: `export default function Search({ searchParams }){\n  const q = searchParams.get("query");\n  const rows = formData.get("rows");\n  fetch("/api/search");\n  return null;\n}`,
      },
      {
        path: "app/api/search/route.ts",
        content: `export async function GET(){ return Response.json([]); }`,
      },
    ],
    expect: { stack: "next-app-router", routes: 1, connectedCalls: 1 },
  },
  {
    id: "next-auth-validation",
    description: "A route that authenticates + validates synthesizes control edges.",
    files: [
      {
        path: "app/orders/page.tsx",
        content: `export default function Orders(){\n  fetch("/api/orders", { method: "POST", body: "{}" });\n  return null;\n}`,
      },
      {
        path: "app/api/orders/route.ts",
        content: `export async function POST(req){\n  const session = await getServerSession();\n  const body = orderSchema.parse(await req.json());\n  return Response.json({});\n}`,
      },
    ],
    expect: { stack: "next-app-router", routes: 1, connectedCalls: 1, authEdges: 1, validateEdges: 1 },
  },
  {
    id: "node-connected-param",
    description: "Express param route matched by a client fetch.",
    files: [
      {
        path: "src/server.js",
        content: `const express = require("express");\nconst app = express();\napp.get("/api/users/:id", async (req, res) => {\n  const user = await prisma.user.findUnique({ where: { id: req.params.id } });\n  res.json(user);\n});\napp.listen(3000);`,
      },
      {
        path: "src/client.js",
        content: `export async function loadUser(id){\n  const res = await fetch("/api/users/" + id);\n  return res.json();\n}`,
      },
    ],
    expect: { stack: "node-backend", routes: 1, connectedCalls: 1 },
  },
  {
    id: "node-wildcard",
    description: "A POST client against an app.all route is not a method mismatch.",
    files: [
      {
        path: "src/server.js",
        content: `const express = require("express");\nconst app = express();\napp.all("/webhook", (req, res) => res.json({ ok: true }));\napp.listen(3000);`,
      },
      {
        path: "src/client.js",
        content: `export function send(){ return api.post("/webhook", {}); }`,
      },
    ],
    expect: { stack: "node-backend", routes: 1, connectedCalls: 1 },
  },
  {
    id: "node-external",
    description: "Absolute external URL classifies as external, not broken.",
    files: [
      {
        path: "src/server.js",
        content: `const express = require("express");\nconst app = express();\napp.get("/health", (req, res) => res.json({ ok: true }));\napp.listen(3000);`,
      },
      {
        path: "src/payments.js",
        content: `export function charge(){ return fetch("https://api.stripe.com/v1/charges", { method: "POST" }); }`,
      },
    ],
    expect: { stack: "node-backend", routes: 1, externalCalls: 1 },
  },
  {
    id: "node-broken",
    description: "Express client fetch to a missing route is broken.",
    files: [
      {
        path: "src/server.js",
        content: `const express = require("express");\nconst app = express();\napp.get("/api/a", (req, res) => res.json({}));\napp.listen(3000);`,
      },
      {
        path: "src/client.js",
        content: `export function load(){ return fetch("/api/b"); }`,
      },
    ],
    expect: { stack: "node-backend", routes: 1, brokenCalls: 1 },
  },
  {
    id: "node-phantom-noise",
    description: "cache.get / map.delete must not become phantom calls.",
    files: [
      {
        path: "src/server.js",
        content: `const express = require("express");\nconst app = express();\napp.post("/api/save", (req, res) => res.json({}));\napp.listen(3000);`,
      },
      {
        path: "src/client.js",
        content: `export function save(data){\n  const cached = cache.get("x");\n  map.delete("y");\n  return api.post("/api/save", data);\n}`,
      },
    ],
    expect: { stack: "node-backend", routes: 1, connectedCalls: 1 },
  },
  {
    id: "node-dynamic-target",
    description: "A dynamic request target resolves to unknown, never a false break.",
    files: [
      {
        path: "src/server.js",
        content: `const express = require("express");\nconst app = express();\napp.get("/api/items", (req, res) => res.json([]));\napp.listen(3000);`,
      },
      {
        path: "src/client.js",
        content: `export function load(url){ return fetch(url); }`,
      },
    ],
    expect: { stack: "node-backend", routes: 1, otherCalls: 1 },
  },
  {
    id: "spa-axios-not-a-backend",
    description: "A pure axios SPA is universal and invents no server routes.",
    files: [
      {
        path: "src/App.tsx",
        content: `import axios from "axios";\nconst api = axios.create({ baseURL: "/api" });\nexport default function App(){\n  api.get("/users");\n  return null;\n}`,
      },
    ],
    expect: { stack: "universal", routes: 0, forbidRoutePatterns: ["/users"] },
  },
  {
    id: "next-param-template",
    description: "A template-literal call to a [id] dynamic route connects.",
    files: [
      {
        path: "app/api/users/[id]/route.ts",
        content: `export async function GET(){ return Response.json({}); }`,
      },
      {
        path: "app/users/page.tsx",
        content: "export default function U(){\n  fetch(`/api/users/${userId}`);\n  return null;\n}",
      },
    ],
    expect: { stack: "next-app-router", routes: 1, connectedCalls: 1 },
  },
  {
    id: "next-constant-base",
    description: "A configured local base constant resolves and connects.",
    files: [
      {
        path: "app/api/users/route.ts",
        content: `export async function GET(){ return Response.json([]); }`,
      },
      {
        path: "app/users/page.tsx",
        content: `const API = "/api";\nexport default function U(){\n  fetch(API + "/users");\n  return null;\n}`,
      },
    ],
    expect: { stack: "next-app-router", routes: 1, connectedCalls: 1 },
  },
  {
    id: "next-two-capabilities",
    description: "Two independent page->route capabilities both connect.",
    files: [
      { path: "app/a/page.tsx", content: `export default function A(){ fetch("/api/a"); return null; }` },
      { path: "app/api/a/route.ts", content: `export async function GET(){ return Response.json({}); }` },
      { path: "app/b/page.tsx", content: `export default function B(){ fetch("/api/b"); return null; }` },
      { path: "app/api/b/route.ts", content: `export async function GET(){ return Response.json({}); }` },
    ],
    expect: { stack: "next-app-router", routes: 2, connectedCalls: 2 },
  },
  {
    id: "next-public-validation",
    description: "A public login route validates input but requires no auth.",
    files: [
      {
        path: "app/login/page.tsx",
        content: `export default function L(){ fetch("/api/login", { method: "POST", body: "{}" }); return null; }`,
      },
      {
        path: "app/api/login/route.ts",
        content: `export async function POST(req){\n  const body = loginSchema.parse(await req.json());\n  return Response.json({});\n}`,
      },
    ],
    expect: { stack: "next-app-router", routes: 1, connectedCalls: 1, validateEdges: 1 },
  },
  {
    id: "node-post-body",
    description: "A POST with a JSON body connects to a POST route.",
    files: [
      {
        path: "src/server.js",
        content: `const express = require("express");\nconst app = express();\napp.post("/api/items", (req, res) => res.json({}));\napp.listen(3000);`,
      },
      {
        path: "src/client.js",
        content: `export function create(data){ return fetch("/api/items", { method: "POST", body: JSON.stringify(data) }); }`,
      },
    ],
    expect: { stack: "node-backend", routes: 1, connectedCalls: 1 },
  },
  {
    id: "node-authz-ownership",
    description: "A private param route with an ownership check synthesizes auth.",
    files: [
      {
        path: "src/server.js",
        content: `const express = require("express");\nconst app = express();\napp.get("/api/orders/:id", async (req, res) => {\n  const order = await prisma.order.findUnique({ where: { id: req.params.id, userId: req.user.id } });\n  res.json(order);\n});\napp.listen(3000);`,
      },
      {
        path: "src/client.js",
        content: `export function getOrder(id){ return fetch("/api/orders/" + id); }`,
      },
    ],
    expect: { stack: "node-backend", routes: 1, connectedCalls: 1, authEdges: 1 },
  },
];
