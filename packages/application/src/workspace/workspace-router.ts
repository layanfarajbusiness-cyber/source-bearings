/**
 * Manifest API router (§16) — a pure request→response function, decoupled from
 * node http so it is directly testable. The http adapter (`manifest-api.ts`)
 * parses the request and calls this.
 *
 * Role gating: engineering-role endpoints expose the full internal graph;
 * the client-role endpoint returns ONLY the redacted client map, guarded by
 * `assertClientSafe` so internal fields can never leave the server (§13 hard
 * rule).
 */
import {
  runWorkspacePipeline,
  extractWorkspaceInput,
  buildRouteCatalog,
  buildRouteChart,
  buildRouteJourneyFromCatalog,
  buildAppFlowChart,
  stylesForNode,
  selectRoute,
  projectClientMap,
  projectShapeHoverSummary,
  projectEdgeHoverSummary,
  projectOverlayView,
  assertClientSafe,
  diffScans,
  buildFindingInvestigation,
  computeInputsHash,
  InvariantError,
  type WorkspaceInput,
  type WorkspaceResult,
  type WorkspaceOverlayMode,
  type Provenance,
  type Requirement,
  type SourceFile,
  type DetectedStack,
} from "@procli/analysis/workspace";
import { queryRouteCatalog, type RouteCatalogQuery } from "./route-catalog-query-service";
import type { WorkspaceStore } from "@procli/persistence/workspace/workspace-store";

/**
 * A source-file scan request: the server runs the extractor over a repo snapshot
 * (`files`) to build the graph, instead of accepting a pre-built `WorkspaceInput`.
 * Extra structured inputs (requirements/claims/CI/oracles/findings) are merged on
 * top of the extracted graph, matching the pre-built-input contract.
 */
interface SourceFileScanRequest {
  scan: WorkspaceInput["scan"];
  files: SourceFile[];
  stack?: DetectedStack;
  requirements?: WorkspaceInput["requirements"];
  claims?: WorkspaceInput["claims"];
  runtimeReport?: WorkspaceInput["runtimeReport"];
  oracles?: WorkspaceInput["oracles"];
  findings?: WorkspaceInput["findings"];
  documentedEnv?: string[];
  enforceInvariants?: boolean;
  requirementSetId?: string;
}

export type WorkspaceRole = "engineering" | "client";

export interface RouterRequest {
  method: string;
  /** Path segments after `/v1/manifest`, e.g. ["scan", "abc", "graph"]. */
  segments: string[];
  query: Record<string, string>;
  body: unknown;
  role: WorkspaceRole;
}

export interface RouterResponse {
  status: number;
  body: unknown;
}

function ok(body: unknown): RouterResponse {
  return { status: 200, body };
}

function created(body: unknown): RouterResponse {
  return { status: 201, body };
}

function error(status: number, message: string, extra?: unknown): RouterResponse {
  return { status, body: { error: { message, status }, ...(extra ? { detail: extra } : {}) } };
}

/**
 * Parses the overlay-button selection. The two chart-override buttons map to
 * `critical-quality` and `security`; `critical-quality-and-security` shows both.
 * Friendly aliases are accepted so callers can pass `quality`/`critical-security`.
 */
function parseOverlayMode(value: string | undefined): WorkspaceOverlayMode {
  switch ((value ?? "").toLowerCase()) {
    case "critical-quality":
    case "quality":
      return "critical-quality";
    case "security":
    case "critical-security":
      return "security";
    case "critical-quality-and-security":
    case "both":
    case "all":
      return "critical-quality-and-security";
    default:
      return "none";
  }
}

/**
 * Parses the route-chart overlay filter. `security` shows only Audit findings on
 * the route path, `quality` only Quality findings; anything else shows both.
 */
function parseRouteChartOverlay(value: string | undefined): "all" | "security" | "quality" {
  switch ((value ?? "").toLowerCase()) {
    case "security":
    case "audit":
      return "security";
    case "quality":
      return "quality";
    default:
      return "all";
  }
}

