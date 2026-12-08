/**
 * Journeys somebody wrote down.
 *
 * A declaration is a statement of intent: this is the path we meant to build,
 * for this actor, ending here. It is worth showing — it is often the only
 * place the *why* of a sequence is recorded anywhere — and it is not evidence
 * that the path exists.
 *
 * So declared journeys stay in their own lane the whole way. They carry their
 * own source marker, each step says whether the route it names resolved to a
 * screen in this snapshot, and a step that did not resolve keeps the name the
 * declaration gave it rather than being dropped. A declaration silently
 * trimmed to the steps that happen to match would read as a shorter intention
 * than anybody had.
 */
import type { ExperienceDeclaredJourneyDto } from '@procli/contracts';

import type { JourneyIndex } from './experience-index';
import type { JourneyCompleteness, JourneyRecord, JourneyStepRecord } from './types';

export const DECLARED_LIMITATIONS = {
  /** The step names a route that is not a screen in this snapshot. */
  STEP_UNMATCHED: 'A_DECLARED_STEP_NAMES_A_ROUTE_THAT_IS_NOT_A_SCREEN_HERE',
  /** Nothing in the source establishes the move between two declared steps. */
  ORDER_DECLARED_NOT_EVIDENCED: 'THE_ORDER_OF_THESE_STEPS_IS_DECLARED_NOT_EVIDENCED',
} as const;

const DECLARED_ENDING_SUMMARY =
  'This is where the declaration says the journey ends. Whether the source reaches it is a separate question, answered by the extracted paths.';

/**
 * How complete a declaration is against the snapshot.
 *
 * `COMPLETE` is never awarded here. A declaration matching every screen proves
 * the screens exist, not that a person can move between them — that claim
 * belongs to an extracted path, and awarding it to a declaration is exactly
 * how a plan turns into a report of working software.
 */
function assessDeclaration(steps: readonly JourneyStepRecord[]): JourneyCompleteness {
  if (steps.length === 0) return 'UNKNOWN';
  if (steps.some((step) => step.derivation === 'BROKEN')) return 'BROKEN';
  if (steps.every((step) => step.screenId === undefined)) return 'UNKNOWN';
  return 'PARTIAL';
}

export function toDeclaredJourneyRecords(
  index: JourneyIndex,
  declared: readonly ExperienceDeclaredJourneyDto[] = index.model.declaredJourneys,
): JourneyRecord[] {
  return declared.map((journey) => {
    const steps: JourneyStepRecord[] = journey.steps
      .slice()
      .sort((left, right) => left.order - right.order)
      .map((step, position) => {
        const screen = step.screenId ? index.screensById.get(step.screenId) : undefined;

        const limitationCodes = [
          ...(screen ? [] : [DECLARED_LIMITATIONS.STEP_UNMATCHED]),
          ...(position > 0 ? [DECLARED_LIMITATIONS.ORDER_DECLARED_NOT_EVIDENCED] : []),
        ];

        return {
          id: `${journey.id}:step-${step.order}`,
          order: position + 1,
          screenId: screen?.id,
          routeSubjectId: step.routeSubjectId,
          // The declaration's own words where no screen matched, so the
          // intention survives even when the snapshot does not carry it.
          screenName: screen?.humanName ?? step.humanName,
          routePattern: screen?.routePattern,
          applicationName: screen?.applicationName,
          reconstructed: screen?.reconstructed ?? false,
          branches: [],
          derivation: step.derivation,
          limitationCodes: limitationCodes.sort(),
        };
      });

    const first = steps[0];
    const last = steps[steps.length - 1];

    return {
      id: journey.id,
      // The declaration's own name, kept verbatim. This is the one place a
      // journey carries a business name, and it does so because a person
      // wrote it, not because a path was interpreted.
      name: journey.humanName,
      source: 'DECLARED' as const,
      actor: journey.actor,
      startScreenId: first?.screenId,
      startScreenName: first?.screenName ?? 'Start not named',
      endScreenId: last?.screenId,
      endScreenName: last?.screenName,
      ending: 'OUTCOME_REACHED' as const,
      endingSummary: journey.outcome
        ? `Declared outcome: ${journey.outcome}. ${DECLARED_ENDING_SUMMARY}`
        : DECLARED_ENDING_SUMMARY,
      steps,
      stepCount: steps.length,
      branchCount: 0,
      unresolvedCount: steps.filter((step) => step.screenId === undefined).length,
      completeness: assessDeclaration(steps),
      applicationSubjectId: first?.screenId
        ? index.screensById.get(first.screenId)?.applicationSubjectId
        : undefined,
      applicationName: first?.applicationName,
      derivation: journey.derivation,
      limitationCodes: [
        ...new Set([
          ...journey.limitationCodes,
          ...steps.flatMap((step) => step.limitationCodes),
        ]),
      ].sort(),
      haystack: [
        journey.humanName,
        journey.actor,
        journey.outcome ?? '',
        ...steps.map((step) => `${step.screenName} ${step.routePattern ?? ''}`),
      ]
        .join(' | ')
        .toLowerCase(),
    };
  });
}
