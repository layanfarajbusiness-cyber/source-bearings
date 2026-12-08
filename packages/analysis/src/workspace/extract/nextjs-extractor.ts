/**
 * Next.js App Router extractor (§3-§4) — turns discovered files into graph
 * nodes/edges/connections deterministically, feeding `runWorkspacePipeline`.
 *
 * App Router routing is convention- and path-based, so path-driven extraction is
 * the correct deterministic approach: `app/**​/page.tsx` is a Page,
 * `app/**​/route.ts` is an API Route whose URL is its folder path, and so on.
 * Method/handler/validation/auth signals are read from source with deterministic
 * regexes (the shared source-signal helpers).
 *
 * This is a *reuse* seam, not a rebuild: `files` is exactly the shape the
 * discovery pipeline already produces (`relativePath` + `content`).
 */
import type { ScanMeta } from "../substrate/graph.types";
import type { GNode } from "../substrate/node.types";
import type { GEdge } from "../substrate/edge.types";
import { buildEdgeId, normalizePath } from "../substrate/ids";
import type { HttpMethod, ConnectionCandidate } from "../engines/connection-verification.types";
import type { WorkspaceInput, RawConnection } from "../pipeline.types";
import {
  Node,
  Project,
  SyntaxKind,
  type CallExpression,
  type SourceFile as TsSourceFile,
} from "ts-morph";
import { createModuleResolver, type ModuleResolver } from "./module-resolution";
import {
  compareRequestToEndpoint,
  expressionShape,
  unknownShape,
  type ContractCheck,
  type ContractShape,
  type WorkspaceEndpointContract,
  type WorkspaceRequestContract,
} from "../contracts/path-contracts";
import { extractReactAstFacts } from "./react-ast-extractor";
import { parseStylesheets } from "./stylesheets";
import { buildStyleIndex } from "../substrate/style.types";
import {
  extractNavigationSignalsFromContent,
  hasPathRewriteMachinery,
  navigationEdgeStatus,
  type NavigationSignal,
} from "./navigation";
import {
  HTTP_METHODS,
  PUBLIC_SEGMENTS,
  AUTH_SIGNAL,
  VALIDATION_SIGNAL,
  OWNERSHIP_SIGNAL,
  lineCount,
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
  methods: HttpMethod[];
  content: string;
  file: string;
  kind: "app-route-handler" | "pages-api-route";
  endpointContract: WorkspaceEndpointContract;
}

interface UiRouteEntry {
  node: GNode;
  pattern: string;
  file: string;
  kind: "app-page" | "app-layout" | "pages-page";
}

interface ServiceEntry {
  node: GNode;
  file: string;
  content: string;
  sourceFile: TsSourceFile;
  exportNames: string[];
}

interface ServiceTraceFacts {
  nodes: GNode[];
  edges: GEdge[];
  serviceReachedByRouteId: Map<string, boolean>;
  persistenceByRouteId: Map<string, boolean>;
}

function routeRootIndex(parts: string[], root: "app" | "pages"): number {
  return parts.findIndex((part) => part === root);
}

function stripExtension(segment: string): string {
  return segment.replace(/\.[cm]?[jt]sx?$/i, "");
}

function normalizeRouteSegment(segment: string): string | null {
  if (!segment || segment.startsWith("@")) {
    return null;
  }
  if (/^\(.*\)$/.test(segment)) {
    return null;
  }
  const intercepted = segment.replace(/^(\(\.\)|\(\.\.\)|\(\.\.\.\))/, "");
  if (/^\[\[\.\.\.(.+)\]\]$/.test(intercepted)) {
    return `:${intercepted.replace(/^\[\[\.\.\.(.+)\]\]$/, "$1")}*`;
  }
  if (/^\[\.\.\.(.+)\]$/.test(intercepted)) {
    return `:${intercepted.replace(/^\[\.\.\.(.+)\]$/, "$1")}*`;
  }
  if (/^\[(.+)\]$/.test(intercepted)) {
    return `:${intercepted.replace(/^\[(.+)\]$/, "$1")}`;
  }
  return intercepted;
}

function canonicalPatternFromSegments(segments: string[]): string {
  const normalized = segments
    .map(normalizeRouteSegment)
    .filter((segment): segment is string => Boolean(segment));
  const pattern = "/" + normalized.join("/");
  return pattern === "/" ? "/" : pattern.replace(/\/$/, "");
}

/**
 * The parallel-route slot a file sits in, if any.
 *
 * `app/feed/@sidebar/page.tsx` serves the same URL as `app/feed/page.tsx` and is
 * a different thing on the screen — the layout renders both, side by side. The
 * slot name therefore has to reach the canonical identity, because without it
 * the two share a key, one silently replaces the other, and the application
 * loses a page. In the fixture that exposed this, the sidebar won and the real
 * feed page vanished.
 */
function parallelSlotOf(segments: readonly string[]): string | undefined {
  const slot = segments.find((segment) => segment.startsWith("@"));
  return slot ? slot.slice(1) : undefined;
}

/**
 * How far up an intercepting route reaches.
 *
 * `(.)` is the same level, `(..)` one above, `(...)` the app root. The marker was
 * being stripped and otherwise ignored, so `app/feed/(..)photo/[id]` came out as
 * `/feed/photo/:id` — a URL nobody can visit. The real address is one level up.
 */
function interceptDepthOf(segments: readonly string[]): number | undefined {
  for (const segment of segments) {
    if (segment.startsWith("(...)")) return Number.POSITIVE_INFINITY;
    if (segment.startsWith("(..)")) return 2;
    if (segment.startsWith("(.)")) return 1;
  }
  return undefined;
}

/**
 * The scope a layout wraps, route groups included.
 *
 * A layout's identity is not its URL. Every layout in a nested chain serves the
 * same URL prefix, and `app/layout.tsx` and `app/(shop)/layout.tsx` both serve
 * `/` — so keyed by URL they collide, and a repository's root layout disappears
 * behind whichever group layout was processed last. What distinguishes them is
 * which directory they wrap, which is also what decides which routes inherit
 * them, so it is framework truth rather than file-position trivia.
 */
function layoutScopeOf(file: string): string {
  const parts = normalizePath(file).split("/");
  const appIndex = routeRootIndex(parts, "app");
  const afterApp = appIndex >= 0 ? parts.slice(appIndex + 1) : parts;
  return afterApp.slice(0, -1).join("/");
}

