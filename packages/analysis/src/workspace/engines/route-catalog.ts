/**
 * Route catalog (route-centric projection over the Assurance Graph).
 *
 * The manifest is built as a graph of nodes and edges, but a human reasons about
 * an app one *route* at a time: "what happens when someone hits `POST /api/login`
 * or opens `/dashboard`?". This module enumerates every entry point the extractor
 * found — API routes, server actions, webhooks, background jobs, and navigable
 * pages — and, for each, rolls up the health signals already computed by the
 * pipeline (broken connections, attached Audit/Quality findings, missing auth,
 * journey membership, diagnostic flags) into a single deterministic summary row.
 *
 * It is a pure read-model over a `WorkspaceResult`: no new facts are invented, so
 * it inherits the determinism and provenance guarantees of the fact layer.
 */
import type { AssuranceGraph } from "../substrate/graph.types";
import type { GNode, NodeType, NodeFamily } from "../substrate/node.types";
import type { GEdge } from "../substrate/edge.types";
import type { WorkspaceResult } from "../pipeline.types";
import { outgoingEdges, incomingEdges } from "../substrate/graph";

/** The kinds of entry point a user or client can reach. */
export type RouteKind =
  | "api-route"
  | "server-action"
  | "webhook"
  | "page"
  | "job";

/**
 * A route's connection health, derived from static facts only. Mirrors the
 * conservative posture of the connection engine: only provable breakage is
 * `broken`; anything dynamic is `unverified`, never false-red.
 */
export type RouteHealth =
  | "healthy"
  | "broken"
  | "unverified"
  | "orphan"
  | "external";

export interface RouteFindingCounts {
  total: number;
  security: number;
  quality: number;
  critical: number;
  high: number;
}

export interface RouteSummary {
  /** Graph node id of the route's declaration. */
  routeId: string;
  kind: RouteKind;
  family: NodeFamily;
  type: NodeType;
  /** HTTP method(s) for api-route/webhook, else null. */
  method: string | null;
  /** Route pattern / URL (e.g. `/api/users/:id`) or page path. */
  pattern: string;
  label: string;
  file: string;
  startLine: number;
  endLine: number;
  /** True when the extractor marked this a public entry (no auth expected). */
  isPublic: boolean;
  /** True when an auth/authorization control edge protects the route. */
  hasAuth: boolean;
  /** Callers into this route (pages, forms, actions, client fetches). */
  callerCount: number;
  /** Downstream targets (services, tables, external APIs, controls, tests). */
  downstreamCount: number;
  /** Broken/unresolved edges touching this route. */
  brokenEdgeCount: number;
  health: RouteHealth;
  findings: RouteFindingCounts;
  /** Diagnostic flag codes anchored on this route. */
  flags: string[];
  journeyIds: string[];
  journeyNames: string[];
}

export interface RouteCatalogTotals {
  routes: number;
  broken: number;
  unverified: number;
  withSecurityFindings: number;
  withQualityFindings: number;
  publicWithoutAuth: number;
}

export interface RouteCatalog {
  scan: AssuranceGraph["scan"];
  routes: RouteSummary[];
  totals: RouteCatalogTotals;
}

const ROUTE_TYPE_TO_KIND: Partial<Record<NodeType, RouteKind>> = {
  "api-route": "api-route",
  "server-action": "server-action",
  webhook: "webhook",
  "scheduled-job": "job",
  "queue-consumer": "job",
  worker: "job",
  page: "page",
};

/** Edge types that represent someone *calling into* a route. */
const CALLER_EDGE_TYPES = new Set<GEdge["type"]>([
  "calls",
  "submits-to",
  "invokes-server-action",
  "navigatesTo",
  "navigates-to",
  "triggers",
  "handles",
]);

/** Edge types that represent an auth / authorization control on a route. */
const AUTH_EDGE_TYPES = new Set<GEdge["type"]>([
  "authenticatesThrough",
  "authenticated-by",
  "authorizes",
  "authorized-by",
  "ownership-checked-by",
]);

/**
 * Relationships whose unresolved target is a gap in the journey rather than
 * breakage in the route.
 *
 * A link or redirect to a path no page in the snapshot serves can still be
 * served by middleware, a rewrite, or a host outside the repository — none of
 * which the extractor can see. Counting those against route health would turn
 * every app with a rewrite red, so they surface as unresolved transitions in the
 * journey graph instead. An explicit `broken` verdict from the engine still
 * counts, for these types as for any other.
 */
