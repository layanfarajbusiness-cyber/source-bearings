/**
 * The user-experience journey graph (§item 7).
 *
 * The route chart answers "what does this one route touch?" — its callers, its
 * controls, its data. It deliberately stops at the route boundary. What it cannot
 * answer is the question a person actually asks of a product: *where does this
 * screen come from, and where does it lead?*
 *
 * That graph was empty for two reasons, and this module addresses the second:
 *
 *  1. no cross-route edges were extracted at all (fixed in `extract/navigation.ts`
 *     — links, imperative pushes, redirects, and form targets);
 *  2. the edges that did exist sat between *components*, not routes. A
 *     `<Link href="/orders">` is declared by a button, three containment hops
 *     below the page that renders it. Read literally, such an edge connects a
 *     button to a page and no journey is visible.
 *
 * So the core operation here is **lifting**: every edge is re-attributed to the
 * route that owns each of its endpoints, by walking containment/render/instance
 * edges up to the nearest entry point. A link declared by a deeply nested button
 * becomes a transition from the page that renders it, which is the fact a reader
 * wanted in the first place.
 *
 * Everything is a pure read-model over a `WorkspaceResult`: no new facts, no
 * upgraded evidence. A transition whose target could not be resolved is reported
 * as unresolved with its reason, never dropped and never drawn as breakage.
 */
import type { AssuranceGraph } from "../substrate/graph.types";
import type { GEdge, EdgeType, ConnStatus } from "../substrate/edge.types";
import type { GNode } from "../substrate/node.types";
import type { EvidenceLevel } from "../substrate/provenance.types";
import type { WorkspaceResult } from "../pipeline.types";
import { incomingEdges } from "../substrate/graph";
import { buildRouteCatalog, type RouteCatalog, type RouteSummary, type RouteHealth } from "./route-catalog";
import { clusterKeyForNode } from "./grouping";

/** How a person (or the server) moves from one route to another. */
export type JourneyTransitionKind =
  /** A link or an imperative push the user chooses. */
  | "link"
  /** A redirect the user does not choose. */
  | "redirect"
  /** A form submitting to a route. */
  | "form-submit"
  /** A form or control invoking a server action. */
  | "server-action"
  /** A client request to an API route (data, not navigation). */
  | "api-call"
  /** A framework-owned transition (a layout rendering a page). */
  | "framework";

/** Where a stop sits relative to the selected route. */
export type JourneyRole = "selected" | "entry" | "waypoint" | "exit";

/** Edge types that move a user between routes, with the kind each maps to. */
const TRANSITION_KIND_BY_EDGE_TYPE: Partial<Record<EdgeType, JourneyTransitionKind>> = {
  navigatesTo: "link",
  "navigates-to": "link",
  "redirects-to": "redirect",
  "submits-to": "form-submit",
  "invokes-server-action": "server-action",
  calls: "api-call",
  triggers: "api-call",
};

/** Edges that carry an element up to the route that owns it. */
const OWNERSHIP_EDGE_TYPES = new Set<EdgeType>([
  "contains",
  "renders",
  "wraps",
  "instance-of",
]);

/**
 * True only when the engine *proved* the transition does not land. An
 * unresolved destination is reported separately: it means Procli could not see
 * the target, which is not the same claim.
 */
function isBrokenTransition(status: ConnStatus): boolean {
  return status === "broken";
}

export interface JourneyStop {
  routeId: string;
  kind: RouteSummary["kind"];
  method: string | null;
  pattern: string;
  label: string;
  file: string;
  startLine: number;
  health: RouteHealth;
  role: JourneyRole;
  /**
   * Hops from the selected route: negative upstream (a screen the user comes
   * from), 0 for the selection, positive downstream (where it leads).
   */
  distance: number;
  /** Security + quality findings already rolled up for this route. */
  findings: RouteSummary["findings"];
  journeyNames: string[];
}

