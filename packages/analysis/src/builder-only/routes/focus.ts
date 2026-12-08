/**
 * One route's neighbourhood, and nothing more.
 *
 * The design fixes the default scope of any graph a reader is shown: the
 * route, its containing layouts, immediate inbound paths, immediate actions
 * and immediate downstream dependencies. "Immediate" is not by itself a bound
 * — a route that fifteen hundred others link to has an immediate inbound band
 * of fifteen hundred — so each band is capped.
 *
 * A capped band says it is capped and reports the total it drew from. A
 * silently truncated band is the worse failure: the reader believes they have
 * seen everything that reaches this route, and acts on it.
 */
import type {
  KnowledgeDerivationState,
  KnowledgeRelationshipDto,
  SystemRelationshipType,
} from '@procli/contracts';

import type { RouteIndex, RouteRecord } from './types';

export const DEFAULT_FOCUS_BAND_LIMIT = 12;

export type FocusBandKey = 'LAYOUTS' | 'INBOUND' | 'ACTIONS' | 'DOWNSTREAM';

export interface FocusItem {
  readonly subjectId?: string;
  readonly label: string;
  readonly relationshipType?: KnowledgeRelationshipDto['type'];
  readonly derivation?: KnowledgeDerivationState;
  /** What the source was reaching for where nothing could be followed. */
  readonly unresolvedTarget?: string;
}

export interface FocusBand {
  readonly key: FocusBandKey;
  readonly label: string;
  readonly items: readonly FocusItem[];
  /** How many there are in total, whether or not they were all drawn. */
  readonly total: number;
  readonly truncated: boolean;
}

export interface FocusedRoute {
  readonly route: RouteRecord;
  readonly bands: readonly FocusBand[];
  /** The route plus every drawn item: what a canvas would have to render. */
  readonly nodeCount: number;
}

const BAND_LABELS: Readonly<Record<FocusBandKey, string>> = {
  LAYOUTS: 'Contained by',
  INBOUND: 'Reached from',
  ACTIONS: 'Actions this route is wired to',
  DOWNSTREAM: 'Immediate downstream',
};

/**
 * The three bands, typed against the vocabulary.
 *
 * These were sets of bare strings. A set of bare strings keeps compiling after
 * the vocabulary changes beneath it and simply matches nothing, so a band that
 * should have listed every screen leading here would render empty — and an
 * empty band reads as "nothing reaches this route", which is a claim about the
 * application rather than about the analysis. Typing them makes a vocabulary
 * change a build failure instead of a quiet lie.
 */

/** Relationships that mean somebody arrives here. */
const INBOUND_TYPES = new Set<SystemRelationshipType>([
  'NAVIGATES',
  'REDIRECTS',
  'SUBMITS',
  'INVOKES',
  'HANDLES',
  'CALLS',
  'TRIGGERS',
  'RENDERS',
  'SENDS_WEBHOOK',
]);

/** Relationships that mean this route sets something in motion. */
const ACTION_TYPES = new Set<SystemRelationshipType>([
  'TRIGGERS',
  'SUBMITS',
  'INVOKES',
  'CALLS',
  'EMITS',
  'PUBLISHES',
  'SENDS_WEBHOOK',
]);

/** Relationships that say where a route sits rather than what it reaches. */
const STRUCTURAL_TYPES = new Set<SystemRelationshipType>([
  'CONTAINS',
  'DECLARES',
  'INHERITS',
  'EXPORTS',
  'AUTHENTICATES_WITH',
  'AUTHORIZES',
  'ENFORCES',
]);

function byRelationshipId(
  left: KnowledgeRelationshipDto,
  right: KnowledgeRelationshipDto,
): number {
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

function band(
  key: FocusBandKey,
  items: readonly FocusItem[],
  limit: number,
): FocusBand {
  return {
    key,
    label: BAND_LABELS[key],
    items: items.slice(0, limit),
    total: items.length,
    truncated: items.length > limit,
  };
}

/**
 * The bounded neighbourhood of one route.
 *
 * Returns nothing for a subject that is not an entry point, rather than an
 * empty projection: "this is not a route" and "this route has no neighbours"
 * are different answers and the caller has to be able to tell them apart.
 */
export function projectFocusedRoute(
  index: RouteIndex,
  subjectId: string,
  options: { maxPerBand?: number } = {},
): FocusedRoute | undefined {
  const route = index.bySubjectId.get(subjectId);
  if (!route) return undefined;

  const limit = Math.max(1, options.maxPerBand ?? DEFAULT_FOCUS_BAND_LIMIT);
  const inbound = [...(index.incoming.get(subjectId) ?? [])].sort(byRelationshipId);
  const outbound = [...(index.outgoing.get(subjectId) ?? [])].sort(byRelationshipId);

  // The application, then the layouts this route is drawn inside, outermost
  // first. Both are containment; keeping them in one band is what lets a
  // reader see where a route sits in one glance rather than two.
  const containers = [
    ...(route.applicationId ? [route.applicationId] : []),
    ...route.inheritedLayoutIds,
    ...route.routeGroupIds,
  ];

  const layouts: FocusItem[] = containers.map((id) => {
    const subject = index.subjects.get(id);
    return {
      subjectId: id,
      label: subject?.humanName ?? id,
      derivation: subject?.derivation,
    };
  });

  const toItem = (relationship: KnowledgeRelationshipDto, endpoint: 'source' | 'target'): FocusItem => {
    const otherId = endpoint === 'source' ? relationship.sourceId : relationship.targetId;
    const subject = otherId ? index.subjects.get(otherId) : undefined;

    return {
      subjectId: otherId,
      label: subject?.humanName ?? relationship.unresolvedTarget ?? relationship.type,
      relationshipType: relationship.type,
      derivation: relationship.derivation,
      unresolvedTarget: relationship.unresolvedTarget,
    };
  };

  const bands: FocusBand[] = [
    band('LAYOUTS', layouts, limit),
    band(
      'INBOUND',
      inbound
        .filter((relationship) => INBOUND_TYPES.has(relationship.type))
        .map((relationship) => toItem(relationship, 'source')),
      limit,
    ),
    band(
      'ACTIONS',
      outbound
        .filter((relationship) => ACTION_TYPES.has(relationship.type))
        .map((relationship) => toItem(relationship, 'target')),
      limit,
    ),
    band(
      'DOWNSTREAM',
      outbound
        .filter(
          (relationship) =>
            !ACTION_TYPES.has(relationship.type) && !STRUCTURAL_TYPES.has(relationship.type),
        )
        .map((relationship) => toItem(relationship, 'target')),
      limit,
    ),
  ];

  return {
    route,
    bands,
    nodeCount: 1 + bands.reduce((total, entry) => total + entry.items.length, 0),
  };
}
