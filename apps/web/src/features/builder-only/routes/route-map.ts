/**
 * The map: one route, drawn as the chain it sits in.
 *
 * Upwards, what contains it — the application, then its route groups and
 * layouts, outermost first. Sideways, what was found leading to it. Downwards,
 * what it sets in motion, followed a fixed number of steps and no further.
 *
 * Bounded on every axis. A route in a large application can have hundreds of
 * neighbours and a map that drew them all would be unreadable at exactly the
 * size where somebody needs one, so each level is capped and every cap is
 * counted: the map reports how many subjects it drew out of how many it
 * reached, and a capped level says how many it left out. A reader who
 * believes they have seen everything will act on that belief.
 *
 * The graph is only read. Nothing here decides what a relationship means
 * beyond the verb shown on its edge.
 */
import type {
  KnowledgeDerivationState,
  KnowledgeRelationshipDto,
  SystemRelationshipType,
  SystemSubjectType,
} from '@procli/contracts';
import {
  ROUTE_KIND_LABELS,
  projectFocusedRoute,
  type RouteIndex,
} from '@procli/analysis/builder-only/routes';

/** The most neighbours drawn beneath any one node. */
export const MAP_CHILD_LIMIT = 4;
/** The most arrivals drawn beside the route. */
export const MAP_INBOUND_LIMIT = 4;

export interface MapNode {
  /** Absent where the source reached for something nothing resolves. */
  readonly subjectId?: string;
  readonly label: string;
  /** What kind of thing this is, in words. */
  readonly typeLabel: string;
  readonly type?: SystemSubjectType;
  readonly derivation: KnowledgeDerivationState;
  /** True when this node is itself a route, so the map can recentre on it. */
  readonly isRoute: boolean;
  readonly unresolved: boolean;
}

export interface MapBranch {
  /** The verb on the edge leading into this node. */
  readonly edge: string;
  readonly edgeDerivation: KnowledgeDerivationState;
  readonly node: MapNode;
  readonly children: readonly MapBranch[];
  /** Neighbours of this node that exist and were not drawn. */
  readonly hiddenChildren: number;
}

export interface RouteMap {
  readonly containers: readonly MapNode[];
  readonly route: MapNode;
  readonly inbound: readonly MapBranch[];
  readonly hiddenInbound: number;
  readonly outbound: readonly MapBranch[];
  readonly hiddenOutbound: number;
  /** Subjects drawn, the route included. */
  readonly shown: number;
  /** Subjects reached within the depth, drawn or not. */
  readonly reached: number;
}

/** Relationships that say where something sits rather than what it does. */
const STRUCTURAL = new Set<SystemRelationshipType>([
  'CONTAINS',
  'DECLARES',
  'INHERITS',
  'EXPORTS',
  'EVIDENCED_BY',
  'PROVES',
  'TESTED_BY',
  'TESTS',
  'IMPORTS',
]);

const TYPE_LABELS: Partial<Record<SystemSubjectType, string>> = {
  ACTION: 'Action',
  API_ENDPOINT: 'API endpoint',
  APPLICATION: 'Application',
  BACKGROUND_JOB: 'Background job',
  COMPONENT: 'Component',
  SHARED_COMPONENT: 'Shared component',
  DATA_STORE: 'Data store',
  DATA_ENTITY: 'Data entity',
  DATA_OPERATION: 'Data operation',
  EXTERNAL_INTEGRATION: 'External integration',
  EXTERNAL_BOUNDARY: 'External boundary',
  LAYOUT: 'Layout',
  ROUTE: 'Route',
  ROUTE_GROUP: 'Route group',
  ROUTE_HANDLER: 'Route handler',
  SERVER_ACTION: 'Server action',
  SERVICE: 'Service',
  SCREEN: 'Screen',
  QUEUE: 'Queue',
  VALIDATION: 'Validation',
  UNRESOLVED_TARGET: 'Not resolved',
};

export function subjectTypeLabel(type: SystemSubjectType | undefined): string {
  if (!type) return 'Not resolved';
  return (
    TYPE_LABELS[type] ??
    type
      .toLowerCase()
      .replace(/_/g, ' ')
      .replace(/^./, (first) => first.toUpperCase())
  );
}

/** The edge verb, in the reader's words: `RENDERS` reads as "renders". */
export function edgeVerb(type: SystemRelationshipType): string {
  if (type === 'UNRESOLVED_REFERENCE_TO') return 'may lead to';
  if (type === 'STORES_IN') return 'stores in';
  if (type === 'CONDITIONALLY_DISPLAYS') return 'may display';
  return type.toLowerCase().replace(/_/g, ' ');
}