export interface JourneyTransition {
  id: string;
  kind: JourneyTransitionKind;
  /** Underlying graph edge type, kept so a reader can see the exact fact. */
  type: EdgeType;
  fromRouteId: string;
  /** Null when the destination could not be resolved to a route. */
  toRouteId: string | null;
  status: ConnStatus;
  evidence: EvidenceLevel;
  /** True only when the engine proved the transition does not land. */
  broken: boolean;
  /** True when the destination is outside the repository. */
  external: boolean;
  /**
   * The element that actually declares the transition — the button, form, or
   * component — so the journey can be traced back to one line of code.
   */
  declaredBy: {
    nodeId: string;
    label: string;
    type: GNode["type"];
    file: string;
    startLine: number;
    endLine: number;
  };
  /** The target exactly as authored, when the extractor recorded one. */
  rawTarget: string | null;
  /** Canonical target path, when one was proven. */
  target: string | null;
  reason: string;
  /** Labels of the endpoints, for renderers that don't hold the stop map. */
  fromLabel: string;
  toLabel: string | null;
}

/** One end-to-end walk through the selected route. */
export interface JourneyPath {
  routeIds: string[];
  transitionIds: string[];
  /** True when any hop on the path is broken or unresolved. */
  interrupted: boolean;
}

export interface RouteJourneySummary {
  stops: number;
  transitions: number;
  /** Transitions the engine proved do not land. */
  brokenTransitions: number;
  /** Transitions whose destination is not a route in the snapshot. */
  unresolvedTransitions: number;
  /** Transitions leaving the application. */
  externalTransitions: number;
  inbound: number;
  outbound: number;
  upstreamDepth: number;
  downstreamDepth: number;
  /** True when a depth or size bound cut the graph short. */
  truncated: boolean;
}

export interface RouteJourney {
  routeId: string;
  stops: JourneyStop[];
  transitions: JourneyTransition[];
  /** Stops nothing else in the journey navigates to — where a session starts. */
  entryPoints: string[];
  /** Stops with no outward transition — where a session ends. */
  deadEnds: string[];
  paths: JourneyPath[];
  /** Transitions the engine proved do not land. */
  brokenTransitions: JourneyTransition[];
  /**
   * Transitions whose destination no route in the snapshot serves. Kept separate
   * from broken: a rewrite, middleware, or an out-of-repo host could serve them,
   * so they are a gap in what Procli can see, not a proven defect.
   */
  unresolvedTransitions: JourneyTransition[];
  summary: RouteJourneySummary;
}

export interface JourneyOptions {
  /** Hops upstream to follow (default 3). */
  maxUpstreamDepth?: number;
  /** Hops downstream to follow (default 3). */
  maxDownstreamDepth?: number;
  /** Cap on stops, so a hub page cannot produce an unbounded graph. */
  maxStops?: number;
  /** Cap on enumerated end-to-end paths. */
  maxPaths?: number;
  /**
   * Include API-call transitions. Off by default: `route.journey` is about how a
   * person moves through screens, and the chart already draws data calls.
   */
  includeApiCalls?: boolean;
}

const DEFAULTS = {
  maxUpstreamDepth: 3,
  maxDownstreamDepth: 3,
  maxStops: 60,
  maxPaths: 12,
};

/**
 * Resolves every node to the route that owns it, by walking ownership edges
 * upward. A route owns itself; anything else belongs to the nearest route above
 * it. Memoized, and cycle-safe.
 */
export function buildRouteOwnershipIndex(
  graph: AssuranceGraph,
  routeIds: Set<string>,
): Map<string, string | null> {
  const owner = new Map<string, string | null>();

  const resolve = (nodeId: string, seen: Set<string>): string | null => {
    if (owner.has(nodeId)) {
      return owner.get(nodeId) ?? null;
    }
    if (routeIds.has(nodeId)) {
      owner.set(nodeId, nodeId);
      return nodeId;
    }
    if (seen.has(nodeId)) {
      return null;
    }
    seen.add(nodeId);

    // Upward candidates: whoever contains/renders/wraps this node, plus the
    // instances of a definition (an `instance-of` edge points instance →
    // definition, so a definition's owners are found by walking it backwards).
    const candidates: string[] = [];
    for (const edge of incomingEdges(graph, nodeId)) {
      if (OWNERSHIP_EDGE_TYPES.has(edge.type)) {
        candidates.push(edge.from);
      }
    }
    for (const candidate of candidates.sort()) {
      const resolved = resolve(candidate, seen);
      if (resolved) {
        owner.set(nodeId, resolved);
        return resolved;
      }
    }
    owner.set(nodeId, null);
    return null;
  };

  for (const node of graph.nodes) {
    resolve(node.id, new Set<string>());
  }
  return owner;
}

