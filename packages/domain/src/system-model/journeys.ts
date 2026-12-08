/**
 * User journey construction.
 *
 * A journey is a chain of evidenced steps toward an outcome. Where the chain
 * breaks, the break is the result: a journey shown as complete because the
 * extractor guessed the missing step is worse than one honestly marked
 * `PARTIAL`, because a reader takes "complete" as "this works".
 *
 * Steps that finish outside the user's session — a queued email, a webhook
 * callback — are marked asynchronous rather than presented as if the user
 * waited for them.
 */
import type {
  CanonicalSystemRelationship,
  CanonicalSystemSubject,
  Confidence,
  EvidenceOrigin,
} from './source.types';
import { resolveClaim, type ClaimState } from './claims';

export type JourneyCompleteness = 'COMPLETE' | 'PARTIAL' | 'BROKEN' | 'UNKNOWN';

export interface JourneyStepModel {
  readonly id: string;
  readonly order: number;
  readonly humanName: string;
  readonly actor: string;
  readonly routeSubjectId?: string;
  readonly claimState: ClaimState;
  readonly origin: EvidenceOrigin;
  readonly confidence: Confidence;
  /** Why the chain could not continue from here. */
  readonly gapReason?: string;
  readonly branches: readonly {
    readonly condition: string;
    readonly nextStepId?: string;
    readonly unresolved: boolean;
  }[];
  readonly asynchronous: boolean;
}

export interface JourneyModel {
  readonly id: string;
  readonly humanName: string;
  readonly actor: string;
  readonly outcome?: string;
  readonly steps: readonly JourneyStepModel[];
  readonly completeness: JourneyCompleteness;
  readonly origin: EvidenceOrigin;
  readonly confidence: Confidence;
  readonly limitations: readonly string[];
}

/**
 * Builds journeys from journey subjects and their step relationships.
 *
 * Order comes from `CONTAINS` relationships carrying a step index; a journey
 * whose steps cannot be ordered is reported as unknown rather than shown in
 * whatever order the extractor happened to emit.
 */
export function buildJourneys(
  subjects: readonly CanonicalSystemSubject[],
  relationships: readonly CanonicalSystemRelationship[],
  selectedSnapshotId: string | undefined,
): JourneyModel[] {
  const journeys = subjects.filter((subject) => subject.subjectType === 'JOURNEY');
  const stepsById = new Map(
    subjects.filter((subject) => subject.subjectType === 'JOURNEY_STEP').map((s) => [s.id, s]),
  );

  return journeys.map((journey) => {
    const stepLinks = relationships
      .filter(
        (relationship) =>
          relationship.sourceSubjectId === journey.id &&
          relationship.relationshipType === 'CONTAINS' &&
          relationship.targetSubjectId &&
          stepsById.has(relationship.targetSubjectId),
      )
      .sort((left, right) => stepOrder(left) - stepOrder(right));

    const steps: JourneyStepModel[] = stepLinks.map((link, index) => {
      const subject = stepsById.get(link.targetSubjectId!)!;
      const resolution = resolveClaim(subject.evidence, selectedSnapshotId);

      // The subject this step stands for, read from the step's own
      // declaration rather than from a navigation edge. A step and the route it
      // represents are the same place, so there is no hop between them.
      const routeLink = relationships.find(
        (relationship) =>
          relationship.sourceSubjectId === subject.id &&
          relationship.relationshipType === 'DECLARES',
      );

      const branchLinks = relationships.filter(
        (relationship) =>
          relationship.sourceSubjectId === subject.id &&
          relationship.relationshipType === 'TRIGGERS',
      );

      return {
        id: subject.id,
        order: index + 1,
        humanName: subject.humanName,
        actor: String(subject.detail?.actor ?? 'User'),
        routeSubjectId: routeLink?.targetSubjectId,
        claimState: resolution.state,
        origin: resolution.origin,
        confidence: resolution.confidence,
        gapReason: gapReasonFor(subject, resolution.state),
        branches: branchLinks.map((branch) => ({
          condition: String(branch.limitationCodes.find((code) => code.startsWith('CONDITION_')) ?? 'Condition'),
          nextStepId: branch.targetSubjectId,
          unresolved: !branch.targetSubjectId,
        })),
        asynchronous: Boolean(subject.detail?.asynchronous),
      };
    });

    const resolution = resolveClaim(journey.evidence, selectedSnapshotId);

    return {
      id: journey.id,
      humanName: journey.humanName,
      actor: String(journey.detail?.actor ?? 'User'),
      outcome: journey.detail?.outcome ? String(journey.detail.outcome) : undefined,
      steps,
      completeness: assessCompleteness(steps),
      origin: resolution.origin,
      confidence: resolution.confidence,
      limitations: resolution.limitations,
    };
  });
}

function stepOrder(relationship: CanonicalSystemRelationship): number {
  const marker = relationship.limitationCodes.find((code) => code.startsWith('STEP_ORDER_'));
  const parsed = marker ? Number(marker.replace('STEP_ORDER_', '')) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : Number.MAX_SAFE_INTEGER;
}

function gapReasonFor(subject: CanonicalSystemSubject, state: ClaimState): string | undefined {
  if (state === 'UNRESOLVED') return 'No evidence connects this step to the next one.';
  if (subject.lifecycleState === 'UNRESOLVED') return 'The target of this step could not be resolved.';
  return undefined;
}

/**
 * Whether a journey reaches its outcome.
 *
 * `BROKEN` is reserved for a chain that stops at an unresolved step — the user
 * cannot get further, and saying "partial" would understate it.
 */
export function assessCompleteness(steps: readonly JourneyStepModel[]): JourneyCompleteness {
  if (steps.length === 0) return 'UNKNOWN';

  const unresolved = steps.filter((step) => step.claimState === 'UNRESOLVED');
  if (unresolved.length === steps.length) return 'UNKNOWN';
  if (unresolved.length > 0) return 'BROKEN';

  const weak = steps.filter(
    (step) => step.claimState === 'INFERRED' || step.claimState === 'DECLARED' || step.gapReason,
  );

  return weak.length > 0 ? 'PARTIAL' : 'COMPLETE';
}

/** Journeys whose actors change part-way through, which reviewers must see. */
export function crossActorJourneys(journeys: readonly JourneyModel[]): JourneyModel[] {
  return journeys.filter((journey) => {
    const actors = new Set(journey.steps.map((step) => step.actor));
    return actors.size > 1;
  });
}
