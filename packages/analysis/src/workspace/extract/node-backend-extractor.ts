/**
 * Node HTTP-backend extractor (§3-§4) — Express / Fastify / Koa / Hono style
 * route registrations, plus any client `fetch`/`axios` callers in the same repo.
 *
 * Unlike App Router, routing here is expressed in code (`app.get('/x', ...)`),
 * so routes are read from source with deterministic regexes. Mounted prefixes
 * (`app.use('/api', router)`) are applied when they can be resolved statically.
 */
import type { ScanMeta } from "../substrate/graph.types";
import type { GNode } from "../substrate/node.types";
import type { GEdge } from "../substrate/edge.types";
import { buildEdgeId, normalizePath } from "../substrate/ids";
import type { HttpMethod, ConnectionCandidate } from "../engines/connection-verification.types";
import type { WorkspaceInput, RawConnection } from "../pipeline.types";
import {
  HTTP_METHODS,
  PUBLIC_SEGMENTS,
  AUTH_SIGNAL,
  VALIDATION_SIGNAL,
  OWNERSHIP_SIGNAL,
  lineCount,
  lineOfIndex,
  locationOfIndex,
  provOf,
  makeNode,
  patternMatches,
  extractFetchCalls,
  extractPrismaCalls,
  hasLoadingState,
  hasSuccessIndicator,
  usesMockData,
  extractEnvRefs,
  type SourceFile,
} from "./shared";

interface RouteEntry {
  node: GNode;
  pattern: string;
  method: HttpMethod;
  /** Methods the route handles; a wildcard `.all(...)` handles every method. */
  methods: HttpMethod[];
  content: string;
  file: string;
  line: number;
}