function byId(left: KnowledgeRelationshipDto, right: KnowledgeRelationshipDto): number {
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

function nodeFor(index: RouteIndex, subjectId: string | undefined, fallback: string): MapNode {
  const subject = subjectId ? index.subjects.get(subjectId) : undefined;
  const route = subjectId ? index.bySubjectId.get(subjectId) : undefined;

  if (!subject && !route) {
    return {
      subjectId: undefined,
      label: fallback,
      typeLabel: 'Not resolved',
      derivation: 'UNKNOWN',
      isRoute: false,
      unresolved: true,
    };
  }

  // A page or an endpoint is known by its address; a layout, a loading state
  // or an error boundary shares its address with the page it wraps, so it is
  // known by its name, with the address beneath.
  const addressed = route !== undefined && (route.kind === 'PAGE' || route.kind === 'API');
  const address = route ? (route.urlPath ?? route.path) : undefined;

  return {
    subjectId,
    label: addressed ? address! : (subject?.humanName ?? route?.humanName ?? fallback),
    typeLabel: route
      ? addressed
        ? (subject?.humanName ?? ROUTE_KIND_LABELS[route.kind])
        : `${ROUTE_KIND_LABELS[route.kind]} · ${address}`
      : subjectTypeLabel(subject?.type),
    type: subject?.type,
    derivation: subject?.derivation ?? route?.derivation ?? 'UNKNOWN',
    isRoute: route !== undefined,
    unresolved: false,
  };
}

/**
 * The map of one route, or nothing when the subject is not a route.
 *
 * "This is not a route" and "this route has no neighbours" are different
 * answers, and the caller has to be able to tell them apart.
 */
export function buildRouteMap(
  index: RouteIndex,
  subjectId: string,
  depth: number,
): RouteMap | undefined {
  const focus = projectFocusedRoute(index, subjectId, { maxPerBand: 12 });
  if (!focus) return undefined;

  // Each subject is drawn once. A cycle — a page that links to a page that
  // links back — would otherwise repeat until the depth ran out.
  const seen = new Set<string>([subjectId]);
  let shown = 1;
  let reached = 1;

  const containers = (focus.bands.find((band) => band.key === 'LAYOUTS')?.items ?? []).map(
    (item) => nodeFor(index, item.subjectId, item.label),
  );
  for (const container of containers) {
    if (container.subjectId) seen.add(container.subjectId);
  }
  shown += containers.length;
  reached += containers.length;

  function branchesFrom(fromId: string, remaining: number): { branches: MapBranch[]; hidden: number } {
    const outgoing = [...(index.outgoing.get(fromId) ?? [])]
      .filter((relationship) => !STRUCTURAL.has(relationship.type))
      .filter((relationship) => !relationship.targetId || !seen.has(relationship.targetId))
      .sort(byId);

    reached += outgoing.length;
    const drawn = outgoing.slice(0, MAP_CHILD_LIMIT);
    for (const relationship of drawn) {
      if (relationship.targetId) seen.add(relationship.targetId);
    }
    shown += drawn.length;

    const branches = drawn.map((relationship): MapBranch => {
      const node = nodeFor(
        index,
        relationship.targetId,
        relationship.unresolvedTarget ?? edgeVerb(relationship.type),
      );
      // Routes are not followed further: a route has its own map, one click
      // away, and following it here would draw its neighbourhood as though it
      // belonged to this one.
      const deeper =
        remaining > 1 && node.subjectId && !node.isRoute
          ? branchesFrom(node.subjectId, remaining - 1)
          : { branches: [], hidden: 0 };

      return {
        edge: edgeVerb(relationship.type),
        edgeDerivation: relationship.derivation,
        node,
        children: deeper.branches,
        hiddenChildren: deeper.hidden,
      };
    });

    return { branches, hidden: outgoing.length - drawn.length };
  }

  // Arrivals are the analysis layer's own inbound band, so the map, the
  // inspector and the table cannot disagree about what leads to a route.
  const inboundItems = (focus.bands.find((band) => band.key === 'INBOUND')?.items ?? []).filter(
    (item) => !item.subjectId || !seen.has(item.subjectId),
  );
  const inboundTotal = focus.bands.find((band) => band.key === 'INBOUND')?.total ?? 0;
  const inboundDrawn = inboundItems.slice(0, MAP_INBOUND_LIMIT);
  for (const item of inboundDrawn) if (item.subjectId) seen.add(item.subjectId);
  shown += inboundDrawn.length;
  reached += Math.max(inboundTotal, inboundItems.length);

  const inbound = inboundDrawn.map(
    (item): MapBranch => ({
      edge: item.relationshipType ? edgeVerb(item.relationshipType) : 'leads here',
      edgeDerivation: item.derivation ?? 'UNKNOWN',
      node: nodeFor(index, item.subjectId, item.unresolvedTarget ?? item.label),
      children: [],
      hiddenChildren: 0,
    }),
  );

  const outbound = branchesFrom(subjectId, Math.max(1, depth));

  return {
    containers,
    route: { ...nodeFor(index, subjectId, focus.route.humanName), typeLabel: focus.route.humanName },
    inbound,
    hiddenInbound: Math.max(inboundTotal, inboundItems.length) - inboundDrawn.length,
    outbound: outbound.branches,
    hiddenOutbound: outbound.hidden,
    shown,
    reached,
  };
}