/** The canonical navigation target an edge recorded, if any. */
function targetOf(edge: GEdge): { raw: string | null; canonical: string | null } {
  const raw = edge.meta.rawNavigationTarget ?? edge.meta.requestUrl ?? null;
  const canonical = edge.meta.navigationTarget ?? edge.meta.requestUrl ?? null;
  return {
    raw: typeof raw === "string" && raw.length > 0 ? raw : null,
    canonical: typeof canonical === "string" && canonical.length > 0 ? canonical : null,
  };
}

interface LiftedTransition extends JourneyTransition {
  /** Set when the source could be attributed to a route. */
  resolvedSource: true;
}

/**
 * Lifts every cross-route edge in the graph to route level. This is the whole
 * cross-route edge set the journey graph and the app-wide flow chart share, so it
 * is computed once per result.
 */
export function liftCrossRouteTransitions(input: {
  graph: AssuranceGraph;
  catalog: RouteCatalog;
  includeApiCalls: boolean;
}): JourneyTransition[] {
  const routeIds = new Set(input.catalog.routes.map((route) => route.routeId));
  const owner = buildRouteOwnershipIndex(input.graph, routeIds);
  const labelOf = (routeId: string): string => {
    const route = input.catalog.routes.find((candidate) => candidate.routeId === routeId);
    if (!route) {
      return input.graph.byId[routeId]?.label ?? routeId;
    }
    return route.method ? `${route.method} ${route.pattern}` : route.pattern;
  };

  const transitions: JourneyTransition[] = [];
  const seen = new Set<string>();

  for (const edge of input.graph.edges) {
    const kind = TRANSITION_KIND_BY_EDGE_TYPE[edge.type];
    if (!kind) {
      continue;
    }
    if (kind === "api-call" && !input.includeApiCalls) {
      continue;
    }
    const fromRouteId = owner.get(edge.from) ?? null;
    if (!fromRouteId) {
      // The declaring element belongs to no entry point: nothing to attribute
      // the transition to, so it is not a journey fact.
      continue;
    }
    const toRouteId = edge.to ? (owner.get(edge.to) ?? null) : null;
    // A transition that lifts to the same route is movement *within* one screen,
    // which the route chart already draws.
    if (toRouteId && toRouteId === fromRouteId) {
      continue;
    }
    const declaring = input.graph.byId[edge.from];
    if (!declaring) {
      continue;
    }
    if (seen.has(edge.id)) {
      continue;
    }
    seen.add(edge.id);

    const target = targetOf(edge);
    transitions.push({
      id: edge.id,
      kind,
      type: edge.type,
      fromRouteId,
      toRouteId,
      status: edge.status,
      evidence: edge.evidence,
      broken: isBrokenTransition(edge.status),
      external: edge.status === "external",
      declaredBy: {
        nodeId: declaring.id,
        label: declaring.label,
        type: declaring.type,
        file: declaring.provenance.file,
        startLine: edge.provenance.startLine,
        endLine: edge.provenance.endLine,
      },
      rawTarget: target.raw,
      target: target.canonical,
      reason: edge.reason ?? "Cross-route transition read from source.",
      fromLabel: labelOf(fromRouteId),
      toLabel: toRouteId ? labelOf(toRouteId) : null,
    });
  }

  return transitions.sort(
    (a, b) =>
      a.fromRouteId.localeCompare(b.fromRouteId) ||
      (a.toRouteId ?? "").localeCompare(b.toRouteId ?? "") ||
      a.kind.localeCompare(b.kind) ||
      a.id.localeCompare(b.id),
  );
}