/** Derives the URL pattern from an App Router file path. */
function appUrlPatternFor(file: string): string {
  const parts = normalizePath(file).split("/");
  const appIndex = routeRootIndex(parts, "app");
  const afterApp = appIndex >= 0 ? parts.slice(appIndex + 1) : parts;
  const routeParts = afterApp.slice(0, -1);

  // An intercepting route's address is above the folder it lives in: `(..)`
  // means one level up. Stripping the marker and leaving the folder where it sat
  // produced a URL the application does not serve.
  const depth = interceptDepthOf(routeParts);
  if (depth === undefined) return canonicalPatternFromSegments(routeParts);

  const markerIndex = routeParts.findIndex((segment) => /^\(\.{1,3}\)/.test(segment));
  // Route groups do not count as levels, so the climb is measured over the
  // segments that actually contribute to the URL.
  const before = routeParts
    .slice(0, markerIndex)
    .filter((segment) => normalizeRouteSegment(segment) !== null);
  const climbed =
    depth === Number.POSITIVE_INFINITY ? [] : before.slice(0, Math.max(0, before.length - (depth - 1)));

  return canonicalPatternFromSegments([...climbed, ...routeParts.slice(markerIndex)]);
}

/** Derives the URL pattern from a Pages Router file path. */
function pagesUrlPatternFor(file: string): string {
  const parts = normalizePath(file).split("/");
  const pagesIndex = routeRootIndex(parts, "pages");
  const afterPages = pagesIndex >= 0 ? parts.slice(pagesIndex + 1) : parts;
  const withoutFile = [...afterPages];
  const leaf = withoutFile.pop();
  if (leaf) {
    const stem = stripExtension(leaf);
    if (stem !== "index") {
      withoutFile.push(stem);
    }
  }
  return canonicalPatternFromSegments(withoutFile);
}

function humanizeRoute(pattern: string, methods: HttpMethod[]): string {
  return `${methods[0] ?? "GET"} ${pattern}`;
}

function extractRouteMethods(content: string): HttpMethod[] {
  const methods = new Set<HttpMethod>();
  const fnRe = /export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g;
  const constRe = /export\s+const\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s*=/g;
  for (const re of [fnRe, constRe]) {
    let match: RegExpExecArray | null;
    while ((match = re.exec(content)) !== null) {
      methods.add(match[1] as HttpMethod);
    }
  }
  return HTTP_METHODS.filter((method) => methods.has(method));
}

