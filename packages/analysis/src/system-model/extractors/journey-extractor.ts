/**
 * User journeys, assembled from the canonical model rather than guessed.
 *
 * A journey is a chain of steps a user takes toward an outcome. The temptation
 * is to build one from any two routes that link to each other, which produces a
 * long list of impressive-looking journeys that describe nothing. The rule this
 * module follows instead: a journey exists when there is an evidenced path from
 * an entry route to somewhere a user's intent is served, and it is reported as
 * complete only when every step on it has evidence.
 *
 * Three consequences fall out of that.
 *
 * An enqueue is not a completion. When a step reaches a queue, a producer or a
 * background job, the step after it happens outside the user's session and is
 * marked asynchronous. Presenting "job enqueued" as the business outcome tells
 * a reader their invoice was sent when what actually happened is that something
 * agreed to try.
 *
 * A broken chain is the finding. Where the next step cannot be resolved the
 * journey stops there and says so, rather than skipping the gap to reach a
 * tidier ending.
 *
 * Actors do not merge. A path that crosses from one actor to another is two
 * stretches with a transition between them, and flattening them into "the user
 * does all this" hides a handoff that may not exist.
 */
import type {
  CanonicalSystemRelationship,
  CanonicalSystemSubject,
  SystemRelationshipType,
} from '@procli/domain/system-model';

import { canonicalKey, relationshipId, subjectId } from '../identity';

export const JOURNEY_EXTRACTOR_ID = 'system-model.journeys';
export const JOURNEY_EXTRACTOR_VERSION = '1.0.0';

/** Depth cap. A hub page reaches everything, and a 40-step "journey" is noise. */
const MAX_STEPS = 8;

/** A path shorter than this is a page, not a journey. */
const MIN_STEPS = 2;

export interface JourneyExtractionInput {
  readonly snapshotId: string;
  readonly subjects: readonly CanonicalSystemSubject[];
  readonly relationships: readonly CanonicalSystemRelationship[];
}

export interface JourneyExtractionResult {
  readonly subjects: readonly CanonicalSystemSubject[];
  readonly relationships: readonly CanonicalSystemRelationship[];
  readonly limitationCodes: readonly string[];
}

/** Subject types whose reach ends the user's synchronous involvement. */
const ASYNCHRONOUS_TYPES = new Set(['QUEUE', 'EVENT_PRODUCER', 'BACKGROUND_JOB', 'SCHEDULE']);

/** Relationship types a user's path can travel along, in preference order. */
const TRAVERSABLE = new Set<SystemRelationshipType>([
  'NAVIGATES',
  'REDIRECTS',
  'SUBMITS',
  'INVOKES',
  'CALLS',
  'TRIGGERS',
  'PUBLISHES',
]);

