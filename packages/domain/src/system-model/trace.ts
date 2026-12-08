/**
 * Tracing a path through the canonical model.
 *
 * "What happens after this screen?" is a question about execution, and the
 * model holds several kinds of relationship that look like execution and are
 * not. So the trace is deliberately narrow: it walks only the relationship
 * types it was asked to walk, and the presets below never include `IMPORTS`.
 *
 * An import made a symbol available. It did not run anything, and a trace that
 * followed imports would produce a long, confident chain from a page to a
 * database that nobody ever executes — the most damaging kind of wrong answer
 * this workspace can give.
 *
 * Three more rules the walk obeys:
 *
 * - **Unresolved ends the branch, visibly.** Where an edge's target could not
 *   be resolved, the trace records the termination and its literal instead of
 *   stopping quietly or skipping to something plausible.
 * - **Depth is a limit, not a silence.** A trace cut short says it was cut
 *   short, so a short chain is never read as a complete one.
 * - **Nothing found is not nothing there.** An empty result says no evidenced
 *   path was found — never that no dependency exists.
 */
import type {
  CanonicalSystemRelationship,
  CanonicalSystemSubject,
  SystemRelationshipType,
  SystemSubjectType,
} from './source.types';

export type TraceDirection = 'DOWNSTREAM' | 'UPSTREAM' | 'BOTH';

/** The questions the canvas asks, each a named set of walking rules. */
export type TraceIntent =
  /** Everything reachable along behaviour relationships. */
  | 'DOWNSTREAM'
  /** What reaches this subject. */
  | 'UPSTREAM'
  /** Where the data goes: reads, writes and deletes. */
  | 'TO_DATA'
  /** Which external providers are reached. */
  | 'TO_INTEGRATION'
  /** Work that continues after the user leaves. */
  | 'ASYNC_WORK'
  /** Where authentication and authorization are evidenced on the path. */
  | 'ACCESS';

export interface TraceRequest {
  readonly startSubjectId: string;
  readonly intent?: TraceIntent;
  readonly direction?: TraceDirection;
  /** Overrides the intent's relationship set. `IMPORTS` is never implied. */
  readonly relationshipTypes?: readonly SystemRelationshipType[];
  /** Subject types that answer the question; reaching one records a terminal. */
  readonly targetSubjectTypes?: readonly SystemSubjectType[];
  readonly maxDepth?: number;
  /** A budget on hops, so one hub subject cannot walk the whole model. */
  readonly maxHops?: number;
}

export interface TraceHop {
  readonly relationshipId: string;
  readonly sourceSubjectId: string;
  readonly targetSubjectId?: string;
  /** The literal the extractor could not resolve. Never dropped. */
  readonly unresolvedTargetRef?: string;
  readonly relationshipType: SystemRelationshipType;
  readonly origin: CanonicalSystemRelationship['origin'];
  readonly confidence: CanonicalSystemRelationship['confidence'];
  readonly inferred: boolean;
  readonly runtimeObserved: boolean;
  readonly limitationCodes: readonly string[];
  readonly evidenceIds: readonly string[];
  /** Hops away from the start. The first hop is 1. */
  readonly depth: number;
  /** True where the hop travels against the relationship's own direction. */
  readonly reversed: boolean;
}

export interface TraceUnresolvedTermination {
  readonly relationshipId: string;
  readonly sourceSubjectId: string;
  readonly unresolvedTargetRef?: string;
}

export interface TraceResult {
  readonly startSubjectId: string;
  readonly intent: TraceIntent;
  readonly direction: TraceDirection;
  /** Every subject on the trace, including the start. */
  readonly subjectIds: readonly string[];
  readonly hops: readonly TraceHop[];
  /** Subjects of a type the question was looking for. */
  readonly terminalSubjectIds: readonly string[];
  /** Branches that ended at a target the extractor could not resolve. */
  readonly unresolvedTerminations: readonly TraceUnresolvedTermination[];
  /** True when a depth or hop budget stopped the walk before it finished. */
  readonly truncated: boolean;
  readonly limitationCodes: readonly string[];
}