const JOURNEY_EDGE_TYPES = new Set<GEdge["type"]>([
  "navigatesTo",
  "navigates-to",
  "redirects-to",
]);

/** A broken/unresolved edge that should count against route health. */
function isBrokenEdge(edge: GEdge): boolean {
  if (JOURNEY_EDGE_TYPES.has(edge.type)) {
    return edge.status === "broken";
  }
  return (
    edge.status === "broken" ||
    edge.status === "unknown" ||
    (edge.to === null && edge.status !== "external" && edge.status !== "suppressed")
  );
}

function methodOf(node: GNode): string | null {
  const raw = node.meta.method ?? node.meta.httpMethod;
  if (typeof raw === "string" && raw.length > 0) {
    return raw.toUpperCase();
  }
  return null;
}

function patternOf(node: GNode): string {
  const raw = node.meta.routePattern ?? node.meta.route ?? node.meta.path;
  if (typeof raw === "string" && raw.length > 0) {
    return raw;
  }
  // Fall back to the human label with any leading method stripped.
  return node.label.replace(/^[A-Z]+\s+/, "");
}

function isPublicEntry(node: GNode): boolean {
  return node.meta.publicEntry === true || node.meta.isPublic === true;
}

/**
 * Only pages that are genuine navigable entry points (they carry a route
 * pattern) are treated as routes; bare layout/component pages are not.
 */
function isRouteNode(node: GNode): boolean {
  const kind = ROUTE_TYPE_TO_KIND[node.type];
  if (!kind) return false;
  if (kind === "page") {
    return typeof node.meta.routePattern === "string" && node.meta.routePattern.length > 0;
  }
  return true;
}

function deriveHealth(input: {
  brokenEdgeCount: number;
  callerCount: number;
  downstreamCount: number;
  kind: RouteKind;
  everyEdgeExternal: boolean;
  hasAmbiguousEdge: boolean;
}): RouteHealth {
  if (input.brokenEdgeCount > 0) {
    return "broken";
  }
  // A page or job with no wiring at all is inert but not necessarily broken.
  if (
    input.callerCount === 0 &&
    input.downstreamCount === 0 &&
    (input.kind === "page" || input.kind === "server-action")
  ) {
    return "orphan";
  }
  if (input.everyEdgeExternal && input.downstreamCount > 0) {
    return "external";
  }
  // A dynamic/ambiguous connection the static engine could not fully resolve is
  // reported as unverified — never as false-red broken (mirrors §5's posture).
  if (input.hasAmbiguousEdge) {
    return "unverified";
  }
  return "healthy";
}

/**
 * Builds the route catalog from a completed manifest result. Deterministic:
 * routes are sorted by kind, then pattern, then method.
 */