function extractPagesApiMethods(content: string): HttpMethod[] {
  const methods = new Set<HttpMethod>();
  const methodCompareRe = /\b(?:req|request)\.method\s*(?:===?|!==?)\s*["'](GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)["']/gi;
  const methodSwitchRe = /\bcase\s*["'](GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)["']\s*:/gi;
  for (const re of [methodCompareRe, methodSwitchRe]) {
    let match: RegExpExecArray | null;
    while ((match = re.exec(content)) !== null) {
      methods.add(match[1].toUpperCase() as HttpMethod);
    }
  }
  return methods.size > 0 ? HTTP_METHODS.filter((method) => methods.has(method)) : HTTP_METHODS;
}

function contractPathParameters(pattern: string): ContractShape | null {
  const params = pattern
    .split("/")
    .filter((segment) => segment.startsWith(":"))
    .map((segment) => segment.replace(/^:/, "").replace(/\*$/, ""));
  if (params.length === 0) {
    return null;
  }
  return {
    kind: "object",
    expression: pattern,
    fields: params.map((name) => ({
      name,
      required: true,
      type: "string",
      sourceRange: null,
    })),
    sourceRange: null,
    confidence: "certain",
    reason: "Dynamic route segment names were normalized from the canonical route pattern.",
  };
}

function hasJsonResponse(content: string): boolean {
  return /\b(?:Response|NextResponse)\.json\s*\(|\bres\.json\s*\(/.test(content);
}

function makeEndpointContract(input: {
  scan: ScanMeta;
  routeNode: GNode;
  pattern: string;
  methods: HttpMethod[];
  content: string;
  file: string;
}): WorkspaceEndpointContract {
  const routeRange = input.routeNode.provenance;
  const validationPresent = VALIDATION_SIGNAL.test(input.content);
  return {
    id: `endpoint-contract:${input.routeNode.id}`,
    endpointBlockId: input.routeNode.id,
    protocol: "http",
    methods: input.methods,
    canonicalPath: input.pattern,
    pathParameters: contractPathParameters(input.pattern),
    queryParameters: null,
    headers: null,
    input: validationPresent
      ? expressionShape({
          expression: "validated request input",
          sourceRange: routeRange,
          reason: "Endpoint parses or validates untrusted request input.",
        })
      : unknownShape("Endpoint request input shape could not be proven.", routeRange),
    output: hasJsonResponse(input.content)
      ? expressionShape({
          expression: "json response",
          sourceRange: routeRange,
          reason: "Endpoint returns a JSON response.",
        })
      : unknownShape("Endpoint response shape could not be proven.", routeRange),
    validationBlockIds: validationPresent ? [input.routeNode.id] : [],
    sourceRange: routeRange,
    confidence: "certain",
  };
}

function requestTargetKind(fetchCall: ReturnType<typeof extractFetchCalls>[number]): WorkspaceRequestContract["targetKind"] {
  if (fetchCall.dynamic) {
    return "dynamic";
  }
  if (/^https?:\/\//i.test(fetchCall.rawUrl)) {
    return "external";
  }
  if (fetchCall.url.startsWith("/")) {
    return "local";
  }
  return "unknown";
}

function requestBodyShape(
  fetchCall: ReturnType<typeof extractFetchCalls>[number],
  provenance: GEdge["provenance"],
): ContractShape | null {
  if (!fetchCall.bodyExpression) {
    return null;
  }
  return expressionShape({
    expression: fetchCall.bodyExpression,
    sourceRange: provenance,
    reason: "Request body expression was extracted from the request call or helper invocation.",
  });
}

function requestHeadersShape(
  fetchCall: ReturnType<typeof extractFetchCalls>[number],
  provenance: GEdge["provenance"],
): ContractShape | null {
  if (!fetchCall.headersExpression) {
    return null;
  }
  return expressionShape({
    expression: fetchCall.headersExpression,
    sourceRange: provenance,
    reason: "Request headers expression was extracted from the request call or helper invocation.",
  });
}

function requestResponseShape(
  fetchCall: ReturnType<typeof extractFetchCalls>[number],
  provenance: GEdge["provenance"],
): ContractShape | null {
  if (!fetchCall.responseConsumption) {
    return null;
  }
  return expressionShape({
    expression: fetchCall.responseConsumption,
    sourceRange: provenance,
    reason: "Response consumption was observed near the request call.",
  });
}

function makeRequestContract(input: {
  callerBlockId: string;
  fetchCall: ReturnType<typeof extractFetchCalls>[number];
  provenance: GEdge["provenance"];
  edgeId: string;
}): WorkspaceRequestContract {
  const targetKind = requestTargetKind(input.fetchCall);
  return {
    id: `request-contract:${input.edgeId}`,
    protocol: "http",
    callerBlockId: input.callerBlockId,
    method: input.fetchCall.method,
    rawTarget: input.fetchCall.rawUrl,
    canonicalTarget: targetKind === "local" ? input.fetchCall.url : null,
    targetKind,
    pathParameters: contractPathParameters(input.fetchCall.url),
    queryParameters: null,
    headers: requestHeadersShape(input.fetchCall, input.provenance),
    body: requestBodyShape(input.fetchCall, input.provenance),
    expectedResponse: requestResponseShape(input.fetchCall, input.provenance),
    declarationRange: input.provenance,
    confidence: input.fetchCall.dynamic ? "inferred" : "certain",
    evidenceIds: [`ev:${input.edgeId}:request-contract`],
    limitations: input.fetchCall.dynamic
      ? ["Dynamic request target preserved as unknown; no hard broken finding is emitted from it."]
      : [],
  };
}

function checkResult(checks: ContractCheck[], field: ContractCheck["field"]): ContractCheck["result"] | undefined {
  return checks.find((check) => check.field === field)?.result;
}

function isAnalyzableTsFile(file: string): boolean {
  return /\.[cm]?[jt]sx?$/.test(file);
}

function isServiceLikePath(file: string): boolean {
  const normalized = `/${normalizePath(file).toLowerCase()}`;
  return (
    /\/services?\//.test(normalized) ||
    /\/repositories?\//.test(normalized) ||
    /\/data-access\//.test(normalized) ||
    /\/server\//.test(normalized) ||
    /\/lib\/(services?|repositories?|db)\//.test(normalized) ||
    /(?:service|repository|repo)\.[cm]?[jt]s$/.test(normalized)
  );
}

function createTsSourceFiles(files: SourceFile[]): Map<string, TsSourceFile> {
  const project = new Project({
    useInMemoryFileSystem: true,
    compilerOptions: {
      allowJs: true,
      jsx: 1,
      skipLibCheck: true,
    },
  });
  const parsed = new Map<string, TsSourceFile>();
  for (const file of files) {
    const normalized = normalizePath(file.path);
    if (isAnalyzableTsFile(normalized)) {
      parsed.set(normalized, project.createSourceFile(normalized, file.content, { overwrite: true }));
    }
  }
  return parsed;
}

function fileContent(files: SourceFile[], file: string): string {
  return files.find((candidate) => normalizePath(candidate.path) === normalizePath(file))?.content ?? "";
}

function tsNodeProvenance(input: {
  scan: ScanMeta;
  file: string;
  content: string;
  sourceFile: TsSourceFile;
  node: Node;
  symbol: string;
  reason: string;
}) {
  const start = input.node.getStart();
  const end = input.node.getEnd();
  const startLoc = input.sourceFile.getLineAndColumnAtPos(start);
  const endLoc = input.sourceFile.getLineAndColumnAtPos(end);
  return provOf(input.scan, input.file, startLoc.line, endLoc.line, input.symbol, {
    source: input.content,
    startColumn: startLoc.column,
    endColumn: endLoc.column,
    producer: "manifest-nextjs-service-tracer",
    producerVersion: "service-trace-v1",
    reason: input.reason,
  });
}

/**
 * One resolver per file list, built once.
 *
 * Construction builds a path set and an alias table; doing that per import
 * turns a linear pass over the repository into a quadratic one.
 */
const RESOLVERS = new WeakMap<SourceFile[], ModuleResolver>();

function resolverFor(files: SourceFile[]): ModuleResolver {
  const existing = RESOLVERS.get(files);
  if (existing) return existing;

  const created = createModuleResolver(files);
  RESOLVERS.set(files, created);
  return created;
}

/**
 * The file a specifier names, or nothing.
 *
 * This used to guess at `@/`, trying three roots it might mean, and refused
 * every other alias. A repository declaring `@ui/*` or `~/*` in its tsconfig
 * therefore had those imports resolve to nothing at all. It now goes through
 * the shared resolver, which reads every `tsconfig.json` in the snapshot.
 */
function resolveModulePath(fromFile: string, specifier: string, files: SourceFile[]): string | null {
  const resolved = resolverFor(files).resolveModule(fromFile, specifier);
  return resolved.kind === "RESOLVED" ? resolved.path : null;
}

function exportedNamesForFunction(name: string, isDefault: boolean): string[] {
  return isDefault ? [name, "default"] : [name];
}

function collectServiceEntries(input: {
  scan: ScanMeta;
  files: SourceFile[];
  parsed: Map<string, TsSourceFile>;
}): ServiceEntry[] {
  const entries: ServiceEntry[] = [];
  for (const [file, sourceFile] of input.parsed) {
    if (!isServiceLikePath(file)) {
      continue;
    }
    const content = fileContent(input.files, file);

    for (const fn of sourceFile.getFunctions()) {
      const name = fn.getName();
      if (!name || (!fn.isExported() && !fn.isDefaultExport())) {
        continue;
      }
      const node = makeNode({
        type: "service",
        label: name,
        provenance: tsNodeProvenance({
          scan: input.scan,
          file,
          content,
          sourceFile,
          node: fn,
          symbol: name,
          reason: "Exported service/repository function in a service-like module.",
        }),
        meta: {
          symbol: name,
          path: file,
          serviceKind: /repositor|repo/.test(file.toLowerCase()) ? "repository" : "service",
        },
      });
      entries.push({
        node,
        file,
        content,
        sourceFile,
        exportNames: exportedNamesForFunction(name, fn.isDefaultExport()),
      });
    }

    for (const variable of sourceFile.getVariableDeclarations()) {
      const statement = variable.getVariableStatement();
      if (!statement?.isExported()) {
        continue;
      }
      const initializer = variable.getInitializer();
      if (!initializer || (!Node.isArrowFunction(initializer) && !Node.isFunctionExpression(initializer))) {
        continue;
      }
      const name = variable.getName();
      const node = makeNode({
        type: "service",
        label: name,
        provenance: tsNodeProvenance({
          scan: input.scan,
          file,
          content,
          sourceFile,
          node: variable,
          symbol: name,
          reason: "Exported service/repository function variable in a service-like module.",
        }),
        meta: {
          symbol: name,
          path: file,
          serviceKind: /repositor|repo/.test(file.toLowerCase()) ? "repository" : "service",
        },
      });
      entries.push({ node, file, content, sourceFile, exportNames: [name] });
    }
  }
  return entries;
}

function serviceIndex(entries: ServiceEntry[]): Map<string, Map<string, ServiceEntry>> {
  const byFileAndExport = new Map<string, Map<string, ServiceEntry>>();
  for (const entry of entries) {
    const exportMap = byFileAndExport.get(entry.file) ?? new Map<string, ServiceEntry>();
    exportMap.set(entry.node.label, entry);
    for (const exportName of entry.exportNames) {
      exportMap.set(exportName, entry);
    }
    byFileAndExport.set(entry.file, exportMap);
  }
  return byFileAndExport;
}

function calledImportedServices(input: {
  sourceFile: TsSourceFile;
  sourcePath: string;
  files: SourceFile[];
  servicesByFileAndExport: Map<string, Map<string, ServiceEntry>>;
}): Array<{ call: CallExpression; service: ServiceEntry; localName: string }> {
  const imports = new Map<string, ServiceEntry>();
  for (const declaration of input.sourceFile.getImportDeclarations()) {
    const targetFile = resolveModulePath(input.sourcePath, declaration.getModuleSpecifierValue(), input.files);
    if (!targetFile) {
      continue;
    }
    const exports = input.servicesByFileAndExport.get(targetFile);
    if (!exports) {
      continue;
    }
    const defaultImport = declaration.getDefaultImport();
    if (defaultImport) {
      const service = exports.get("default") ?? exports.get(defaultImport.getText());
      if (service) {
        imports.set(defaultImport.getText(), service);
      }
    }
    for (const named of declaration.getNamedImports()) {
      const localName = named.getAliasNode()?.getText() ?? named.getName();
      const service = exports.get(named.getName());
      if (service) {
        imports.set(localName, service);
      }
    }
  }

  const calls: Array<{ call: CallExpression; service: ServiceEntry; localName: string }> = [];
  for (const call of input.sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const expression = call.getExpression();
    if (Node.isIdentifier(expression)) {
      const service = imports.get(expression.getText());
      if (service) {
        calls.push({ call, service, localName: expression.getText() });
      }
    }
    if (Node.isPropertyAccessExpression(expression)) {
      const owner = expression.getExpression();
      if (Node.isIdentifier(owner)) {
        const service = imports.get(owner.getText());
        if (service) {
          calls.push({ call, service, localName: expression.getText() });
        }
      }
    }
  }
  return calls;
}

function structuralEdge(input: {
  from: GNode;
  to: GNode;
  type: GEdge["type"];
  provenance: GEdge["provenance"];
  reason: string;
  resolver: string;
  meta?: Record<string, string | number | boolean>;
  attributes?: Record<string, unknown>;
}): GEdge {
  return {
    id: buildEdgeId({ from: input.from.id, to: input.to.id, type: input.type, provenance: input.provenance }),
    from: input.from.id,
    to: input.to.id,
    type: input.type,
    status: "structurally-verified",
    evidence: "structural",
    provenance: input.provenance,
    sourceRange: input.provenance,
    targetRange: input.to.provenance,
    evidenceIds: [`ev:${buildEdgeId({ from: input.from.id, to: input.to.id, type: input.type, provenance: input.provenance })}`],
    reason: input.reason,
    candidateTargetIds: [input.to.id],
    resolutionPath: [
      {
        resolver: input.resolver,
        status: "resolved",
        reason: input.reason,
        targetId: input.to.id,
      },
    ],
    attributes: input.attributes,
    findings: [],
    meta: input.meta ?? {},
  };
}

function extractServiceDataFacts(input: {
  scan: ScanMeta;
  files: SourceFile[];
  routes: RouteEntry[];
  tableByModel: Map<string, GNode>;
}): ServiceTraceFacts {
  const parsed = createTsSourceFiles(input.files);
  const services = collectServiceEntries({ scan: input.scan, files: input.files, parsed });
  const servicesByFileAndExport = serviceIndex(services);
  const nodes = [...services.map((entry) => entry.node)];
  const edges: GEdge[] = [];
  const serviceReachedByRouteId = new Map<string, boolean>();
  const persistenceByRouteId = new Map<string, boolean>();
  const routesById = new Map(input.routes.map((route) => [route.node.id, route]));
  const serviceCallersByServiceId = new Map<string, Set<string>>();

  const addServiceCallEdges = (source: { node: GNode; file: string; content: string }): void => {
    const sourceFile = parsed.get(source.file);
    if (!sourceFile) {
      return;
    }
    for (const resolved of calledImportedServices({
      sourceFile,
      sourcePath: source.file,
      files: input.files,
      servicesByFileAndExport,
    })) {
      const provenance = tsNodeProvenance({
        scan: input.scan,
        file: source.file,
        content: source.content,
        sourceFile,
        node: resolved.call,
        symbol: resolved.localName,
        reason: "Call expression resolves through an imported service/repository symbol.",
      });
      edges.push(
        structuralEdge({
          from: source.node,
          to: resolved.service.node,
          type: "calls",
          provenance,
          reason: `Resolved call to imported service ${resolved.service.node.label}.`,
          resolver: "service-symbol-call-tracer",
          meta: {
            calleeSymbol: resolved.service.node.label,
            calleeFile: resolved.service.file,
          },
        }),
      );
      if (routesById.has(source.node.id)) {
        serviceReachedByRouteId.set(source.node.id, true);
      }
      const callers = serviceCallersByServiceId.get(resolved.service.node.id) ?? new Set<string>();
      callers.add(source.node.id);
      serviceCallersByServiceId.set(resolved.service.node.id, callers);
    }
  };

  for (const route of input.routes) {
    addServiceCallEdges({ node: route.node, file: route.file, content: route.content });
  }
  for (const service of services) {
    addServiceCallEdges({ node: service.node, file: service.file, content: service.content });
  }

  for (const service of services) {
    const callers = serviceCallersByServiceId.get(service.node.id) ?? new Set<string>();
    for (const prismaCall of extractPrismaCalls(service.content)) {
      let table = input.tableByModel.get(prismaCall.model);
      if (!table) {
        table = makeNode({
          type: "table",
          label: prismaCall.model,
          provenance: provOf(input.scan, service.file, prismaCall.line, prismaCall.line, prismaCall.model, {
            source: service.content,
            startColumn: prismaCall.column,
            endColumn: prismaCall.column + prismaCall.model.length,
            reason: `Inferred table target from prisma.${prismaCall.model} call because no schema definition was scanned.`,
          }),
          evidence: "inferred",
          confidence: "inferred",
          meta: { table: prismaCall.model },
        });
        input.tableByModel.set(prismaCall.model, table);
        nodes.push(table);
      }
      const provenance = provOf(input.scan, service.file, prismaCall.line, prismaCall.line, `prisma.${prismaCall.model}`, {
        source: service.content,
        startColumn: prismaCall.column,
        endColumn: prismaCall.column + prismaCall.model.length,
        reason: `Prisma ${prismaCall.write ? "write" : "read"} call reached through service ${service.node.label}.`,
      });
      edges.push(
        structuralEdge({
          from: service.node,
          to: table,
          type: prismaCall.write ? "writes" : "reads",
          provenance,
          reason: `Service ${service.node.label} ${prismaCall.write ? "writes" : "reads"} Prisma model ${prismaCall.model}.`,
          resolver: "service-prisma-data-tracer",
          meta: {
            operation: prismaCall.write ? "write" : "read",
            table: prismaCall.model,
          },
        }),
      );
      for (const callerId of callers) {
        if (routesById.has(callerId)) {
          persistenceByRouteId.set(callerId, true);
        }
      }
    }
  }

  return { nodes, edges, serviceReachedByRouteId, persistenceByRouteId };
}

/**
 * Redirect signals declared by a route handler or server action. Only redirects
 * are read here: a route handler has no JSX, so a link is not something it can
 * declare, and its `fetch` calls are already covered by the request extractor.
 */
function serverRedirectSignals(content: string): NavigationSignal[] {
  if (!/\bredirect\b/.test(content)) {
    return [];
  }
  return extractNavigationSignalsFromContent(content).filter(
    (signal) => signal.kind === "redirect" && signal.targetKind !== "non-navigational",
  );
}

/** The page a navigation target resolves to; longest literal pattern wins. */
function pageForNavigationTarget(
  target: string,
  pageTargets: Array<{ node: GNode; pattern: string }>,
): GNode | null {
  const matches = pageTargets.filter((page) => patternMatches(page.pattern, target));
  if (matches.length === 0) {
    return null;
  }
  const literalSegments = (pattern: string): number =>
    pattern.split("/").filter((segment) => segment.length > 0 && !segment.startsWith(":")).length;
  return [...matches].sort(
    (a, b) =>
      literalSegments(b.pattern) - literalSegments(a.pattern) ||
      b.pattern.length - a.pattern.length ||
      a.pattern.localeCompare(b.pattern),
  )[0].node;
}

function partsFor(file: string): string[] {
  return normalizePath(file).split("/");
}

function hasRouteRoot(file: string, root: "app" | "pages"): boolean {
  return routeRootIndex(partsFor(file), root) >= 0;
}

function fileName(file: string): string {
  const parts = partsFor(file);
  return parts[parts.length - 1] ?? "";
}

function isAppRouteHandlerFile(file: string): boolean {
  return hasRouteRoot(file, "app") && /^route\.[jt]s$/i.test(fileName(file));
}

function isAppPageFile(file: string): boolean {
  return hasRouteRoot(file, "app") && /^page\.[jt]sx?$/i.test(fileName(file));
}

function isAppLayoutFile(file: string): boolean {
  return hasRouteRoot(file, "app") && /^layout\.[jt]sx?$/i.test(fileName(file));
}

/**
 * The App Router state conventions.
 *
 * `loading`, `error`, `not-found` and `global-error` are not ordinary
 * components: the framework renders each one in place of the segment in a
 * specific, documented situation. That makes the file's existence at that path
 * evidence of a user-visible state, which no amount of reading a component name
 * would give us.
 *
 * Nothing beyond the convention is claimed. The file proves the state exists
 * and can be reached; it does not prove when, how often, or what the user sees
 * in it.
 */
const APP_STATE_FILES: Readonly<Record<string, 'LOADING' | 'ERROR' | 'NOT_FOUND'>> = {
  loading: 'LOADING',
  error: 'ERROR',
  'global-error': 'ERROR',
  'not-found': 'NOT_FOUND',
};

function appStateFor(file: string): { state: 'LOADING' | 'ERROR' | 'NOT_FOUND'; convention: string } | undefined {
  if (!hasRouteRoot(file, "app")) return undefined;
  const leaf = fileName(file);
  const match = /^([a-z-]+)\.[jt]sx?$/i.exec(leaf);
  const convention = match?.[1]?.toLowerCase();
  if (!convention) return undefined;
  const state = APP_STATE_FILES[convention];
  return state ? { state, convention } : undefined;
}

function isPagesFile(file: string): boolean {
  const parts = partsFor(file);
  const pagesIndex = routeRootIndex(parts, "pages");
  if (pagesIndex < 0) return false;
  const leaf = fileName(file);
  if (!/\.[jt]sx?$/i.test(leaf)) return false;
  return !/^_(app|document|error)\.[jt]sx?$/i.test(leaf);
}

function isPagesApiFile(file: string): boolean {
  const parts = partsFor(file);
  const pagesIndex = routeRootIndex(parts, "pages");
  return pagesIndex >= 0 && parts[pagesIndex + 1] === "api" && isPagesFile(file);
}

function isPagesPageFile(file: string): boolean {
  return isPagesFile(file) && !isPagesApiFile(file);
}

function nearestLayoutForPage(
  pageFile: string,
  layouts: UiRouteEntry[],
): UiRouteEntry | undefined {
  const pageParts = partsFor(pageFile);
  return [...layouts]
    .filter((layout) => {
      const layoutParts = partsFor(layout.file);
      layoutParts.pop();
      return layoutParts.every((part, index) => pageParts[index] === part);
    })
    .sort((a, b) => partsFor(b.file).length - partsFor(a.file).length)[0];
}

/** True when the repo looks like a supported Next.js project. */
export function looksLikeNextApp(files: SourceFile[]): boolean {
  return files.some(
    (file) => {
      const path = normalizePath(file.path);
      return isAppRouteHandlerFile(path) || isAppPageFile(path) || isAppLayoutFile(path) || isPagesFile(path);
    },
  );
}

export function extractNextApp(input: {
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
  const pages: Array<{ node: GNode; content: string; file: string; pattern: string }> = [];
  const layouts: UiRouteEntry[] = [];
  const useServerFiles: Array<{ path: string; content: string; end: number }> = [];
  const pageByFile = new Map<string, GNode>();
  const tableByModel = new Map<string, GNode>();

  for (const file of files) {
    const path = normalizePath(file.path);
    const end = lineCount(file.content);

    if (isAppRouteHandlerFile(path)) {
      const methods = extractRouteMethods(file.content);
      const pattern = appUrlPatternFor(path);
      const effectiveMethods: HttpMethod[] = methods.length ? methods : ["GET"];
      const node = makeNode({
        type: "api-route",
        label: humanizeRoute(pattern, effectiveMethods),
        provenance: provOf(scan, path, 1, end, humanizeRoute(pattern, methods), {
          source: file.content,
          reason: "Next.js App Router route handler file convention.",
        }),
        meta: {
          method: methods[0] ?? "GET",
          methods: methods.join(","),
          routePattern: pattern,
          publicEntry: pattern.split("/").some((s) => PUBLIC_SEGMENTS.has(s)),
          usesMockData: usesMockData(file.content),
          envRefs: extractEnvRefs(file.content).map((r) => r.name).join(","),
        },
      });
      nodes.push(node);
      routes.push({
        node,
        pattern,
        methods: effectiveMethods,
        content: file.content,
        file: path,
        kind: "app-route-handler",
        endpointContract: makeEndpointContract({
          scan,
          routeNode: node,
          pattern,
          methods: effectiveMethods,
          content: file.content,
          file: path,
        }),
      });
      continue;
    }

    if (isPagesApiFile(path)) {
      const methods = extractPagesApiMethods(file.content);
      const pattern = pagesUrlPatternFor(path);
      const node = makeNode({
        type: "api-route",
        label: humanizeRoute(pattern, methods),
        provenance: provOf(scan, path, 1, end, humanizeRoute(pattern, methods), {
          source: file.content,
          reason: "Next.js Pages Router API route file convention.",
        }),
        meta: {
          method: methods[0] ?? "GET",
          methods: methods.join(","),
          routePattern: pattern,
          routeKind: "pages-api-route",
          publicEntry: pattern.split("/").some((s) => PUBLIC_SEGMENTS.has(s)),
          usesMockData: usesMockData(file.content),
          envRefs: extractEnvRefs(file.content).map((r) => r.name).join(","),
        },
      });
      nodes.push(node);
      routes.push({
        node,
        pattern,
        methods,
        content: file.content,
        file: path,
        kind: "pages-api-route",
        endpointContract: makeEndpointContract({
          scan,
          routeNode: node,
          pattern,
          methods,
          content: file.content,
          file: path,
        }),
      });
      continue;
    }

    if (isAppPageFile(path) || isPagesPageFile(path)) {
      const pattern = isAppPageFile(path) ? appUrlPatternFor(path) : pagesUrlPatternFor(path);
      const calls = extractFetchCalls(file.content);
      const node = makeNode({
        type: "page",
        label: pattern === "/" ? "Home" : pattern,
        provenance: provOf(scan, path, 1, end, pattern, {
          source: file.content,
          reason: isAppPageFile(path)
            ? "Next.js App Router page file convention."
            : "Next.js Pages Router page file convention.",
        }),
        meta: {
          path: pattern,
          // A page is a navigable entry point, so it carries the same
          // `routePattern` an API route does. Without it the route index skips
          // every page, and the journey graph has nothing to draw between.
          routePattern: pattern,
          routeKind: isAppPageFile(path) ? "app-page" : "pages-page",
          // The framework facts that make two files at one URL two different
          // things. Without them a parallel slot and the page beside it share a
          // canonical key, and one of them disappears.
          ...(parallelSlotOf(normalizePath(path).split("/")) !== undefined
            ? { parallelSlot: parallelSlotOf(normalizePath(path).split("/"))! }
            : {}),
          ...(interceptDepthOf(normalizePath(path).split("/")) !== undefined
            ? { intercepting: true }
            : {}),
          asyncNoLoadingState: calls.length > 0 && !hasLoadingState(file.content),
          falseSuccess: calls.some((c) => !c.awaited) && hasSuccessIndicator(file.content),
          usesMockData: usesMockData(file.content),
          envRefs: extractEnvRefs(file.content).map((r) => r.name).join(","),
        },
      });
      nodes.push(node);
      pages.push({ node, content: file.content, file: path, pattern });
      pageByFile.set(path, node);
      continue;
    }

    if (isAppLayoutFile(path)) {
      const pattern = appUrlPatternFor(path);
      const node = makeNode({
        type: "layout",
        label: pattern === "/" ? "Root layout" : `${pattern} layout`,
        provenance: provOf(scan, path, 1, end, pattern, {
          source: file.content,
          reason: "Next.js App Router layout file convention.",
        }),
        meta: {
          path: pattern,
          routeKind: "app-layout",
          // Which directory this layout wraps. Every layout in a nested chain
          // serves the same URL, so the URL alone cannot tell them apart — keyed
          // by it, `app/layout.tsx` and `app/(shop)/layout.tsx` collide and a
          // repository's root layout vanishes behind the group layout.
          layoutScope: layoutScopeOf(path),
          envRefs: extractEnvRefs(file.content).map((r) => r.name).join(","),
        },
      });
      nodes.push(node);
      layouts.push({ node, pattern, file: path, kind: "app-layout" });
      continue;
    }

    const appState = appStateFor(path);
    if (appState) {
      const pattern = appUrlPatternFor(path);
      nodes.push(
        makeNode({
          type: "component",
          label: `${pattern} ${appState.state.toLowerCase().replace(/_/g, " ")} state`,
          // The symbol doubles as the readable identity downstream, so it is
          // written the way a person would say it rather than as a key.
          provenance: provOf(scan, path, 1, end, `${appState.state.toLowerCase().replace(/_/g, " ")} state for ${pattern}`, {
            source: file.content,
            reason: `Next.js App Router ${appState.convention} file convention declares a ${appState.state.toLowerCase().replace(/_/g, " ")} state for this route segment.`,
          }),
          meta: {
            path: pattern,
            routePattern: pattern,
            routeKind: "app-state",
            uiState: appState.state,
            stateConvention: appState.convention,
          },
        }),
      );
      continue;
    }

    if (/^["']use server["']/m.test(file.content)) {
      // Noted, not yet emitted. The React extractor reads these files too and
      // produces a node per exported action, which is the real subject. Emitting
      // a file-level one unconditionally produced a second, phantom server
      // action per file — named after the directive, so the interface listed
      // "Use server" beside the actual action as though the application had two.
      // It is only worth having where nothing else found an action in the file.
      useServerFiles.push({ path, content: file.content, end });
    }
  }

  for (const page of pages) {
    const layout = nearestLayoutForPage(page.file, layouts);
    if (!layout) {
      continue;
    }
    const provenance = provOf(scan, page.file, 1, 1, `${layout.pattern}->${page.node.label}`, {
      source: page.content,
      reason: "Nearest App Router layout owns this page by framework routing convention.",
    });
    for (const type of ["contains", "renders"] as const) {
      edges.push({
        id: buildEdgeId({ from: layout.node.id, to: page.node.id, type, provenance }),
        from: layout.node.id,
        to: page.node.id,
        type,
        status: "structurally-verified",
        evidence: "structural",
        provenance,
        reason: `Next.js layout ${type === "contains" ? "contains" : "renders"} page by route hierarchy.`,
        findings: [],
        meta: { containmentType: "framework" },
      });
    }
  }

  // Stylesheets are parsed once and shared: the React extractor resolves each
  // applied class token against them, which is what ties a component to its CSS.
  const parsedStylesheets = parseStylesheets({ scan, files });
  const pageTargets = pages.map((page) => ({ node: page.node, pattern: page.pattern }));

  const reactFacts = extractReactAstFacts({
    scan,
    files,
    pageByFile,
    routes: routes.map((route) => ({ node: route.node, pattern: route.pattern })),
    pages: pageTargets,
    stylesheets: parsedStylesheets,
  });
  nodes.push(...reactFacts.nodes);
  edges.push(...reactFacts.edges);

  // The fallback described above: a file that declares `use server` and whose
  // individual actions nothing managed to read. One node saying "this file holds
  // server-side actions Procli could not enumerate" is honest; it is the silent
  // alternative — a file full of actions represented by nothing — that is not.
  const filesWithKnownActions = new Set(
    reactFacts.nodes
      .filter((node) => node.type === "server-action")
      .map((node) => normalizePath(node.provenance.file)),
  );

  for (const candidate of useServerFiles) {
    if (filesWithKnownActions.has(normalizePath(candidate.path))) continue;

    nodes.push(
      makeNode({
        type: "server-action",
        label: `server actions in ${candidate.path.split("/").pop()}`,
        provenance: provOf(scan, candidate.path, 1, candidate.end, candidate.path, {
          source: candidate.content,
          reason:
            "File declares server actions with the use server directive, and the individual actions could not be read from it.",
        }),
        meta: { path: candidate.path, actionsNotEnumerated: true },
      }),
    );
  }

  // Server-side redirects: a route handler or server action that answers with a
  // redirect moves the user to another page, which is a journey step even though
  // no JSX declares it.
  // Decided once for the whole snapshot: whether an unmatched static path is a
  // broken reference or something Procli genuinely cannot follow.
  const rewriteCapable = hasPathRewriteMachinery(input.files);

  const redirectSources: Array<{ node: GNode; file: string; content: string }> = [
    ...routes.map((route) => ({ node: route.node, file: route.file, content: route.content })),
  ];
  for (const source of redirectSources) {
    for (const signal of serverRedirectSignals(source.content)) {
      const target = signal.target ? pageForNavigationTarget(signal.target, pageTargets) : null;
      const provenance = provOf(scan, source.file, signal.line, signal.line, signal.target ?? signal.rawTarget, {
        source: source.content,
        startColumn: signal.column,
        endColumn: signal.column + Math.max(1, signal.rawTarget.length),
        producer: "manifest-navigation-extractor",
        producerVersion: "navigation-v1",
        reason: signal.reason,
      });
      const status: GEdge["status"] = navigationEdgeStatus({
        targetKind: signal.targetKind,
        rawTarget: signal.rawTarget,
        resolved: Boolean(target),
        rewriteCapable,
      });
      const id = buildEdgeId({ from: source.node.id, to: target?.id ?? null, type: "redirects-to", provenance });
      edges.push({
        id,
        from: source.node.id,
        to: target?.id ?? null,
        type: "redirects-to",
        status,
        evidence: target ? "structural" : "inferred",
        provenance,
        directness: "direct",
        sourceRange: provenance,
        targetRange: target?.provenance ?? null,
        evidenceIds: [`ev:${id}`],
        reason: target
          ? `${signal.reason} It resolves to the page that serves ${signal.target}.`
          : signal.targetKind === "local"
            ? rewriteCapable
              ? `${signal.reason} No page in the snapshot serves that path. This repository has middleware or configured rewrites, either of which could serve it, so the destination cannot be resolved either way.`
              : `${signal.reason} No page in the snapshot serves that path, and nothing in this repository rewrites paths, so the reference leads nowhere.`
            : signal.reason,
        candidateTargetIds: target ? [target.id] : [],
        resolutionPath: [
          {
            resolver: "navigation-target-resolver",
            status: status === "structurally-verified" ? "resolved" : status,
            reason: signal.reason,
            targetId: target?.id,
            evidenceId: `ev:${id}`,
          },
        ],
        findings: [],
        meta: {
          navigationKind: "redirect",
          navigationTrigger: signal.trigger,
          navigationTargetKind: signal.targetKind,
          rawNavigationTarget: signal.rawTarget,
          ...(signal.target ? { navigationTarget: signal.target } : {}),
        },
      });
    }
  }

  const serviceFacts = extractServiceDataFacts({
    scan,
    files,
    routes,
    tableByModel,
  });
  nodes.push(...serviceFacts.nodes);
  edges.push(...serviceFacts.edges);

  for (const page of pages) {
    for (const fetchCall of extractFetchCalls(page.content)) {
      const matched = fetchCall.dynamic
        ? undefined
        : routes.find((route) => patternMatches(route.pattern, fetchCall.url));
      const provenance = provOf(scan, page.file, fetchCall.line, fetchCall.line, fetchCall.helperName ?? "request", {
        source: page.content,
        startColumn: fetchCall.column,
        endColumn: fetchCall.column + (fetchCall.helperName ?? "fetch").length,
        reason: fetchCall.helperName
          ? `Request helper invocation ${fetchCall.helperName} declares a frontend request.`
          : "Frontend request call expression.",
      });
      const edgeId = buildEdgeId({
        from: page.node.id,
        to: matched?.node.id ?? null,
        type: "calls",
        provenance,
      });
      const requestContract = makeRequestContract({
        callerBlockId: page.node.id,
        fetchCall,
        provenance,
        edgeId,
      });
      const endpointContract = matched?.endpointContract ?? null;
      const contractChecks = compareRequestToEndpoint({
        request: requestContract,
        endpoint: endpointContract,
        errorHandled: fetchCall.hasErrorHandling,
      });
      const bodyCheck = checkResult(contractChecks, "body");
      const responseCheck = checkResult(contractChecks, "response");
      const pathCheck = checkResult(contractChecks, "path");
      const methodCheck = checkResult(contractChecks, "method");
      const resolutionStatus =
        requestContract.targetKind === "external"
          ? "external"
          : pathCheck === "fail" || methodCheck === "fail"
            ? "broken"
            : matched
              ? "resolved"
              : requestContract.targetKind === "dynamic"
                ? "unknown"
                : "unknown";

      const candidate: ConnectionCandidate = {
        callerExists: true,
        callerTargetDynamic: fetchCall.dynamic,
        callerMethod: fetchCall.method,
        routeExists: !!matched,
        routeExternal: requestContract.targetKind === "external",
        routeMethods: matched?.methods,
        authRequired: matched
          ? !matched.pattern.split("/").some((s) => PUBLIC_SEGMENTS.has(s))
          : undefined,
        authPresent: matched ? AUTH_SIGNAL.test(matched.content) : undefined,
        validationPresent: matched ? VALIDATION_SIGNAL.test(matched.content) : undefined,
        ownershipExpected: matched ? /:\w+/.test(matched.pattern) : undefined,
        authorizationPresent: matched ? OWNERSHIP_SIGNAL.test(matched.content) : undefined,
        serviceReached: matched ? serviceFacts.serviceReachedByRouteId.get(matched.node.id) : undefined,
        persistencePresent: matched
          ? serviceFacts.persistenceByRouteId.get(matched.node.id) ??
            (extractPrismaCalls(matched.content).length > 0 ? true : undefined)
          : undefined,
        requestShapeMatches: bodyCheck === "fail" ? false : bodyCheck === "pass" ? true : undefined,
        responseShapeMatches: responseCheck === "fail" ? false : responseCheck === "pass" ? true : undefined,
        shapeInferredOnly: contractChecks.some((check) => check.result === "unknown" || check.result === "unsupported"),
        failureHandled: fetchCall.hasErrorHandling,
      };

      connections.push({
        edge: {
          id: edgeId,
          from: page.node.id,
          to: matched?.node.id ?? null,
          type: "calls",
          provenance,
          targetRange: matched?.node.provenance ?? null,
          candidateTargetIds: matched ? [matched.node.id] : [],
          resolutionPath: [
            {
              resolver: fetchCall.resolver === "request-wrapper" ? "request-wrapper-extractor" : "request-ast-extractor",
              status: "candidate",
              reason: fetchCall.reason,
              evidenceId: requestContract.evidenceIds[0],
            },
            ...(fetchCall.helperName
              ? [
                  {
                    resolver: "request-helper-resolution",
                    status: "resolved" as const,
                    reason: `Helper ${fetchCall.helperName} resolved to a concrete ${fetchCall.method} request target.`,
                    targetId: matched?.node.id,
                    evidenceId: requestContract.evidenceIds[0],
                  },
                ]
              : []),
            {
              resolver: "request-contract-matcher",
              status: resolutionStatus,
              reason: contractChecks.map((check) => `${check.field}:${check.result}`).join("; "),
              targetId: matched?.node.id,
              evidenceId: `ev:${edgeId}:endpoint-contract`,
            },
          ],
          attributes: {
            requestContract,
            endpointContract,
            contractChecks,
          },
          meta: {
            requestUrl: fetchCall.url,
            rawRequestTarget: fetchCall.rawUrl,
            requestResolver: fetchCall.resolver,
            requestReason: fetchCall.reason,
            requestMethod: fetchCall.method,
            requestBodyCaptured: Boolean(fetchCall.bodyExpression),
            requestHeadersCaptured: Boolean(fetchCall.headersExpression),
            responseConsumptionCaptured: Boolean(fetchCall.responseConsumption),
            ...(fetchCall.helperName ? { requestHelper: fetchCall.helperName } : {}),
          },
        },
        candidate,
      });
    }
  }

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
      edges.push({
        id: buildEdgeId({ from: route.node.id, to: table.id, type: prismaCall.write ? "writes" : "reads", provenance }),
        from: route.node.id,
        to: table.id,
        type: prismaCall.write ? "writes" : "reads",
        status: "structurally-verified",
        evidence: "structural",
        provenance,
        reason: null,
        findings: [],
        meta: {},
      });
    }
  }

  return {
    scan,
    nodes,
    edges,
    connections,
    styles: buildStyleIndex({
      rules: parsedStylesheets.rules,
      bindings: reactFacts.styles,
      stylesheets: parsedStylesheets.stylesheets,
    }),
  };
}