function stopFor(route: RouteSummary, role: JourneyRole, distance: number): JourneyStop {
  return {
    routeId: route.routeId,
    kind: route.kind,
    method: route.method,
    pattern: route.pattern,
    label: route.method ? `${route.method} ${route.pattern}` : route.pattern,
    file: route.file,
    startLine: route.startLine,
    health: route.health,
    role,
    distance,
    findings: route.findings,
    journeyNames: [...new Set(route.journeyNames)],
  };
}

/**
 * Enumerates end-to-end walks through the selected route: every upstream chain
 * joined to every downstream chain, bounded so a hub page cannot explode.
 */
function enumeratePaths(input: {
  routeId: string;
  outbound: Map<string, JourneyTransition[]>;
  inbound: Map<string, JourneyTransition[]>;
  maxPaths: number;
  maxDepth: number;
}): JourneyPath[] {
  interface Chain {
    routeIds: string[];
    transitionIds: string[];
    interrupted: boolean;
  }

  const walk = (
    direction: "forward" | "backward",
    startId: string,
    depth: number,
    visited: Set<string>,
  ): Chain[] => {
    if (depth >= input.maxDepth) {
      return [{ routeIds: [startId], transitionIds: [], interrupted: false }];
    }
    const edges = (direction === "forward" ? input.outbound : input.inbound).get(startId) ?? [];
    const usable = edges.filter((edge) => {
      const next = direction === "forward" ? edge.toRouteId : edge.fromRouteId;
      return next !== null && !visited.has(next);
    });
    if (usable.length === 0) {
      // A hop with no resolvable destination still ends the chain, and the chain
      // is marked interrupted so a reader knows the journey stops mid-air.
      const interrupted = edges.some(
        (edge) => (direction === "forward" ? edge.toRouteId : edge.fromRouteId) === null,
      );
      return [{ routeIds: [startId], transitionIds: [], interrupted }];
    }
    const chains: Chain[] = [];
    for (const edge of usable) {
      const next = (direction === "forward" ? edge.toRouteId : edge.fromRouteId) as string;
      const nextVisited = new Set(visited);
      nextVisited.add(next);
      for (const tail of walk(direction, next, depth + 1, nextVisited)) {
        chains.push({
          routeIds:
            direction === "forward"
              ? [startId, ...tail.routeIds]
              : [...[...tail.routeIds].reverse(), startId],
          transitionIds:
            direction === "forward"
              ? [edge.id, ...tail.transitionIds]
              : [...[...tail.transitionIds].reverse(), edge.id],
          interrupted: tail.interrupted || edge.broken,
        });
        if (chains.length >= input.maxPaths) {
          return chains;
        }
      }
    }
    return chains;
  };

  const forward = walk("forward", input.routeId, 0, new Set([input.routeId]));
  const backward = walk("backward", input.routeId, 0, new Set([input.routeId]));

  const paths: JourneyPath[] = [];
  for (const before of backward) {
    for (const after of forward) {
      if (paths.length >= input.maxPaths) {
        return paths;
      }
      // `before` ends with the selected route and `after` starts with it.
      const routeIds = [...before.routeIds.slice(0, -1), ...after.routeIds];
      const transitionIds = [...before.transitionIds, ...after.transitionIds];
      if (transitionIds.length === 0) {
        continue;
      }
      paths.push({
        routeIds,
        transitionIds,
        interrupted: before.interrupted || after.interrupted,
      });
    }
  }
  // A route with no transitions at all still deserves an honest answer: no path.
  return paths.sort(
    (a, b) => b.routeIds.length - a.routeIds.length || a.routeIds.join(">").localeCompare(b.routeIds.join(">")),
  );
}

/**
 * Builds the cross-route journey around one route. Throws if the id is not a
 * known route, matching `buildRouteChart`.
 */
