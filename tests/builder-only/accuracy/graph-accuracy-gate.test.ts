/**
 * The accuracy gate for the Canonical Application Graph.
 *
 * Recall is gated here, not merely reported, and that is the whole design. The
 * page-accuracy gate beside this one gates precision alone for a defensible
 * reason — a screen that omits something is incomplete, a screen that shows
 * something which is not there is a lie — but applied to the graph that rule has
 * a hole you can drive a release through. A resolver that resolves nothing has
 * perfect precision. It asserts no false relationship because it asserts none.
 *
 * That is not a thought experiment. Components imported through a path alias
 * resolved to nothing for as long as this feature existed, so pages reported
 * themselves as rendering nothing at all, and every precision gate in the
 * repository stayed green throughout: each surviving claim was true, and almost
 * nothing survived.
 *
 * So both numbers are asserted, per dimension rather than averaged, because one
 * number lets strong route discovery hide weak navigation resolution — and on
 * screen every claim looks equally confident whichever way it was derived.
 */
import { describe, expect, test } from 'vitest';

import {
  combineScores,
  scoreScenario,
  ACCURACY_DIMENSIONS,
} from '../../../packages/analysis/src/builder-only/accuracy/graph-accuracy';
import type { CorpusScore } from '../../../packages/analysis/src/builder-only/accuracy/graph-accuracy';
import { buildSystemModel } from '../../../packages/analysis/src/system-model';
import {
  checkGraphInvariants,
  projectApplicationKnowledgeGraph,
} from '../../../packages/domain/src/application-knowledge';
import { allSystemDomainsAvailable } from '../../../packages/domain/src/system-model';
import type { SystemModelBundle } from '../../../packages/domain/src/system-model';
import { FIXTURES } from './graph-fixtures';
import { KNOWN_GAPS, SCENARIOS } from './graph-corpus';

/**
 * The thresholds, per dimension.
 *
 * Deliberately not all 1.00. A threshold set where the implementation happens to
 * sit measures nothing, and a threshold of 1.00 everywhere invites the next
 * person to delete an expectation rather than fix a resolver. These are the
 * levels the supported profile is expected to hold, and `KNOWN_GAPS` records what
 * stands between the current numbers and 1.00.
 */
const THRESHOLDS: Readonly<Record<string, { precision: number; recall: number }>> = {
  SUBJECTS: { precision: 1, recall: 1 },
  RELATIONSHIPS: { precision: 1, recall: 0.9 },
  // A destination that must stay unresolved is the easiest thing in the corpus to
  // get wrong in the dangerous direction, so it is held at 1.00: guessing one is
  // indistinguishable from a fact once it is drawn on a map.
  UNRESOLVED: { precision: 1, recall: 1 },
  BROKEN: { precision: 1, recall: 1 },
  EVIDENCE: { precision: 1, recall: 1 },
  DERIVATION: { precision: 1, recall: 1 },
};

function bundleFor(id: string): SystemModelBundle {
  const files = FIXTURES[id]?.();
  if (!files) throw new Error(`No fixture for scenario ${id}`);

  const snapshotId = `snp_${id}`;
  const model = buildSystemModel({
    tenantId: 'tnt_corpus',
    projectId: 'prj_corpus',
    snapshotId,
    files,
    repositoryName: id,
    commitSha: 'c0rpu5',
    now: () => new Date('2026-09-19T00:00:00.000Z'),
  });

  return {
    tenantId: 'tnt_corpus',
    projectId: 'prj_corpus',
    snapshot: { snapshotId, commitSha: 'c0rpu5' },
    subjects: model.subjects,
    relationships: model.relationships,
    declarations: [],
    extractors: model.extractionRuns,
    findings: [],
    domains: allSystemDomainsAvailable(),
    calculatedAt: '2026-09-19T00:00:00.000Z',
  };
}

function score(): CorpusScore {
  return combineScores(
    SCENARIOS.map((scenario) =>
      scoreScenario(scenario, projectApplicationKnowledgeGraph(bundleFor(scenario.id))),
    ),
  );
}

const corpus = score();

describe('every scenario', () => {
  test.each(SCENARIOS.map((scenario) => scenario.id))('%s satisfies the graph invariants', (id) => {
    const report = checkGraphInvariants(projectApplicationKnowledgeGraph(bundleFor(id)));

    expect(report.violations.map((violation) => violation.code)).toEqual([]);
  });

  test.each(SCENARIOS.map((scenario) => scenario.id))('%s is deterministic', (id) => {
    const first = JSON.stringify(projectApplicationKnowledgeGraph(bundleFor(id)));
    const second = JSON.stringify(projectApplicationKnowledgeGraph(bundleFor(id)));

    expect(first).toBe(second);
  });
});