/**
 * Relationships that describe something happening at run time.
 *
 * `IMPORTS` and `DEPENDS_ON` are absent on purpose, and `CONTAINS` with them:
 * containment is structure, not execution.
 */
export const RUNTIME_RELATIONSHIPS: readonly SystemRelationshipType[] = [
  'NAVIGATES',
  'REDIRECTS',
  'SUBMITS',
  'INVOKES',
  'HANDLES',
  'CALLS',
  'TRIGGERS',
  'PUBLISHES',
  'CONSUMES',
  'SCHEDULES',
  'RECEIVES_WEBHOOK',
  'SENDS_WEBHOOK',
  'READS',
  'WRITES',
  'DELETES',
  'USES',
  'STORES_IN',
  'TRANSFERS_TO',
];

/** Relationships that move data. `USES` stays `USES`; it is never upgraded. */
export const DATA_RELATIONSHIPS: readonly SystemRelationshipType[] = [
  'NAVIGATES',
  'REDIRECTS',
  // A submission is the one navigation-shaped edge that definitely carries what
  // a person typed, which is what a data trace is following.
  'SUBMITS',
  'INVOKES',
  'CALLS',
  'TRIGGERS',
  'READS',
  'WRITES',
  'DELETES',
  'STORES_IN',
  'TRANSFERS_TO',
];

/** Relationships that decide or enforce who may do something. */
export const ACCESS_RELATIONSHIPS: readonly SystemRelationshipType[] = [
  'NAVIGATES',
  'REDIRECTS',
  'HANDLES',
  'CALLS',
  'AUTHENTICATES_WITH',
  'AUTHORIZES',
  'ENFORCES',
  'VALIDATES',
];

const DATA_SUBJECT_TYPES: readonly SystemSubjectType[] = ['DATA_STORE', 'DATA_ENTITY'];
const INTEGRATION_SUBJECT_TYPES: readonly SystemSubjectType[] = ['EXTERNAL_INTEGRATION', 'WEBHOOK'];
const ASYNC_SUBJECT_TYPES: readonly SystemSubjectType[] = [
  'QUEUE',
  'BACKGROUND_JOB',
  'SCHEDULE',
  'EVENT_PRODUCER',
  'EVENT_CONSUMER',
];
const ACCESS_SUBJECT_TYPES: readonly SystemSubjectType[] = [
  'AUTH_PROVIDER',
  'ACCESS_CONTROL',
  'ROLE',
  'PERMISSION',
];

interface IntentRules {
  readonly relationshipTypes: readonly SystemRelationshipType[];
  readonly targetSubjectTypes?: readonly SystemSubjectType[];
  readonly direction: TraceDirection;
}

const INTENT_RULES: Readonly<Record<TraceIntent, IntentRules>> = {
  DOWNSTREAM: { relationshipTypes: RUNTIME_RELATIONSHIPS, direction: 'DOWNSTREAM' },
  UPSTREAM: { relationshipTypes: RUNTIME_RELATIONSHIPS, direction: 'UPSTREAM' },
  TO_DATA: {
    relationshipTypes: DATA_RELATIONSHIPS,
    targetSubjectTypes: DATA_SUBJECT_TYPES,
    direction: 'DOWNSTREAM',
  },
  TO_INTEGRATION: {
    relationshipTypes: RUNTIME_RELATIONSHIPS,
    targetSubjectTypes: INTEGRATION_SUBJECT_TYPES,
    direction: 'DOWNSTREAM',
  },
  ASYNC_WORK: {
    relationshipTypes: RUNTIME_RELATIONSHIPS,
    targetSubjectTypes: ASYNC_SUBJECT_TYPES,
    direction: 'DOWNSTREAM',
  },
  ACCESS: {
    relationshipTypes: ACCESS_RELATIONSHIPS,
    targetSubjectTypes: ACCESS_SUBJECT_TYPES,
    direction: 'DOWNSTREAM',
  },
};

export const DEFAULT_TRACE_DEPTH = 6;
const DEFAULT_MAX_HOPS = 400;

export function isTraceIntent(value: string | undefined): value is TraceIntent {
  return value !== undefined && value in INTENT_RULES;
}