export function buildRouteJourney(
  result: WorkspaceResult,
  routeId: string,
  options: JourneyOptions = {},
): RouteJourney {
  const catalog = buildRouteCatalog(result);
  return buildRouteJourneyFromCatalog({ result, catalog, routeId, options });
}

/** The journey builder, reusing a catalog the caller already computed. */
export function buildRouteJourneyFromCatalog(input: {
  result: WorkspaceResult;
  catalog: RouteCatalog;
  routeId: string;
  options?: JourneyOptions;
}): RouteJourney {
  const options = input.options ?? {};
  const maxUpstreamDepth = options.maxUpstreamDepth ?? DEFAULTS.maxUpstreamDepth;
  const maxDownstreamDepth = options.maxDownstreamDepth ?? DEFAULTS.maxDownstreamDepth;
  const maxStops = options.maxStops ?? DEFAULTS.maxStops;
  const maxPaths = options.maxPaths ?? DEFAULTS.maxPaths;

  const selected = input.catalog.routes.find((route) => route.routeId === input.routeId);
  if (!selected) {
    throw new Error(`Unknown route: ${input.routeId}`);
  }

  const transitions = liftCrossRouteTransitions({
    graph: input.result.graph,
    catalog: input.catalog,
    includeApiCalls: options.includeApiCalls === true,
  });

  const outbound = new Map<string, JourneyTransition[]>();
  const inbound = new Map<string, JourneyTransition[]>();
  for (const transition of transitions) {
    const out = outbound.get(transition.fromRouteId) ?? [];
    out.push(transition);
    outbound.set(transition.fromRouteId, out);
    if (transition.toRouteId) {
      const into = inbound.get(transition.toRouteId) ?? [];
      into.push(transition);
      inbound.set(transition.toRouteId, into);
    }
  }

  const routeById = new Map(input.catalog.routes.map((route) => [route.routeId, route]));
  const distance = new Map<string, number>([[input.routeId, 0]]);
  const included = new Set<string>([input.routeId]);
  let truncated = false;

  /** Breadth-first walk in one direction, recording distance and transitions. */
  const walk = (direction: "downstream" | "upstream", maxDepth: number): number => {
    let reached = 0;
    let frontier = [input.routeId];
    for (let depth = 1; depth <= maxDepth; depth += 1) {
      const next: string[] = [];
      for (const current of frontier) {
        const edges = (direction === "downstream" ? outbound : inbound).get(current) ?? [];
        for (const transition of edges) {
          const neighbour =
            direction === "downstream" ? transition.toRouteId : transition.fromRouteId;
          if (!neighbour || !routeById.has(neighbour) || included.has(neighbour)) {
            continue;
          }
          if (included.size >= maxStops) {
            truncated = true;
            continue;
          }
          included.add(neighbour);
          distance.set(neighbour, direction === "downstream" ? depth : -depth);
          next.push(neighbour);
          reached = depth;
        }
      }
      if (next.length === 0) {
        break;
      }
      frontier = next;
    }
    return reached;
  };

  const downstreamDepth = walk("downstream", maxDownstreamDepth);
  const upstreamDepth = walk("upstream", maxUpstreamDepth);

  // The induced subgraph: every transition between two included stops, plus every
  // unresolved transition leaving one — those are the journey's dead ends and
  // matter most. Taken from the full transition set rather than from what the
  // walk happened to traverse, so a shortcut between two stops already in the
  // journey is never missing from the picture.
  const journeyTransitions = transitions
    .filter(
      (transition) =>
        included.has(transition.fromRouteId) &&
        (transition.toRouteId === null || included.has(transition.toRouteId)),
    )
    .sort(
      (a, b) =>
        (distance.get(a.fromRouteId) ?? 0) - (distance.get(b.fromRouteId) ?? 0) ||
        a.fromLabel.localeCompare(b.fromLabel) ||
        a.id.localeCompare(b.id),
    );

  const stops: JourneyStop[] = [...included]
    .map((id) => {
      const route = routeById.get(id) as RouteSummary;
      const hops = distance.get(id) ?? 0;
      const hasInbound = journeyTransitions.some((transition) => transition.toRouteId === id);
      const hasOutbound = journeyTransitions.some((transition) => transition.fromRouteId === id);
      const role: JourneyRole =
        id === input.routeId
          ? "selected"
          : !hasInbound
            ? "entry"
            : !hasOutbound
              ? "exit"
              : "waypoint";
      return stopFor(route, role, hops);
    })
    .sort((a, b) => a.distance - b.distance || a.label.localeCompare(b.label));

  const paths = enumeratePaths({
    routeId: input.routeId,
    outbound: new Map(
      [...outbound].map(([key, list]) => [
        key,
        list.filter((edge) => included.has(edge.fromRouteId)),
      ]),
    ),
    inbound: new Map(
      [...inbound].map(([key, list]) => [
        key,
        list.filter((edge) => edge.toRouteId !== null && included.has(edge.toRouteId)),
      ]),
    ),
    maxPaths,
    maxDepth: Math.max(maxUpstreamDepth, maxDownstreamDepth),
  });

  const brokenTransitions = journeyTransitions.filter((transition) => transition.broken);
  const unresolvedTransitions = journeyTransitions.filter(
    (transition) => transition.toRouteId === null && !transition.broken && !transition.external,
  );
  const externalTransitions = journeyTransitions.filter((transition) => transition.external);

  return {
    routeId: input.routeId,
    stops,
    transitions: journeyTransitions,
    entryPoints: stops.filter((stop) => stop.role === "entry").map((stop) => stop.routeId),
    deadEnds: stops.filter((stop) => stop.role === "exit").map((stop) => stop.routeId),
    paths,
    brokenTransitions,
    unresolvedTransitions,
    summary: {
      stops: stops.length,
      transitions: journeyTransitions.length,
      brokenTransitions: brokenTransitions.length,
      unresolvedTransitions: unresolvedTransitions.length,
      externalTransitions: externalTransitions.length,
      inbound: journeyTransitions.filter((transition) => transition.toRouteId === input.routeId)
        .length,
      outbound: journeyTransitions.filter(
        (transition) => transition.fromRouteId === input.routeId,
      ).length,
      upstreamDepth,
      downstreamDepth,
      truncated,
    },
  };
}