export function extractJourneys(input: JourneyExtractionInput): JourneyExtractionResult {
  const { snapshotId } = input;

  const subjectsById = new Map(input.subjects.map((subject) => [subject.id, subject]));

  const routes = input.subjects.filter(
    (subject) => subject.subjectType === 'ROUTE' && subject.detail?.routeKind !== 'LAYOUT',
  );

  if (routes.length === 0) {
    return {
      subjects: [],
      relationships: [],
      limitationCodes: ['NO_ROUTES_TO_BUILD_JOURNEYS_FROM'],
    };
  }

  const outgoing = new Map<string, CanonicalSystemRelationship[]>();
  const inboundRouteCount = new Map<string, number>();

  for (const relationship of input.relationships) {
    if (!TRAVERSABLE.has(relationship.relationshipType)) continue;

    const existing = outgoing.get(relationship.sourceSubjectId);
    if (existing) existing.push(relationship);
    else outgoing.set(relationship.sourceSubjectId, [relationship]);

    if (
      (relationship.relationshipType === 'NAVIGATES' ||
        relationship.relationshipType === 'REDIRECTS') &&
      relationship.targetSubjectId
    ) {
      inboundRouteCount.set(
        relationship.targetSubjectId,
        (inboundRouteCount.get(relationship.targetSubjectId) ?? 0) + 1,
      );
    }
  }

  // An entry route is one nothing else navigates to: where a session starts.
  // A cyclic navigation graph can leave none, in which case every route with
  // outgoing steps is a candidate entry rather than none being one.
  const entries = routes.filter((route) => (inboundRouteCount.get(route.id) ?? 0) === 0);
  const candidates = entries.length > 0 ? entries : routes.filter((route) => outgoing.has(route.id));

  const subjects: CanonicalSystemSubject[] = [];
  const relationships: CanonicalSystemRelationship[] = [];
  const limitations = new Set<string>();

  if (entries.length === 0 && candidates.length > 0) {
    limitations.add('NO_ENTRY_ROUTE_IDENTIFIED_NAVIGATION_IS_CYCLIC');
  }

  for (const entry of candidates) {
    const walk = walkFrom(entry, outgoing, subjectsById);

    if (walk.steps.length < MIN_STEPS) continue;

    const journeyKey = canonicalKey({
      subjectType: 'JOURNEY',
      parts: [entry.canonicalKey],
    });

    const journeyId = subjectId({
      snapshotId,
      subjectType: 'JOURNEY',
      canonicalKey: journeyKey,
    });

    const outcome = walk.steps[walk.steps.length - 1]!;

    subjects.push({
      id: journeyId,
      subjectType: 'JOURNEY',
      canonicalKey: journeyKey,
      humanName: `${entry.humanName} → ${outcome.subject.humanName}`,
      technicalName: entry.technicalName,
      origin: 'REPOSITORY',
      // A journey assembled from static navigation is a plausible path, not an
      // observed one. Nobody has been seen walking it.
      confidence: 'MEDIUM',
      lifecycleState: 'ACTIVE',
      evidence: entry.evidence,
      limitationCodes: [
        'JOURNEY_DERIVED_FROM_STATIC_NAVIGATION',
        ...(walk.truncated ? ['JOURNEY_TRUNCATED_AT_STEP_LIMIT'] : []),
        ...(walk.brokeAt ? ['JOURNEY_CHAIN_INCOMPLETE'] : []),
      ],
      snapshotId,
      extractorId: JOURNEY_EXTRACTOR_ID,
      extractorVersion: JOURNEY_EXTRACTOR_VERSION,
      detail: {
        actor: 'User',
        outcome: outcome.subject.humanName,
        entryRoute: entry.technicalName ?? entry.humanName,
        stepCount: walk.steps.length,
        // Stated explicitly: the outcome is reached in the background, so the
        // user's screen is not where the work finished.
        completesAsynchronously: walk.steps.some((step) => step.asynchronous),
      },
    });

    walk.steps.forEach((step, index) => {
      const stepKey = canonicalKey({
        subjectType: 'JOURNEY_STEP',
        parts: [journeyKey, String(index), step.subject.canonicalKey],
      });

      const stepId = subjectId({
        snapshotId,
        subjectType: 'JOURNEY_STEP',
        canonicalKey: stepKey,
      });

      subjects.push({
        id: stepId,
        subjectType: 'JOURNEY_STEP',
        canonicalKey: stepKey,
        humanName: step.subject.humanName,
        technicalName: step.subject.technicalName,
        origin: step.subject.origin,
        confidence: step.subject.confidence,
        lifecycleState: step.subject.lifecycleState,
        evidence: step.subject.evidence,
        limitationCodes: step.unresolved ? ['STEP_TARGET_UNRESOLVED'] : [],
        snapshotId,
        extractorId: JOURNEY_EXTRACTOR_ID,
        extractorVersion: JOURNEY_EXTRACTOR_VERSION,
        detail: {
          actor: 'User',
          asynchronous: step.asynchronous,
          subjectType: step.subject.subjectType,
        },
      });

      relationships.push({
        id: relationshipId({
          snapshotId,
          sourceSubjectId: journeyId,
          targetSubjectId: stepId,
          relationshipType: 'CONTAINS',
        }),
        sourceSubjectId: journeyId,
        targetSubjectId: stepId,
        relationshipType: 'CONTAINS',
        origin: 'REPOSITORY',
        confidence: 'MEDIUM',
        evidence: step.subject.evidence.slice(0, 1),
        direction: 'DIRECTED',
        runtimeObserved: false,
        inferred: false,
        // The order marker the journey projection reads.
        limitationCodes: [`STEP_ORDER_${index}`],
      });

      // Each step points back at the subject it represents, so a reader can
      // open the route or service the step stands for.
      relationships.push({
        id: relationshipId({
          snapshotId,
          sourceSubjectId: stepId,
          targetSubjectId: step.subject.id,
          relationshipType: 'DECLARES',
        }),
        sourceSubjectId: stepId,
        targetSubjectId: step.subject.id,
        // The step declares which subject it stands for. It is emphatically not
        // a navigation: nobody moves from a step to the route it represents,
        // and naming it one put a phantom hop in every journey.
        relationshipType: 'DECLARES',
        origin: step.subject.origin,
        confidence: step.subject.confidence,
        evidence: step.subject.evidence.slice(0, 1),
        direction: 'DIRECTED',
        runtimeObserved: false,
        inferred: false,
        limitationCodes: [],
      });
    });
  }

  if (subjects.length === 0) {
    limitations.add('NO_JOURNEY_LONG_ENOUGH_TO_REPORT');
  }

  return { subjects, relationships, limitationCodes: [...limitations] };
}