export function buildRouteCatalog(result: WorkspaceResult): RouteCatalog {
  const graph = result.graph;
  const overlay = result.overlays;
  const journeys = result.journeys;

  // Index: node id -> flag codes anchored on it.
  const flagsByNode = new Map<string, string[]>();
  for (const flag of result.flags) {
    const list = flagsByNode.get(flag.anchorNodeId) ?? [];
    list.push(flag.code);
    flagsByNode.set(flag.anchorNodeId, list);
  }

  // Index: node id -> journeys it belongs to.
  const journeysByNode = new Map<string, Array<{ id: string; capability: string }>>();
  for (const journey of journeys) {
    for (const nodeId of journey.orderedNodeIds) {
      const list = journeysByNode.get(nodeId) ?? [];
      list.push({ id: journey.id, capability: journey.capability });
      journeysByNode.set(nodeId, list);
    }
  }

  const routes: RouteSummary[] = [];

  for (const node of graph.nodes) {
    if (!isRouteNode(node)) continue;
    const kind = ROUTE_TYPE_TO_KIND[node.type] as RouteKind;

    const out = outgoingEdges(graph, node.id);
    const inc = incomingEdges(graph, node.id);

    const callerEdges = inc.filter((edge) => CALLER_EDGE_TYPES.has(edge.type));
    const authEdges = [...out, ...inc].filter((edge) => AUTH_EDGE_TYPES.has(edge.type));
    const downstream = out.filter(
      (edge) => !AUTH_EDGE_TYPES.has(edge.type) && edge.type !== "contains",
    );
    const brokenEdges = [...out, ...inc].filter(isBrokenEdge);

    // Finding roll-up from the overlay attachments keyed to this node.
    const findingIds = overlay.byBlockId[node.id] ?? [];
    const counts: RouteFindingCounts = {
      total: 0,
      security: 0,
      quality: 0,
      critical: 0,
      high: 0,
    };
    for (const findingId of findingIds) {
      const attachment = overlay.byFindingId[findingId];
      if (!attachment) continue;
      counts.total += 1;
      if (attachment.producer === "audit") counts.security += 1;
      if (attachment.producer === "quality") counts.quality += 1;
      if (attachment.severity === "critical" || attachment.severity === "blocker") {
        counts.critical += 1;
      } else if (attachment.severity === "high") {
        counts.high += 1;
      }
    }

    const everyEdgeExternal =
      downstream.length > 0 && downstream.every((edge) => edge.status === "external");
    const hasAmbiguousEdge = [...out, ...inc].some(
      (edge) => edge.status === "ambiguous" || edge.status === "partially-resolved",
    );

    const journeyList = journeysByNode.get(node.id) ?? [];

    routes.push({
      routeId: node.id,
      kind,
      family: node.family,
      type: node.type,
      method: methodOf(node),
      pattern: patternOf(node),
      label: node.label,
      file: node.provenance.file,
      startLine: node.provenance.startLine,
      endLine: node.provenance.endLine,
      isPublic: isPublicEntry(node),
      hasAuth: authEdges.length > 0,
      callerCount: callerEdges.length,
      downstreamCount: downstream.length,
      brokenEdgeCount: brokenEdges.length,
      health: deriveHealth({
        brokenEdgeCount: brokenEdges.length,
        callerCount: callerEdges.length,
        downstreamCount: downstream.length,
        kind,
        everyEdgeExternal,
        hasAmbiguousEdge,
      }),
      findings: counts,
      flags: (flagsByNode.get(node.id) ?? []).sort(),
      journeyIds: journeyList.map((j) => j.id),
      journeyNames: journeyList.map((j) => j.capability),
    });
  }

  routes.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind.localeCompare(b.kind);
    if (a.pattern !== b.pattern) return a.pattern.localeCompare(b.pattern);
    return (a.method ?? "").localeCompare(b.method ?? "");
  });

  const totals: RouteCatalogTotals = {
    routes: routes.length,
    broken: routes.filter((r) => r.health === "broken").length,
    unverified: routes.filter((r) => r.health === "unverified").length,
    withSecurityFindings: routes.filter((r) => r.findings.security > 0).length,
    withQualityFindings: routes.filter((r) => r.findings.quality > 0).length,
    publicWithoutAuth: routes.filter(
      (r) => r.isPublic && !r.hasAuth && (r.kind === "api-route" || r.kind === "webhook"),
    ).length,
  };

  return { scan: graph.scan, routes, totals };
}

/**
 * Resolves a user-supplied route selector to a single route. Accepts an exact
 * node id, an exact `METHOD PATTERN` label, a pattern, or a unique substring.
 * Returns the match, or a disambiguation list when the selector is ambiguous.
 */
export function selectRoute(
  catalog: RouteCatalog,
  selector: string,
): { route: RouteSummary } | { candidates: RouteSummary[] } {
  const needle = selector.trim();
  const lower = needle.toLowerCase();

  const byId = catalog.routes.find((r) => r.routeId === needle);
  if (byId) return { route: byId };

  const exact = catalog.routes.filter((r) => {
    const label = `${r.method ? `${r.method} ` : ""}${r.pattern}`.toLowerCase();
    return r.pattern.toLowerCase() === lower || label === lower;
  });
  if (exact.length === 1) return { route: exact[0] };
  if (exact.length > 1) return { candidates: exact };

  const contains = catalog.routes.filter((r) => {
    const hay = `${r.method ?? ""} ${r.pattern} ${r.label}`.toLowerCase();
    return hay.includes(lower);
  });
  if (contains.length === 1) return { route: contains[0] };
  return { candidates: contains };
}