/** A cluster of stops that belong to one capability, for the app-wide chart. */
export interface FlowCluster {
  journeyId: string;
  capability: string;
  /**
   * Routes whose *primary* cluster this is. A route appears in exactly one
   * cluster, so a chart can lay the whole repository out in groups without
   * drawing the same route several times.
   */
  routeIds: string[];
  status: string | null;
}

export interface AppFlowChart {
  scan: AssuranceGraph["scan"];
  /** Every route in the repository, as a journey stop. */
  stops: JourneyStop[];
  /** Every cross-route transition in the repository. */
  transitions: JourneyTransition[];
  /** Capability clusters, so a large chart can be laid out in groups. */
  clusters: FlowCluster[];
  /** Routes nothing navigates to — where a session can start. */
  entryPoints: string[];
  /** Routes with no outward transition. */
  deadEnds: string[];
  /** Routes with no cross-route transition at all, in or out. */
  isolated: string[];
  /** Routes that landed in no capability cluster, so nothing is left off a chart. */
  unclustered: string[];
  summary: {
    routes: number;
    transitions: number;
    brokenTransitions: number;
    unresolvedTransitions: number;
    externalTransitions: number;
    clusters: number;
    entryPoints: number;
    deadEnds: number;
    isolated: number;
  };
}

/**
 * The whole-repository flow chart: every route and every cross-route transition
 * in one graph, clustered by capability.
 *
 * This is the wide view `buildRouteJourney` deliberately is not — one route's
 * neighbourhood versus the entire product — and it is what a reader needs when
 * the question is "show me how this app actually fits together".
 */