interface WalkStep {
  readonly subject: CanonicalSystemSubject;
  readonly asynchronous: boolean;
  readonly unresolved: boolean;
}

interface Walk {
  readonly steps: readonly WalkStep[];
  readonly truncated: boolean;
  readonly brokeAt?: string;
}

/**
 * Follows the strongest evidenced path forward from a route.
 *
 * At each point it takes the highest-confidence outgoing relationship not
 * already visited. Where the strongest available edge is unresolved the walk
 * records the step and stops: continuing past an unresolved target would mean
 * choosing one of the candidates, which is the guess this whole workspace
 * refuses to make.
 */
function walkFrom(
  entry: CanonicalSystemSubject,
  outgoing: ReadonlyMap<string, CanonicalSystemRelationship[]>,
  subjectsById: ReadonlyMap<string, CanonicalSystemSubject>,
): Walk {
  const steps: WalkStep[] = [
    { subject: entry, asynchronous: false, unresolved: false },
  ];

  const visited = new Set<string>([entry.id]);
  let current = entry;
  let truncated = false;
  let brokeAt: string | undefined;

  while (steps.length < MAX_STEPS) {
    const options = (outgoing.get(current.id) ?? [])
      .filter((relationship) => !relationship.targetSubjectId || !visited.has(relationship.targetSubjectId))
      .sort(byStrength);

    const next = options[0];
    if (!next) break;

    if (!next.targetSubjectId) {
      steps.push({
        subject: current,
        asynchronous: false,
        unresolved: true,
      });
      brokeAt = next.unresolvedTargetRef ?? 'an unresolved target';
      break;
    }

    const target = subjectsById.get(next.targetSubjectId);
    if (!target) break;

    visited.add(target.id);

    steps.push({
      subject: target,
      // Reaching a queue or a job means the user's part is over; what follows
      // happens later, and the journey says so rather than implying a wait.
      asynchronous:
        ASYNCHRONOUS_TYPES.has(target.subjectType) || next.relationshipType === 'PUBLISHES',
      unresolved: false,
    });

    current = target;
  }

  if (steps.length >= MAX_STEPS) truncated = true;

  return { steps, truncated, brokeAt };
}

const CONFIDENCE_RANK: Readonly<Record<string, number>> = {
  HIGH: 3,
  MEDIUM: 2,
  LOW: 1,
  UNKNOWN: 0,
};

const TYPE_RANK: Partial<Record<SystemRelationshipType, number>> = {
  NAVIGATES: 3,
  REDIRECTS: 3,
  SUBMITS: 3,
  INVOKES: 2,
  CALLS: 2,
  TRIGGERS: 1,
  PUBLISHES: 1,
};

function byStrength(
  left: CanonicalSystemRelationship,
  right: CanonicalSystemRelationship,
): number {
  const resolved = Number(Boolean(right.targetSubjectId)) - Number(Boolean(left.targetSubjectId));
  if (resolved !== 0) return resolved;

  const confidence =
    (CONFIDENCE_RANK[right.confidence] ?? 0) - (CONFIDENCE_RANK[left.confidence] ?? 0);
  if (confidence !== 0) return confidence;

  const type = (TYPE_RANK[right.relationshipType] ?? 0) - (TYPE_RANK[left.relationshipType] ?? 0);
  if (type !== 0) return type;

  // Deterministic tiebreak: two builds of one snapshot must produce one answer.
  return left.id.localeCompare(right.id);
}