/**
 * Walks the model from one subject.
 *
 * Breadth-first, so the shortest evidenced route to anything is the one
 * reported, and each subject is expanded once — which is what stops a cycle
 * between two services from walking forever.
 */
export function traceSubject(
  subjects: readonly CanonicalSystemSubject[],
  relationships: readonly CanonicalSystemRelationship[],
  request: TraceRequest,
): TraceResult {
  const rules = INTENT_RULES[request.intent ?? 'DOWNSTREAM'];
  const intent = request.intent ?? 'DOWNSTREAM';
  const direction = request.direction ?? rules.direction;
  const maxDepth = Math.max(1, request.maxDepth ?? DEFAULT_TRACE_DEPTH);
  const maxHops = Math.max(1, request.maxHops ?? DEFAULT_MAX_HOPS);

  const allowed = new Set<SystemRelationshipType>(
    request.relationshipTypes ?? rules.relationshipTypes,
  );
  const targetTypes = new Set<SystemSubjectType>(
    request.targetSubjectTypes ?? rules.targetSubjectTypes ?? [],
  );

  const byId = new Map(subjects.map((subject) => [subject.id, subject]));
  const limitations = new Set<string>();

  if (!byId.has(request.startSubjectId)) {
    return {
      startSubjectId: request.startSubjectId,
      intent,
      direction,
      subjectIds: [],
      hops: [],
      terminalSubjectIds: [],
      unresolvedTerminations: [],
      truncated: false,
      // The subject is not in this projection. That may be visibility, or it
      // may be a stale link; either way nothing about the system is claimed.
      limitationCodes: ['TRACE_START_SUBJECT_NOT_IN_THIS_MODEL'],
    };
  }

  const outgoing = new Map<string, CanonicalSystemRelationship[]>();
  const incoming = new Map<string, CanonicalSystemRelationship[]>();

  for (const relationship of relationships) {
    if (!allowed.has(relationship.relationshipType)) continue;
    push(outgoing, relationship.sourceSubjectId, relationship);
    if (relationship.targetSubjectId) push(incoming, relationship.targetSubjectId, relationship);
  }

  const visited = new Set<string>([request.startSubjectId]);
  const hops: TraceHop[] = [];
  const terminals = new Set<string>();
  const unresolved: TraceUnresolvedTermination[] = [];
  let truncated = false;

  let frontier: string[] = [request.startSubjectId];

  for (let depth = 1; depth <= maxDepth && frontier.length > 0; depth += 1) {
    const next: string[] = [];

    for (const subjectId of frontier) {
      const forward = direction === 'UPSTREAM' ? [] : (outgoing.get(subjectId) ?? []);
      const backward = direction === 'DOWNSTREAM' ? [] : (incoming.get(subjectId) ?? []);

      for (const relationship of forward) {
        if (hops.length >= maxHops) {
          truncated = true;
          break;
        }

        hops.push(toHop(relationship, depth, false));

        if (!relationship.targetSubjectId) {
          // The branch ends here, and says what it was reaching for. This is
          // the honest end of a trace, not a missing one.
          unresolved.push({
            relationshipId: relationship.id,
            sourceSubjectId: relationship.sourceSubjectId,
            unresolvedTargetRef: relationship.unresolvedTargetRef,
          });
          limitations.add('TRACE_ENDED_AT_UNRESOLVED_TARGET');
          continue;
        }

        const target = byId.get(relationship.targetSubjectId);
        if (!target) continue;
        if (targetTypes.has(target.subjectType)) terminals.add(target.id);
        if (visited.has(target.id)) continue;

        visited.add(target.id);
        next.push(target.id);
      }

      for (const relationship of backward) {
        if (hops.length >= maxHops) {
          truncated = true;
          break;
        }

        hops.push(toHop(relationship, depth, true));

        const source = byId.get(relationship.sourceSubjectId);
        if (!source) continue;
        if (targetTypes.has(source.subjectType)) terminals.add(source.id);
        if (visited.has(source.id)) continue;

        visited.add(source.id);
        next.push(source.id);
      }
    }

    if (depth === maxDepth && next.length > 0) truncated = true;
    frontier = next;
  }

  if (truncated) limitations.add('TRACE_TRUNCATED_AT_LIMIT');
  if (hops.length === 0) {
    // No evidenced path. That is a statement about the evidence, and the
    // interface has to repeat it in those words rather than as "no dependency".
    limitations.add('NO_EVIDENCED_PATH_FOUND');
  }
  if (targetTypes.size > 0 && terminals.size === 0 && hops.length > 0) {
    limitations.add('TRACE_FOUND_NO_SUBJECT_OF_THE_REQUESTED_KIND');
  }

  return {
    startSubjectId: request.startSubjectId,
    intent,
    direction,
    subjectIds: [...visited],
    hops,
    terminalSubjectIds: [...terminals],
    unresolvedTerminations: unresolved,
    truncated,
    limitationCodes: [...limitations].sort(),
  };
}