function requireEngineering(role: WorkspaceRole): RouterResponse | null {
  return role === "engineering"
    ? null
    : error(403, "Engineering role required for this resource.");
}

function isManifestInput(value: unknown): value is WorkspaceInput {
  if (!value || typeof value !== "object") {
    return false;
  }
  const input = value as Partial<WorkspaceInput>;
  return (
    !!input.scan &&
    typeof input.scan.id === "string" &&
    typeof input.scan.repoHash === "string" &&
    Array.isArray(input.nodes) &&
    Array.isArray(input.edges)
  );
}

function isSourceFileScanRequest(value: unknown): value is SourceFileScanRequest {
  if (!value || typeof value !== "object") {
    return false;
  }
  const input = value as Partial<SourceFileScanRequest>;
  return (
    !!input.scan &&
    typeof input.scan.id === "string" &&
    typeof input.scan.repoHash === "string" &&
    Array.isArray(input.files) &&
    input.files.length > 0 &&
    input.files.every(
      (file) =>
        !!file && typeof file.path === "string" && typeof file.content === "string",
    )
  );
}

/** Merges caller-supplied structured inputs on top of an extracted graph. */
function mergeExtractedInputs(
  extracted: WorkspaceInput,
  request: SourceFileScanRequest,
): WorkspaceInput {
  const documentedEnv = [
    ...new Set([...(extracted.documentedEnv ?? []), ...(request.documentedEnv ?? [])]),
  ];
  return {
    ...extracted,
    ...(request.requirements ? { requirements: request.requirements } : {}),
    ...(request.claims ? { claims: request.claims } : {}),
    ...(request.runtimeReport ? { runtimeReport: request.runtimeReport } : {}),
    ...(request.oracles ? { oracles: request.oracles } : {}),
    ...(request.findings ? { findings: request.findings } : {}),
    ...(request.enforceInvariants !== undefined
      ? { enforceInvariants: request.enforceInvariants }
      : {}),
    ...(documentedEnv.length ? { documentedEnv } : {}),
  };
}

function isRequirement(value: unknown): value is Requirement {
  if (!value || typeof value !== "object") {
    return false;
  }
  const requirement = value as Partial<Requirement>;
  return typeof requirement.id === "string" && typeof requirement.capability === "string";
}

function parseRequirements(body: unknown): Requirement[] | null {
  const payload = body as { requirements?: unknown };
  const requirements = Array.isArray(payload?.requirements)
    ? payload.requirements
    : Array.isArray(body)
      ? body
      : null;
  if (!requirements || !requirements.every(isRequirement)) {
    return null;
  }
  return requirements;
}

