/**
 * The accuracy gate for gaps, reconciliation and duplication.
 *
 * Recall is gated here, not merely reported, and that is the whole design. An
 * analyzer that finds nothing has perfect precision: it reports no false
 * defect because it reports no defect. Under a precision-only gate it scores
 * 1.00 and ships, and the Gaps page renders an application with nothing wrong
 * with it — which is the most flattering wrong answer a diagnostic product can
 * give, and the one nobody questions.
 *
 * So both numbers are asserted, per dimension rather than averaged, because
 * one number lets strong broken-reference detection hide weak reconciliation —
 * and on screen every finding looks equally confident whichever analyzer
 * produced it.
 *
 * Four counts are gated at zero and reported separately, because a ratio hides
 * them. The one that matters most is `unknownsCalledDefects`: a finding whose
 * own evidence says the reference could not be followed, carrying the
 * strongest classification the product has. That is the failure this entire
 * phase exists to prevent, and it is checked against the findings themselves
 * rather than against a corpus entry, so it catches an analyzer nobody wrote
 * an expectation for.
 */
import { describe, expect, test } from 'vitest';

import {
  GAP_DIMENSIONS,
  classificationMix,
  scoreGapAnalysis,
} from '../../../packages/analysis/src/builder-only/accuracy/gaps-accuracy';
import { groupGapFindings } from '../../../packages/domain/src/application-knowledge';
import { buildGapCorpus, fullyResolvedSourceFiles } from '../gaps/corpus';
import { GAP_EXPECTATIONS, KNOWN_GAPS } from './gaps-corpus';

/**
 * The thresholds, per dimension.
 *
 * Deliberately not all 1.00: a threshold set where the implementation happens
 * to sit measures nothing. These are the levels the supported profile is
 * expected to hold, and `KNOWN_GAPS` records what stands between the current
 * numbers and 1.00.
 *
 * `CONFIRMED_DEFECTS` is held at 1.00 for precision and never moves. A false
 * confirmed defect sends somebody to change working code on Procli's word, and
 * there is no amount of recall that buys that back.
 */
const THRESHOLDS: Readonly<Record<string, { precision: number; recall: number }>> = {
  CONFIRMED_DEFECTS: { precision: 1, recall: 1 },
  PROBABLE_CONCERNS: { precision: 1, recall: 1 },
  INFORMATIONAL: { precision: 1, recall: 1 },
  RECONCILIATION: { precision: 1, recall: 1 },
  DUPLICATION: { precision: 1, recall: 1 },
  REACHABILITY: { precision: 1, recall: 1 },
};

const CORPUS = buildGapCorpus();
const GROUPS = groupGapFindings({ findings: CORPUS.analysis.findings });
const SCORE = scoreGapAnalysis({
  findings: CORPUS.analysis.findings,
  groups: GROUPS,
  expect: GAP_EXPECTATIONS,
});

describe('the gap accuracy gate', () => {
  test('the corpus produced findings at all', () => {
    // An analyzer that emits nothing must not pass by producing no false
    // positives. This is the assertion that stops that.
    expect(CORPUS.analysis.findings.length).toBeGreaterThan(5);
  });

  for (const dimension of GAP_DIMENSIONS) {
    test(`${dimension} meets its precision and recall thresholds`, () => {
      const bucket = SCORE.buckets[dimension];
      const threshold = THRESHOLDS[dimension] ?? { precision: 1, recall: 1 };

      expect({
        dimension,
        precision: Number(bucket.precision.toFixed(3)),
        recall: Number(bucket.recall.toFixed(3)),
        offences: SCORE.offences.filter((offence) => offence.includes(dimension)),
      }).toMatchObject({
        precision: expect.any(Number) as number,
        recall: expect.any(Number) as number,
      });

      expect(bucket.precision).toBeGreaterThanOrEqual(threshold.precision);
      expect(bucket.recall).toBeGreaterThanOrEqual(threshold.recall);
    });
  }

  test('nothing the corpus forbids was asserted', () => {
    expect(SCORE.falsePositives).toEqual([]);
  });

  test('nothing the corpus expects is missing', () => {
    expect(SCORE.falseNegatives).toEqual([]);
  });

  test('no unknown is reported as a confirmed defect', () => {
    // The failure this phase exists to prevent, gated at zero and never
    // averaged against anything.
    expect(SCORE.unknownsCalledDefects).toEqual([]);
  });

  test('one root cause is never reported as more than one row', () => {
    expect(SCORE.duplicatedFindings).toEqual([]);
  });

  test('the classification mix is reported for review', () => {
    const mix = classificationMix(CORPUS.analysis.findings);

    // Not a threshold. It is the number somebody reads to see whether the
    // analyzers have started calling everything a defect, and an application
    // really can have none.
    expect(Object.values(mix).reduce((total, value) => total + value, 0)).toBe(
      CORPUS.analysis.findings.length,
    );
    expect(mix.CONFIRMED_DEFECT).toBeGreaterThan(0);
    expect(mix.INFORMATIONAL).toBeGreaterThan(0);
  });

  test('the known gaps are recorded rather than hidden', () => {
    expect(KNOWN_GAPS.length).toBeGreaterThan(0);
    for (const gap of KNOWN_GAPS) expect(gap.length).toBeGreaterThan(40);
  });
});

/**
 * The same application with its one computed destination removed.
 *
 * This is the half of the reachability rule the default corpus cannot test. A
 * single unfollowable link makes every "unreachable" verdict unsound, so with
 * it present the honest answer is always "no inbound path was established".
 * Take it away and the same page becomes a proof — and if the analyzer says
 * the same thing in both worlds, one of the two answers is wrong.
 */
describe('reachability under complete coverage', () => {
  const resolved = buildGapCorpus(fullyResolvedSourceFiles());

  test('a page nothing reaches is proven unreachable once nothing is unresolved', () => {
    const findings = resolved.analysis.findings.filter(
      (finding) => finding.category === 'REACHABILITY',
    );

    const auditLog = findings.find((finding) => finding.title.includes('Audit log'));

    expect(auditLog?.subcategory).toBe('PROVEN_UNREACHABLE_ROUTE');
    expect(auditLog?.classification).toBe('CONFIRMED_DEFECT');
    expect(auditLog?.limitationCodes).toEqual([]);
  });

  test('the same page is only a question while something is unresolved', () => {
    const auditLog = CORPUS.analysis.findings.find(
      (finding) =>
        finding.category === 'REACHABILITY' && finding.title.includes('Audit log'),
    );

    expect(auditLog?.subcategory).toBe('NO_INBOUND_PATH_ESTABLISHED');
    expect(auditLog?.classification).toBe('PROBABLE_CONCERN');
    expect(auditLog?.limitationCodes.length).toBeGreaterThan(0);
  });
});