function toHop(
  relationship: CanonicalSystemRelationship,
  depth: number,
  reversed: boolean,
): TraceHop {
  return {
    relationshipId: relationship.id,
    sourceSubjectId: relationship.sourceSubjectId,
    targetSubjectId: relationship.targetSubjectId,
    unresolvedTargetRef: relationship.unresolvedTargetRef,
    relationshipType: relationship.relationshipType,
    origin: relationship.origin,
    confidence: relationship.confidence,
    inferred: relationship.inferred,
    runtimeObserved: relationship.runtimeObserved,
    limitationCodes: relationship.limitationCodes,
    evidenceIds: relationship.evidence.map((item) => item.id),
    depth,
    reversed,
  };
}

/* ------------------------------------------------------------------ lenses */

/** The lenses over the canonical graph. Each is a filter, never a new model. */
export type SystemLens = 'ARCHITECTURE' | 'RUNTIME' | 'DATA' | 'ACCESS';

export interface LensDefinition {
  readonly relationshipTypes?: readonly SystemRelationshipType[];
  readonly subjectTypes?: readonly SystemSubjectType[];
}

/**
 * What each lens draws.
 *
 * A lens narrows what is shown. It never changes what a relationship means, and
 * it never adds one: the runtime lens hides `IMPORTS` because an import is not
 * behaviour, not because imports stopped existing.
 */
export const LENS_DEFINITIONS: Readonly<Record<SystemLens, LensDefinition>> = {
  ARCHITECTURE: {},
  RUNTIME: {
    relationshipTypes: RUNTIME_RELATIONSHIPS,
    subjectTypes: [
      'APPLICATION',
      'ROUTE',
      'ROUTE_GROUP',
      'API_ENDPOINT',
      'SERVER_ACTION',
      'RPC_PROCEDURE',
      'GRAPHQL_OPERATION',
      'SERVICE',
      'QUEUE',
      'BACKGROUND_JOB',
      'SCHEDULE',
      'WEBHOOK',
      'EVENT_PRODUCER',
      'EVENT_CONSUMER',
      'EXTERNAL_INTEGRATION',
      'DATA_STORE',
      'DATA_ENTITY',
    ],
  },
  DATA: {
    relationshipTypes: DATA_RELATIONSHIPS,
    subjectTypes: [
      'ROUTE',
      'API_ENDPOINT',
      'SERVER_ACTION',
      'SERVICE',
      'BACKGROUND_JOB',
      'DATA_STORE',
      'DATA_ENTITY',
      'EXTERNAL_INTEGRATION',
    ],
  },
  ACCESS: {
    relationshipTypes: ACCESS_RELATIONSHIPS,
    subjectTypes: [
      'ROUTE',
      'API_ENDPOINT',
      'SERVER_ACTION',
      'SERVICE',
      'AUTH_PROVIDER',
      'ACCESS_CONTROL',
      'ROLE',
      'PERMISSION',
    ],
  },
};

export function isSystemLens(value: string | undefined): value is SystemLens {
  return value !== undefined && value in LENS_DEFINITIONS;
}

function push(
  map: Map<string, CanonicalSystemRelationship[]>,
  key: string,
  value: CanonicalSystemRelationship,
): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}