async function runScan(store: WorkspaceStore, body: unknown): Promise<RouterResponse> {
  // Two accepted request shapes: a source-file snapshot (server runs the
  // extractor) or a pre-built WorkspaceInput graph.
  let input: WorkspaceInput;
  if (isSourceFileScanRequest(body)) {
    try {
      const extracted = extractWorkspaceInput({
        scan: body.scan,
        files: body.files,
        stack: body.stack,
      });
      input = mergeExtractedInputs(extracted.input, body);
    } catch (thrown) {
      return error(
        400,
        `Extraction failed: ${thrown instanceof Error ? thrown.message : String(thrown)}`,
      );
    }
  } else if (isManifestInput(body)) {
    input = body;
  } else {
    return error(
      400,
      "Body must be a WorkspaceInput { scan, nodes, edges, ... } or a source-file scan { scan, files: [{ path, content }, ...] }.",
    );
  }

  const requirementSetId = (body as { requirementSetId?: unknown }).requirementSetId;
  if (
    typeof requirementSetId === "string" &&
    requirementSetId.length > 0 &&
    (!input.requirements || input.requirements.length === 0)
  ) {
    const requirementSet = await store.getRequirements(requirementSetId);
    if (!requirementSet) {
      return error(400, `Requirement set ${requirementSetId} not found.`);
    }
    input = { ...input, requirements: requirementSet.requirements };
  }

  // Content-addressed dedupe by ALL inputs (repo + requirements + claims + CI).
  const cacheKey = computeInputsHash({
    repoHash: input.scan.repoHash,
    requirements: input.requirements,
    claims: input.claims,
    runtimeReport: input.runtimeReport,
  });
  const existing = await store.findByCacheKey(cacheKey);
  if (existing) {
    return ok({
      scanId: existing.graph.scan.id,
      overall: existing.rollup.overall,
      coverage: existing.graph.scan.coverage,
      stack: existing.graph.scan.stack ?? null,
      deduped: true,
    });
  }

  let result: WorkspaceResult;
  try {
    result = runWorkspacePipeline(input);
  } catch (thrown) {
    if (thrown instanceof InvariantError) {
      return error(422, thrown.message, thrown.violations);
    }
    throw thrown;
  }

  await store.saveScan(result);
  return created({
    scanId: result.graph.scan.id,
    overall: result.rollup.overall,
    coverage: result.graph.scan.coverage,
    stack: result.graph.scan.stack ?? null,
    journeys: result.rollup.journeys.length,
    flags: result.flags.length,
  });
}

async function saveProjectRequirements(
  store: WorkspaceStore,
  projectId: string,
  body: unknown,
): Promise<RouterResponse> {
  const requirements = parseRequirements(body);
  if (!requirements) {
    return error(400, "Body must be { requirements: Requirement[] }.");
  }
  const record = await store.saveRequirements(projectId, requirements);
  return created({
    projectId: record.projectId,
    requirementSetId: record.projectId,
    requirements: record.requirements.length,
    contentHash: record.contentHash,
  });
}

function scanStatus(result: WorkspaceResult): RouterResponse {
  return ok({
    scanId: result.graph.scan.id,
    status: "finished",
    stage: "complete",
    pct: 100,
    overall: result.rollup.overall,
    repo: result.graph.scan.repo,
    branch: result.graph.scan.branch,
    commit: result.graph.scan.commit,
    stack: result.graph.scan.stack ?? null,
    coverage: result.graph.scan.coverage,
    counts: {
      nodes: result.graph.nodes.length,
      edges: result.graph.edges.length,
      flags: result.flags.length,
      journeys: result.rollup.journeys.length,
      criticalQuality: result.overlays.summary.criticalQuality.total,
      securityRisks: result.overlays.summary.security.total,
    },
    runtime: result.runtime,
  });
}

/** Serializes one journey's technical flow + evidence. */
function journeyDetail(result: WorkspaceResult, journeyId: string): RouterResponse {
  const grouped = result.journeys.find((j) => j.id === journeyId);
  const rollup = result.rollup.journeys.find((j) => j.journeyId === journeyId);
  if (!grouped || !rollup) {
    return error(404, "Journey not found.");
  }
  const nodes = grouped.orderedNodeIds
    .map((id) => result.graph.byId[id])
    .filter(Boolean);
  const edges = result.graph.edges.filter(
    (e) => grouped.orderedNodeIds.includes(e.from),
  );
  return ok({ journey: grouped, rollup, nodes, edges });
}

function uniqueProvenance(items: Provenance[]): Provenance[] {
  const seen = new Set<string>();
  const result: Provenance[] = [];
  for (const item of items) {
    const key = [
      item.repo,
      item.branch,
      item.commit,
      item.file,
      item.symbol,
      item.startLine,
      item.startColumn,
      item.endLine,
      item.endColumn,
      item.fileContentHash,
      item.producer,
      item.producerVersion,
    ].join("\u0000");
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(item);
  }
  return result.sort((a, b) => {
    const left = `${a.file}:${a.startLine}:${a.startColumn}:${a.symbol}`;
    const right = `${b.file}:${b.startLine}:${b.startColumn}:${b.symbol}`;
    return left < right ? -1 : left > right ? 1 : 0;
  });
}