export function buildAppFlowChart(
  result: WorkspaceResult,
  options: { includeApiCalls?: boolean } = {},
): AppFlowChart {
  const catalog = buildRouteCatalog(result);
  const transitions = liftCrossRouteTransitions({
    graph: result.graph,
    catalog,
    includeApiCalls: options.includeApiCalls === true,
  });

  const hasInbound = new Set(
    transitions.filter((t) => t.toRouteId).map((t) => t.toRouteId as string),
  );
  const hasOutbound = new Set(transitions.map((t) => t.fromRouteId));

  const stops = catalog.routes
    .map((route) => {
      const inbound = hasInbound.has(route.routeId);
      const outbound = hasOutbound.has(route.routeId);
      const role: JourneyRole = !inbound && outbound ? "entry" : inbound && !outbound ? "exit" : "waypoint";
      return stopFor(route, role, 0);
    })
    .sort((a, b) => a.kind.localeCompare(b.kind) || a.label.localeCompare(b.label));

  const routeIds = new Set(catalog.routes.map((route) => route.routeId));
  const rollupByJourneyId = new Map(
    result.rollup.journeys.map((journey) => [journey.journeyId, journey.status as string]),
  );

  // A journey pulls in everything reachable from its seeds, so one route can be a
  // member of several. For layout each route needs exactly one home: the journey
  // whose cluster key the route's own path derives to, falling back to the first
  // journey that contains it.
  const journeysContaining = new Map<string, Array<{ id: string; clusterKey: string }>>();
  const orderedJourneys = [...result.journeys].sort((a, b) =>
    a.capability.localeCompare(b.capability),
  );
  for (const journey of orderedJourneys) {
    for (const nodeId of journey.orderedNodeIds) {
      if (!routeIds.has(nodeId)) continue;
      const list = journeysContaining.get(nodeId) ?? [];
      list.push({ id: journey.id, clusterKey: journey.clusterKey });
      journeysContaining.set(nodeId, list);
    }
  }
  const primaryJourneyByRoute = new Map<string, string>();
  for (const route of catalog.routes) {
    const candidates = journeysContaining.get(route.routeId) ?? [];
    if (candidates.length === 0) continue;
    const node = result.graph.byId[route.routeId];
    const ownKey = node ? clusterKeyForNode(node) : null;
    const own = ownKey ? candidates.find((candidate) => candidate.clusterKey === ownKey) : undefined;
    primaryJourneyByRoute.set(route.routeId, (own ?? candidates[0]).id);
  }

  const clusters: FlowCluster[] = orderedJourneys
    .map((journey) => ({
      journeyId: journey.id,
      capability: journey.capability,
      routeIds: journey.orderedNodeIds.filter(
        (nodeId) => primaryJourneyByRoute.get(nodeId) === journey.id,
      ),
      status: rollupByJourneyId.get(journey.id) ?? journey.status ?? null,
    }))
    .filter((cluster) => cluster.routeIds.length > 0);
  const unclustered = catalog.routes
    .filter((route) => !primaryJourneyByRoute.has(route.routeId))
    .map((route) => route.routeId);

  const isolated = catalog.routes
    .filter((route) => !hasInbound.has(route.routeId) && !hasOutbound.has(route.routeId))
    .map((route) => route.routeId);

  const brokenTransitions = transitions.filter((t) => t.broken).length;
  const unresolvedTransitions = transitions.filter(
    (t) => t.toRouteId === null && !t.broken && !t.external,
  ).length;
  const externalTransitions = transitions.filter((t) => t.external).length;
  const entryPoints = stops.filter((stop) => stop.role === "entry").map((stop) => stop.routeId);
  const deadEnds = stops.filter((stop) => stop.role === "exit").map((stop) => stop.routeId);

  return {
    scan: result.graph.scan,
    stops,
    transitions,
    clusters,
    entryPoints,
    deadEnds,
    isolated,
    unclustered,
    summary: {
      routes: stops.length,
      transitions: transitions.length,
      brokenTransitions,
      unresolvedTransitions,
      externalTransitions,
      clusters: clusters.length,
      entryPoints: entryPoints.length,
      deadEnds: deadEnds.length,
      isolated: isolated.length,
    },
  };
}