const ROUTE_RE =
  /\b(?:app|router|server|route|fastify)\.(get|post|put|patch|delete|all)\(\s*(['"`])([^'"`]+)\2/gi;

/**
 * A genuine HTTP backend imports/instantiates a server framework. Requiring this
 * signal keeps a pure client SPA — where `api.get("/x")` / `route.get(...)` are
 * axios/router-instance calls, not server route registrations — from being
 * misdetected as a Node backend.
 */
const SERVER_FRAMEWORK =
  /\b(?:express|fastify|koa|hono)\b|\bhttp\.createServer\b|\bcreateServer\s*\(|require\(\s*['"]https?['"]\s*\)/;

/** A `.use("/prefix", ...)` mount whose prefix is a string literal. */
function extractMountPrefixes(content: string): string[] {
  const prefixes: string[] = [];
  const re = /\b(?:app|server)\.use\(\s*(['"`])(\/[^'"`]*)\1/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(content)) !== null) {
    prefixes.push(match[2].replace(/\/$/, ""));
  }
  return prefixes;
}

/** Normalizes an Express-style path (`:id`, `*`) into a graph route pattern. */
function normalizePattern(prefix: string, path: string): string {
  const combined = `${prefix}/${path}`.replace(/\/{2,}/g, "/");
  const pattern = combined.startsWith("/") ? combined : `/${combined}`;
  return pattern === "/" ? "/" : pattern.replace(/\/$/, "");
}

export function looksLikeNodeBackend(files: SourceFile[]): boolean {
  const hasFramework = files.some((file) => SERVER_FRAMEWORK.test(file.content));
  if (!hasFramework) {
    return false;
  }
  return files.some((file) => {
    const clone = new RegExp(ROUTE_RE.source, "i");
    return clone.test(file.content) || /\.(get|post|put|patch|delete)\(/.test(file.content);
  });
}

export function extractNodeBackend(input: {
  scan: ScanMeta;
  files: SourceFile[];
}): WorkspaceInput {
  const { scan } = input;
  const files = [...input.files].sort((a, b) =>
    normalizePath(a.path) < normalizePath(b.path) ? -1 : 1,
  );

  const nodes: GNode[] = [];
  const edges: GEdge[] = [];
  const connections: RawConnection[] = [];

  const routes: RouteEntry[] = [];
  const callerFiles: Array<{ file: string; content: string }> = [];
  const tableByModel = new Map<string, GNode>();

  for (const file of files) {
    const path = normalizePath(file.path);
    // A file that mounts a single prefix applies it to its own routes.
    const prefixes = extractMountPrefixes(file.content);
    const prefix = prefixes.length === 1 ? prefixes[0] : "";

    let matched = false;
    const re = new RegExp(ROUTE_RE.source, "gi");
    let m: RegExpExecArray | null;
    while ((m = re.exec(file.content)) !== null) {
      const verb = m[1].toUpperCase();
      const isWildcard = verb === "ALL";
      // A wildcard `.all(...)` handles every method; represent it as such so a
      // POST/PUT/DELETE caller is not falsely reported as a method mismatch.
      const methods: HttpMethod[] = isWildcard ? [...HTTP_METHODS] : [verb as HttpMethod];
      const method: HttpMethod = isWildcard ? "GET" : (verb as HttpMethod);
      const pattern = normalizePattern(prefix, m[3]);
      const label = isWildcard ? `ALL ${pattern}` : `${method} ${pattern}`;
      const location = locationOfIndex(file.content, m.index);
      const line = location.line;
      const node = makeNode({
        type: "api-route",
        label,
        provenance: provOf(scan, path, line, line, label, {
          source: file.content,
          startColumn: location.column,
          endColumn: location.column + m[0].length,
          reason: "HTTP route registration call.",
        }),
        meta: {
          method: isWildcard ? "ALL" : method,
          methods: methods.join(","),
          routePattern: pattern,
          publicEntry: pattern.split("/").some((s) => PUBLIC_SEGMENTS.has(s)),
          usesMockData: usesMockData(file.content),
          envRefs: extractEnvRefs(file.content).map((r) => r.name).join(","),
        },
      });
      nodes.push(node);
      routes.push({ node, pattern, method, methods, content: file.content, file: path, line });
      matched = true;
    }

    // Files with client-side calls become callers (may also define routes).
    if (/\bfetch\(|\b[\w$]*\.(get|post|put|patch|delete)\(/.test(file.content) && !matched) {
      callerFiles.push({ file: path, content: file.content });
    }
  }

  // Caller nodes + connections.
  for (const caller of callerFiles) {
    let callerNode: GNode | undefined;
    for (const fetchCall of extractFetchCalls(caller.content)) {
      if (!callerNode) {
        const callerCalls = extractFetchCalls(caller.content);
        callerNode = makeNode({
          type: "component",
          label: caller.file.split("/").pop() ?? caller.file,
          provenance: provOf(scan, caller.file, 1, lineCount(caller.content), caller.file, {
            source: caller.content,
            reason: "File contains client-side request calls.",
          }),
          meta: {
            path: caller.file,
            asyncNoLoadingState: callerCalls.length > 0 && !hasLoadingState(caller.content),
            falseSuccess: callerCalls.some((c) => !c.awaited) && hasSuccessIndicator(caller.content),
            envRefs: extractEnvRefs(caller.content).map((r) => r.name).join(","),
          },
        });
        nodes.push(callerNode);
      }
      const matched = fetchCall.dynamic
        ? undefined
        : routes.find(
            (route) =>
              route.methods.includes(fetchCall.method) && patternMatches(route.pattern, fetchCall.url),
          ) ?? routes.find((route) => patternMatches(route.pattern, fetchCall.url));

      const candidate: ConnectionCandidate = {
        callerExists: true,
        callerTargetDynamic: fetchCall.dynamic,
        callerMethod: fetchCall.method,
        routeExists: !!matched,
        // Use the raw (origin-preserving) target: `fetchCall.url` has its origin
        // stripped, so an absolute external URL would never be detected here.
        routeExternal: !matched && /^https?:\/\//i.test(fetchCall.rawUrl),
        routeMethods: matched ? matched.methods : undefined,
        authRequired: matched
          ? !matched.pattern.split("/").some((s) => PUBLIC_SEGMENTS.has(s))
          : undefined,
        authPresent: matched ? AUTH_SIGNAL.test(matched.content) : undefined,
        validationPresent: matched ? VALIDATION_SIGNAL.test(matched.content) : undefined,
        ownershipExpected: matched ? /:\w+/.test(matched.pattern) : undefined,
        authorizationPresent: matched ? OWNERSHIP_SIGNAL.test(matched.content) : undefined,
        failureHandled: fetchCall.hasErrorHandling,
      };

      connections.push({
        edge: {
          from: callerNode.id,
          to: matched?.node.id ?? null,
          type: "calls",
          provenance: provOf(scan, caller.file, fetchCall.line, fetchCall.line, "fetch", {
            source: caller.content,
            startColumn: fetchCall.column,
            endColumn: fetchCall.column + "fetch".length,
            reason: "Frontend request call expression.",
          }),
        },
        candidate,
      });
    }
  }

  // Persistence edges from routes to tables.
  for (const route of routes) {
    for (const prismaCall of extractPrismaCalls(route.content)) {
      let table = tableByModel.get(prismaCall.model);
      if (!table) {
        table = makeNode({
          type: "table",
          label: prismaCall.model,
          provenance: provOf(scan, route.file, prismaCall.line, prismaCall.line, prismaCall.model, {
            source: route.content,
            startColumn: prismaCall.column,
            endColumn: prismaCall.column + prismaCall.model.length,
            reason: `Inferred table target from prisma.${prismaCall.model} call because no schema definition was scanned.`,
          }),
          evidence: "inferred",
          confidence: "inferred",
          meta: { table: prismaCall.model },
        });
        tableByModel.set(prismaCall.model, table);
        nodes.push(table);
      }
      const provenance = provOf(scan, route.file, prismaCall.line, prismaCall.line, `prisma.${prismaCall.model}`, {
        source: route.content,
        startColumn: prismaCall.column,
        endColumn: prismaCall.column + prismaCall.model.length,
        reason: `Prisma ${prismaCall.write ? "write" : "read"} call to ${prismaCall.model}.`,
      });
      const type = prismaCall.write ? "writes" : "reads";
      edges.push({
        id: buildEdgeId({ from: route.node.id, to: table.id, type, provenance }),
        from: route.node.id,
        to: table.id,
        type,
        status: "structurally-verified",
        evidence: "structural",
        provenance,
        reason: null,
        findings: [],
        meta: {},
      });
    }
  }

  return { scan, nodes, edges, connections };
}