function sourceEvidence(result: WorkspaceResult, elementId: string): RouterResponse {
  const node = result.graph.byId[elementId];
  if (node) {
    const related = result.graph.edges
      .filter((edge) => edge.from === node.id || edge.to === node.id)
      .map((edge) => edge.provenance);
    return ok({
      scanId: result.graph.scan.id,
      elementId,
      elementKind: "node",
      primary: node.provenance,
      related: uniqueProvenance(related),
    });
  }

  const edge = result.graph.edges.find((candidate) => candidate.id === elementId);
  if (edge) {
    const related: Provenance[] = [];
    const source = result.graph.byId[edge.from];
    if (source) related.push(source.provenance);
    const target = edge.to ? result.graph.byId[edge.to] : undefined;
    if (target) related.push(target.provenance);
    return ok({
      scanId: result.graph.scan.id,
      elementId,
      elementKind: "edge",
      primary: edge.provenance,
      related: uniqueProvenance(related),
    });
  }

  return error(404, "Source evidence not found.");
}

export async function routeManifest(
  request: RouterRequest,
  store: WorkspaceStore,
): Promise<RouterResponse> {
  const { method, segments, role, query, body } = request;

  // POST /v1/manifest/project/:id/requirements
  if (
    method === "POST" &&
    segments.length === 3 &&
    segments[0] === "project" &&
    segments[2] === "requirements"
  ) {
    const guard = requireEngineering(role);
    if (guard) return guard;
    return saveProjectRequirements(store, segments[1], body);
  }

  // GET /v1/manifest/project/:id/requirements
  if (
    method === "GET" &&
    segments.length === 3 &&
    segments[0] === "project" &&
    segments[2] === "requirements"
  ) {
    const guard = requireEngineering(role);
    if (guard) return guard;
    const record = await store.getRequirements(segments[1]);
    return record ? ok(record) : error(404, `Requirement set ${segments[1]} not found.`);
  }

  // POST /v1/manifest/scan
  if (method === "POST" && segments.length === 1 && segments[0] === "scan") {
    const guard = requireEngineering(role);
    if (guard) return guard;
    return runScan(store, body);
  }

  if (method === "GET" && segments.length === 1 && segments[0] === "scan") {
    const guard = requireEngineering(role);
    if (guard) return guard;
    return ok({ scans: await store.listScans() });
  }

  if (segments[0] !== "scan") {
    return error(404, "Unknown manifest resource.");
  }
  if (segments.length < 2) {
    return error(404, "Unknown manifest resource.");
  }

  const scanId = segments[1];
  const result = await store.getScan(scanId);
  if (!result) {
    return error(404, `Scan ${scanId} not found.`);
  }

  // GET /v1/manifest/scan/:id — synchronous completed-scan status. A future
  // queue can replace stage/pct with live progress without changing the route.
  if (method === "GET" && segments.length === 2) {
    const guard = requireEngineering(role);
    if (guard) return guard;
    return scanStatus(result);
  }

  // Everything else is /v1/manifest/scan/:id/...
  if (segments.length < 3) {
    return error(404, "Unknown manifest resource.");
  }

  const resource = segments[2];

  // Client-role: the ONLY resource is the redacted client map.
  if (resource === "client-map" && method === "GET") {
    const clientMap = projectClientMap({
      graph: result.graph,
      journeys: result.journeys,
      rollups: result.rollup.journeys,
    });
    // Hard rule: refuse to serialize if any internal field slipped through.
    assertClientSafe(clientMap);
    return ok(clientMap);
  }

  // Acceptance moved to /v1/collaboration. The decisions recorded there are
  // immutable, signed and bound to one snapshot; this endpoint recorded a
  // one-shot, per-capability sign-off with no snapshot binding.

  if (resource === "cancel" && method === "POST") {
    const guard = requireEngineering(role);
    if (guard) return guard;
    return {
      status: 409,
      body: {
        scanId,
        cancelled: false,
        reason: "This scan is already completed. Cancellation requires the async worker lifecycle.",
      },
    };
  }

  // All remaining GET resources are engineering-only (internal graph).
  const guard = requireEngineering(role);
  if (guard) return guard;

  if (method !== "GET") {
    return error(405, "Method not allowed.");
  }

  switch (resource) {
    case "graph": {
      // Two chart-override buttons: `?overlay=critical-quality` and
      // `?overlay=security` (or `critical-quality-and-security`). When set, the
      // response carries `overlayView` — the exact shapes + issues to show ONLY.
      const overlayMode = parseOverlayMode(query.overlay);
      return ok({
        scan: result.graph.scan,
        nodes: result.graph.nodes,
        edges: result.graph.edges,
        journeys: result.journeys,
        rollups: result.rollup.journeys,
        overlays: result.overlays,
        runtime: result.runtime,
        overlayMode,
        overlayView:
          overlayMode === "none"
            ? null
            : projectOverlayView({ overlays: result.overlays, mode: overlayMode }),
      });
    }
    case "overlay":
      // Dedicated endpoint for the overlay buttons: GET
      // /scan/:id/overlay?mode=critical-quality|security|critical-quality-and-security.
      return ok(
        projectOverlayView({
          overlays: result.overlays,
          mode: parseOverlayMode(query.mode ?? query.overlay),
        }),
      );
    case "journeys":
      return ok({ overall: result.rollup.overall, journeys: result.rollup.journeys });
    case "reconciliation":
      return ok(result.reconciliation);
    case "claims":
      return ok(result.claims);
    case "flags":
      return ok({
        flags: result.flags,
        pathRisks: result.pathRisks,
        overlays: result.overlays,
        runtime: result.runtime,
        oracleDiscrepancies: result.oracleDiscrepancies,
        invariantViolations: result.invariantViolations,
      });
    case "findings": {
      const findingId = segments[3];
      if (!findingId) {
        return ok({
          summary: result.overlays.summary,
          attachments: result.overlays.attachments,
        });
      }
      const attachment = result.overlays.byFindingId[findingId];
      if (!attachment) {
        return error(404, "Finding attachment not found.");
      }
      return ok({
        attachment,
        investigation: buildFindingInvestigation({
          graph: result.graph,
          attachment,
          journeys: result.journeys,
          rollups: result.rollup.journeys,
        }),
        runtime: result.runtime,
      });
    }
    case "source-evidence": {
      if (segments.length < 4) {
        return error(400, "Element id required.");
      }
      return sourceEvidence(result, segments[3]);
    }
    case "journey": {
      if (segments.length < 4) {
        return error(400, "Journey id required.");
      }
      return journeyDetail(result, segments[3]);
    }
    case "node": {
      const node = result.graph.byId[segments[3] ?? ""];
      if (node && segments[4] === "hover") {
        const summary = projectShapeHoverSummary({
          graph: result.graph,
          nodeId: node.id,
          overlays: result.overlays,
        });
        return summary ? ok(summary) : error(404, "Node not found.");
      }
      return node ? ok(node) : error(404, "Node not found.");
    }
    case "edge": {
      const edge = result.graph.edges.find((e) => e.id === segments[3]);
      if (edge && segments[4] === "hover") {
        const summary = projectEdgeHoverSummary({
          graph: result.graph,
          edgeId: edge.id,
          overlays: result.overlays,
        });
        return summary ? ok(summary) : error(404, "Edge not found.");
      }
      return edge ? ok(edge) : error(404, "Edge not found.");
    }
    case "diff": {
      const since = await store.getScan(query.since ?? "");
      if (!since) {
        return error(400, "diff requires ?since=<scanId> of an existing scan.");
      }
      return ok(
        diffScans({
          since: { graph: since.graph, journeys: since.rollup.journeys },
          current: { graph: result.graph, journeys: result.rollup.journeys },
        }),
      );
    }
    case "routes": {
      // Route index: every entry point (api-route/server-action/webhook/job/page)
      // with derived health, auth presence, caller/downstream counts, and
      // rolled-up security/quality finding counts. Powers the catalog screen.
      return ok(queryRouteCatalog(buildRouteCatalog(result), { search: query.search, family: query.family, kinds: query.kinds?.split(",").filter(Boolean) as RouteCatalogQuery["kinds"], health: query.health?.split(",").filter(Boolean) as RouteCatalogQuery["health"], publicOnly: query.publicOnly === "true", hasAuth: query.hasAuth === undefined ? undefined : query.hasAuth === "true", hasSecurityFindings: query.hasSecurityFindings === undefined ? undefined : query.hasSecurityFindings === "true", hasQualityFindings: query.hasQualityFindings === undefined ? undefined : query.hasQualityFindings === "true" }));
    }
    case "route": {
      // GET /scan/:id/route/:routeSelector[/chart]?overlay=all|security|quality
      // :routeSelector is a route node id (preferred) or a "METHOD PATTERN"
      // selector. Without /chart, returns the catalog summary row; with /chart,
      // returns the full connected chart for the route-detail screen.
      const selector = segments[3];
      if (!selector) {
        return error(400, "Route id or selector required.");
      }
      const catalog = buildRouteCatalog(result);
      const selection = selectRoute(catalog, decodeURIComponent(selector));
      if ("candidates" in selection) {
        if (selection.candidates.length === 0) {
          return error(404, `No route matched "${selector}".`);
        }
        // Ambiguous selector — hand back the candidates so the UI can disambiguate.
        return { status: 300, body: { candidates: selection.candidates } };
      }
      if (segments[4] === "chart") {
        return ok(
          buildRouteChart(result, selection.route.routeId, {
            overlay: parseRouteChartOverlay(query.overlay),
          }),
        );
      }
      if (segments[4] === "journey") {
        // The cross-route user-experience graph around this route: the screens
        // that lead to it, the ones it leads to, and every link/redirect/form
        // transition between them, lifted from component level to route level.
        return ok(
          buildRouteJourneyFromCatalog({
            result,
            catalog,
            routeId: selection.route.routeId,
            options: {
              includeApiCalls: query.includeApiCalls === "true",
              ...(query.depth ? { maxUpstreamDepth: Number(query.depth), maxDownstreamDepth: Number(query.depth) } : {}),
            },
          }),
        );
      }
      return ok({ route: selection.route });
    }
    case "flow": {
      // The whole-repository flow chart: every route, every cross-route
      // transition, clustered by capability. The wide view the per-route
      // journey deliberately is not.
      return ok(
        buildAppFlowChart(result, { includeApiCalls: query.includeApiCalls === "true" }),
      );
    }
    case "styles": {
      // The CSS panel. Without a node id: every stylesheet the scan parsed and
      // the class tokens no stylesheet defines. With one: the styles applied to
      // that element and the authored rules they resolve to.
      const nodeId = segments[3] ? decodeURIComponent(segments[3]) : null;
      if (!nodeId) {
        return ok({
          stylesheets: result.styles.stylesheets,
          unresolvedClassTokens: result.styles.unresolvedClassTokens,
          totals: {
            rules: result.styles.rules.length,
            bindings: result.styles.bindings.length,
            stylesheets: result.styles.stylesheets.length,
          },
        });
      }
      const node = result.graph.byId[nodeId];
      if (!node) {
        return error(404, "Node not found.");
      }
      return ok({
        blockId: node.id,
        label: node.label,
        type: node.type,
        file: node.provenance.file,
        styles: stylesForNode(result.styles, node.id),
      });
    }
    default:
      return error(404, "Unknown manifest resource.");
  }
}
