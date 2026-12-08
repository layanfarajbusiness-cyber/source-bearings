/**
 * The accuracy gate for data flow.
 *
 * Recall is gated here, not merely reported, and that is the whole design. A
 * walk that establishes nothing has perfect precision: it asserts no false
 * step because it asserts no step. Under a precision-only gate it scores 1.00
 * and ships, and the Data Flow page renders a catalogue of flows with one
 * input and nowhere to go — which looks like an application nobody wired up
 * rather than like an analysis that failed.
 *
 * So both numbers are asserted, per dimension rather than averaged, because
 * one number lets strong input extraction hide weak lineage tracking — and on
 * screen every claim looks equally confident whichever way it was derived.
 *
 * Two counts are gated at zero and reported separately, because a ratio hides
 * them: steps the corpus said must not exist and that were asserted anyway,
 * and steps the corpus expected that are nowhere in the flow. A flow that
 * invents one step is worse than a flow that finds nothing.
 */
import { describe, expect, test } from 'vitest';

import {
  DATA_FLOW_DIMENSIONS,
  combineDataFlowScores,
  scoreDataFlowScenario,
} from '../../../packages/analysis/src/builder-only/accuracy/data-flow-accuracy';
import type { DataFlowCorpusScore } from '../../../packages/analysis/src/builder-only/accuracy/data-flow-accuracy';
import { buildDataFlowCorpus } from '../data-flow/corpus';
import { DATA_FLOW_SCENARIOS, KNOWN_GAPS } from './data-flow-corpus';

/**
 * The thresholds, per dimension.
 *
 * Deliberately not all 1.00 everywhere — a threshold set where the
 * implementation happens to sit measures nothing. These are the levels the
 * supported profile is expected to hold, and `KNOWN_GAPS` records what stands
 * between the current numbers and 1.00.
 *
 * `UNRESOLVED` is held at 1.00 in both directions: a boundary that must stay
 * unresolved is the easiest thing in the corpus to get wrong in the dangerous
 * direction, because a guessed destination is indistinguishable from a fact
 * once it is drawn on a diagram.
 */
const THRESHOLDS: Readonly<Record<string, { precision: number; recall: number }>> = {
  INPUTS: { precision: 1, recall: 1 },
  VALIDATIONS: { precision: 1, recall: 1 },
  TRANSFORMATIONS: { precision: 1, recall: 1 },
  CALLS: { precision: 1, recall: 1 },
  LINEAGE: { precision: 1, recall: 1 },
  STORES: { precision: 1, recall: 1 },
  OUTPUTS: { precision: 1, recall: 1 },
  UNRESOLVED: { precision: 1, recall: 1 },
};

function scoreCorpus(): DataFlowCorpusScore {
  const corpus = buildDataFlowCorpus();

  return combineDataFlowScores(
    DATA_FLOW_SCENARIOS.map((scenario) =>
      scoreDataFlowScenario(
        scenario,
        corpus.extraction.flows.find((record) => record.flow.name.includes(scenario.flow))?.flow,
      ),
    ),
  );
}

const SCORE = scoreCorpus();

describe('the data-flow accuracy gate', () => {
  test('every scenario in the corpus was traced', () => {
    expect(SCORE.scenarios).toHaveLength(DATA_FLOW_SCENARIOS.length);
    expect(
      SCORE.offences.filter((offence) => offence.includes('no flow matching')),
    ).toEqual([]);
  });

  for (const dimension of DATA_FLOW_DIMENSIONS) {
    test(`${dimension} meets its precision and recall thresholds`, () => {
      const bucket = SCORE.overall[dimension];
      const threshold = THRESHOLDS[dimension] as { precision: number; recall: number };

      expect(
        bucket.precision,
        `${dimension} precision ${bucket.precision.toFixed(3)} — ${SCORE.offences.join('; ')}`,
      ).toBeGreaterThanOrEqual(threshold.precision);

      expect(
        bucket.recall,
        `${dimension} recall ${bucket.recall.toFixed(3)} — ${SCORE.offences.join('; ')}`,
      ).toBeGreaterThanOrEqual(threshold.recall);
    });
  }

  test('nothing was invented', () => {
    expect(SCORE.inventedSteps, SCORE.offences.join('; ')).toBe(0);
  });

  test('nothing was silently dropped', () => {
    expect(SCORE.droppedSteps, SCORE.offences.join('; ')).toBe(0);
  });

  test('a corpus that expected something is not satisfied by an empty flow', () => {
    // The property the whole harness rests on. A scorer that returned perfect
    // marks for a flow with no steps would make every threshold above
    // meaningless, so the failure mode is exercised directly.
    const empty = scoreDataFlowScenario(DATA_FLOW_SCENARIOS[0]!, undefined);

    expect(empty.buckets.INPUTS.recall).toBe(0);
    expect(empty.buckets.STORES.recall).toBe(0);
    expect(empty.droppedSteps).toBeGreaterThan(0);
  });

  test('records what it does not yet measure', () => {
    // A gate with no stated gaps is a gate nobody has read. The list is here so
    // the distance to 1.00 is work somebody can pick up rather than a number
    // nobody can explain.
    expect(KNOWN_GAPS.length).toBeGreaterThan(0);
    for (const gap of KNOWN_GAPS) expect(gap.length).toBeGreaterThan(40);
  });
});

describe('the reported numbers', () => {
  test('are reported per dimension', () => {
    const lines = DATA_FLOW_DIMENSIONS.map((dimension) => {
      const bucket = SCORE.overall[dimension];
      return [
        dimension.padEnd(16),
        `precision ${bucket.precision.toFixed(3)}`,
        `recall ${bucket.recall.toFixed(3)}`,
        `expected ${String(bucket.expected)}`,
        `found ${String(bucket.truePositive)}`,
        `missed ${String(bucket.falseNegative)}`,
        `wrong ${String(bucket.falsePositive)}`,
      ].join('  ');
    });

    console.log(['', 'Data Flow accuracy', ...lines, ''].join('\n'));
    expect(lines).toHaveLength(DATA_FLOW_DIMENSIONS.length);
  });
});