describe('accuracy thresholds', () => {
  test.each(ACCURACY_DIMENSIONS)('%s meets its precision threshold', (dimension) => {
    const bucket = corpus.overall[dimension];
    const threshold = THRESHOLDS[dimension]!;

    expect(bucket.precision).toBeGreaterThanOrEqual(threshold.precision);
  });

  test.each(ACCURACY_DIMENSIONS)('%s meets its recall threshold', (dimension) => {
    const bucket = corpus.overall[dimension];
    const threshold = THRESHOLDS[dimension]!;

    expect(bucket.recall).toBeGreaterThanOrEqual(threshold.recall);
  });

  /**
   * The assertion the rest of the gate is built to protect.
   *
   * Without it every threshold above can be satisfied by a corpus that expects
   * nothing, since both precision and recall are defined as 1 over an empty
   * expectation set. A gate that passes on an empty corpus is not a gate.
   */
  test('the corpus actually expects things, in every dimension that has a threshold', () => {
    expect(corpus.overall.SUBJECTS.expected).toBeGreaterThan(20);
    expect(corpus.overall.RELATIONSHIPS.expected).toBeGreaterThan(15);
    expect(corpus.overall.UNRESOLVED.expected).toBeGreaterThan(1);
    expect(corpus.overall.BROKEN.expected).toBeGreaterThan(1);
    expect(corpus.overall.EVIDENCE.expected).toBeGreaterThan(10);
    expect(corpus.overall.DERIVATION.expected).toBeGreaterThan(5);
  });

  test('no scenario reports an offence', () => {
    // Printed, not counted. A gate failure has to say which claim broke, or the
    // next person re-derives it from a number.
    expect(corpus.offences).toEqual([]);
  });
});

describe('a resolver that claims nothing cannot pass', () => {
  /**
   * The gate, pointed at an empty graph.
   *
   * This is the failure mode that shipped: perfect precision over no claims at
   * all. If this test ever passes, the gate has stopped measuring anything and
   * every number above it is decoration.
   */
  const empty = combineScores(
    SCENARIOS.map((scenario) =>
      scoreScenario(scenario, {
        version: '1.0.0',
        projectId: 'prj_corpus',
        snapshotId: 'snp_empty',
        subjects: [],
        relationships: [],
        coverage: [],
      }),
    ),
  );

  test('scores perfect precision, which is exactly why precision alone is not enough', () => {
    expect(empty.overall.RELATIONSHIPS.precision).toBe(1);
    expect(empty.overall.SUBJECTS.precision).toBe(1);
  });

  test('scores zero recall, and therefore fails', () => {
    expect(empty.overall.RELATIONSHIPS.recall).toBe(0);
    expect(empty.overall.SUBJECTS.recall).toBe(0);

    expect(empty.overall.RELATIONSHIPS.recall).toBeLessThan(
      THRESHOLDS.RELATIONSHIPS!.recall,
    );
    expect(empty.overall.SUBJECTS.recall).toBeLessThan(THRESHOLDS.SUBJECTS!.recall);
  });
});

describe('a resolver that guesses cannot pass either', () => {
  /**
   * The opposite failure. A graph that resolved the computed destination to
   * whichever route looked closest would satisfy recall on the relationships it
   * found, so the unresolved dimension has to catch it — and it has to say what
   * went wrong in words, because "unresolved recall 0.5" tells a reader nothing.
   */
  test('resolving a run-time destination is reported as such', () => {
    const scenario = SCENARIOS.find((candidate) => candidate.id === 'client-navigation')!;
    const graph = projectApplicationKnowledgeGraph(bundleFor('client-navigation'));

    const guessed = {
      ...graph,
      relationships: graph.relationships.map((relationship) =>
        relationship.unresolvedTarget?.includes('${') === true
          ? {
              ...relationship,
              targetId: graph.subjects[0]!.id,
              unresolvedTarget: undefined,
              derivation: 'PROVEN' as const,
            }
          : relationship,
      ),
    };

    const result = scoreScenario(scenario, guessed);

    expect(result.buckets.UNRESOLVED.recall).toBeLessThan(1);
    expect(result.offences.join('\n')).toContain('was resolved anyway');
  });
});

describe('the reported numbers', () => {
  /**
   * Printed on every run, so the final report quotes measurements rather than
   * recollections, and so a slow drift downward is visible before it becomes a
   * threshold breach.
   */
  test('are reported per dimension', () => {
    const lines = ACCURACY_DIMENSIONS.map((dimension) => {
      const bucket = corpus.overall[dimension];
      return `${dimension.padEnd(14)} precision ${bucket.precision.toFixed(3)}  recall ${bucket.recall.toFixed(
        3,
      )}  expected ${bucket.expected}  found ${bucket.truePositive}  missed ${bucket.falseNegative}  wrong ${bucket.falsePositive}`;
    });

    console.log(`\nCanonical Application Graph accuracy\n${lines.join('\n')}`);

    expect(lines).toHaveLength(ACCURACY_DIMENSIONS.length);
  });

  test('known gaps are declared rather than deleted', () => {
    // An expectation removed to make a gate pass is a requirement quietly
    // abandoned. Anything the graph does not yet do is named here instead.
    expect(Object.keys(KNOWN_GAPS).length).toBeGreaterThan(0);

    for (const [gap, reason] of Object.entries(KNOWN_GAPS)) {
      expect(gap.length).toBeGreaterThan(0);
      expect(reason.length).toBeGreaterThan(40);
    }
  });
});
