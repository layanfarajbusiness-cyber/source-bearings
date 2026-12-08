/**
 * Journey construction: what gets traced, where it stops, and what it is
 * allowed to be called.
 *
 * The rule under test throughout is that a journey is a description of a route
 * sequence and never an interpretation of it. A path through `/checkout` is
 * "a path from / to Checkout — Success", not "the customer conversion
 * journey": the folder is a folder, and the second name is a claim about
 * intent that nothing in the repository makes.
 *
 * The second rule is that "complete" is expensive. It is awarded only to a
 * path whose start is established, whose every step resolved, and whose ending
 * is an outcome rather than the place the evidence ran out.
 */
import { describe, expect, test } from 'vitest';

import { buildBuilderOnlyExperience } from '@procli/domain/application-knowledge';
import {
  DISCOVERY_DEFAULTS,
  buildJourneyIndex,
  discoverJourneys,
} from '@procli/analysis/builder-only/journeys';
import type { JourneyRecord } from '@procli/analysis/builder-only/journeys';

import { buildCorpus, sourceFiles } from './corpus';

function journeys(): JourneyRecord[] {
  const corpus = buildCorpus();
  const model = buildBuilderOnlyExperience(corpus.bundle, { pages: corpus.pages });
  return [...discoverJourneys(buildJourneyIndex(model)).journeys];
}

describe('what is traced', () => {
  const found = journeys();

  test('every path begins at an evidenced entry point', () => {
    const corpus = buildCorpus();
    const model = buildBuilderOnlyExperience(corpus.bundle, { pages: corpus.pages });
    const entries = new Set(model.entryPoints.map((point) => point.screenId));

    expect(entries.size).toBeGreaterThan(0);

    for (const journey of found) {
      // The screen the path starts on is one the model established as a place
      // a person can start — not merely wherever the walk happened to begin.
      expect(entries.has(journey.startScreenId!)).toBe(true);
      expect(journey.steps[0]?.arrivedBy).toBeUndefined();
    }
  });

  test('consecutive steps are joined by the transition the connector names', () => {
    const corpus = buildCorpus();
    const model = buildBuilderOnlyExperience(corpus.bundle, { pages: corpus.pages });
    const byId = new Map(model.transitions.map((transition) => [transition.id, transition]));

    for (const journey of found) {
      for (let position = 1; position < journey.steps.length; position += 1) {
        const transition = byId.get(journey.steps[position]!.arrivedBy!.transitionId);

        // Not "the orders are 1..n" — that is true by construction. This is
        // that each step really is reachable from the one before it.
        expect(transition?.fromStateId).toBe(journey.steps[position - 1]!.stateId);
        expect(transition?.toStateId).toBe(journey.steps[position]!.stateId);
      }
    }
  });

  test('every step after the first says what brought the person there', () => {
    for (const journey of found) {
      for (const step of journey.steps.slice(1)) {
        expect(step.arrivedBy).toBeDefined();
        expect(step.arrivedBy!.label.length).toBeGreaterThan(0);
        expect(step.arrivedBy!.transitionId).toBeTruthy();
      }
    }
  });

  test('every connector carries the evidence behind it', () => {
    for (const journey of found) {
      for (const step of journey.steps.slice(1)) {
        expect(step.arrivedBy!.evidence.length).toBeGreaterThan(0);
      }
    }
  });
});

describe('naming', () => {
  const found = journeys();

  test('names describe the route sequence and claim nothing about intent', () => {
    for (const journey of found) {
      expect(journey.name).toMatch(
        /^(Path from |Single screen at |\d+-screen path beginning at )/,
      );
    }
  });

  test('a path that reaches an outcome is named by both of its ends', () => {
    const outcome = found.find((journey) => journey.ending === 'OUTCOME_REACHED');

    expect(outcome).toBeDefined();
    expect(outcome!.name).toContain('Path from / to ');
    expect(outcome!.name).toContain('Success');
  });

  test('a path that stops where the evidence ran out is named by what stopped it', () => {
    const unresolved = found.filter((journey) => journey.ending === 'UNRESOLVED_DESTINATION');

    expect(unresolved.length).toBeGreaterThan(1);

    for (const journey of unresolved) {
      expect(journey.name).toContain('stopping at');
      expect(journey.stoppedBy).toBeDefined();
      expect(journey.name).toContain(journey.stoppedBy!.label);
    }

    // Three paths over the same screens that stop in three different places
    // are three rows a reader can tell apart, not three identical ones.
    expect(new Set(unresolved.map((journey) => journey.name)).size).toBe(unresolved.length);
  });

  test('every path is identified by the path, not by the order it was found', () => {
    for (const journey of found) {
      // A hash of the states and transitions, so a shared link keeps pointing
      // at the same path when another one is added somewhere else.
      expect(journey.id).toMatch(/^journey:exp_screen:[^:]+:[0-9a-f]{8}$/);
    }

    expect(new Set(found.map((journey) => journey.id)).size).toBe(found.length);
  });
});

describe('completeness', () => {
  const found = journeys();

  test('a path to an evidenced success state is complete', () => {
    const outcome = found.find((journey) => journey.ending === 'OUTCOME_REACHED')!;

    expect(outcome.completeness).toBe('COMPLETE');
  });

  test('a path that simply ran out of traced interactions is not complete', () => {
    // `NO_FURTHER_INTERACTIONS` is this analysis saying it found nothing more,
    // which its own summary says is not proof the screen is a dead end. A path
    // is not complete because the tracing stopped.
    const ranOut = found.filter((journey) => journey.ending === 'NO_FURTHER_INTERACTIONS');

    expect(ranOut.length).toBeGreaterThan(0);
    for (const journey of ranOut) {
      expect(journey.completeness).not.toBe('COMPLETE');
    }
  });

  test('a path that ends at an unresolved destination is partial, never broken', () => {
    const unresolved = found.filter(
      (journey) => journey.ending === 'UNRESOLVED_DESTINATION',
    );

    expect(unresolved.length).toBeGreaterThan(0);
    for (const journey of unresolved) {
      // "Procli could not follow this" is a limit of the analysis. Reporting
      // it as a defect would send a builder hunting a bug that is not there.
      expect(journey.completeness).toBe('PARTIAL');
      expect(journey.limitationCodes).toContain(
        'THE_LAST_DESTINATION_ON_THIS_PATH_COULD_NOT_BE_RESOLVED',
      );
    }
  });

  test('a single screen with nothing leaving it has too little evidence to be a path', () => {
    const lonely = found.find((journey) => journey.stepCount === 1)!;

    expect(lonely.completeness).toBe('UNKNOWN');
  });

  test('a path with a runtime-required step says so even when it is complete', () => {
    const outcome = found.find((journey) => journey.ending === 'OUTCOME_REACHED')!;

    expect(outcome.limitationCodes).toContain(
      'SOME_STEPS_ON_THIS_PATH_NEED_A_RUNNING_APPLICATION_TO_CONFIRM',
    );
  });
});

describe('branches, loops and boundaries', () => {
  const found = journeys();

  test('alternatives a path does not take are carried on the step it leaves from', () => {
    const branching = found.find((journey) => journey.branchCount > 0)!;
    const step = branching.steps.find((entry) => entry.branches.length > 0)!;

    for (const branch of step.branches) {
      expect(branch.label).toContain('→');
      expect(branch.connector.transitionId).toBeTruthy();
    }
  });

  test('a success branch and an error branch are both shown', () => {
    const labels = found
      .flatMap((journey) => journey.steps)
      .flatMap((step) => step.branches)
      .map((branch) => branch.label);

    expect(labels.some((label) => label.includes('success'))).toBe(true);
    expect(labels.some((label) => label.includes('fails'))).toBe(true);
  });

  test('a loop is shown once, at the point it returns', () => {
    const looping = found.find((journey) => journey.ending === 'LOOPS_BACK');

    expect(looping).toBeDefined();
    const last = looping!.steps[looping!.steps.length - 1]!;
    expect(last.loopsToStepId).toBeTruthy();
    expect(last.limitationCodes).toContain(
      'THIS_PATH_RETURNS_TO_A_STEP_IT_HAS_ALREADY_VISITED',
    );

    // Shown once rather than unrolled: no state appears three times.
    const visits = new Map<string, number>();
    for (const step of looping!.steps) {
      visits.set(step.stateId!, (visits.get(step.stateId!) ?? 0) + 1);
    }
    expect(Math.max(...visits.values())).toBe(2);
  });

  test('a path that leaves the application says so in its ending', () => {
    const external = found.find((journey) => journey.ending === 'EXTERNAL_BOUNDARY')!;

    expect(external.endingSummary).toContain('leaves this application');
  });
});

describe('bounds', () => {
  test('a cap that stops the search is reported rather than applied silently', () => {
    const corpus = buildCorpus();
    const model = buildBuilderOnlyExperience(corpus.bundle, { pages: corpus.pages });
    const index = buildJourneyIndex(model);

    const tight = discoverJourneys(index, { ...DISCOVERY_DEFAULTS, maxPathsPerEntry: 1 });

    expect(tight.truncated).toBe(true);
    expect(tight.limits.maxPathsPerEntry).toBe(1);
  });

  test('the depth limit ends a path with a stated reason', () => {
    const corpus = buildCorpus();
    const model = buildBuilderOnlyExperience(corpus.bundle, { pages: corpus.pages });
    const index = buildJourneyIndex(model);

    const shallow = discoverJourneys(index, { ...DISCOVERY_DEFAULTS, maxDepth: 2 });
    const cut = shallow.journeys.find((journey) => journey.ending === 'DEPTH_LIMIT_REACHED');

    expect(cut).toBeDefined();
    expect(cut!.completeness).toBe('PARTIAL');
    expect(cut!.limitationCodes).toContain('PATH_STOPPED_AT_THE_CONFIGURED_DEPTH_LIMIT');
    expect(cut!.endingSummary).toContain('depth limit');
  });

  test('no path exceeds the configured depth', () => {
    const corpus = buildCorpus();
    const model = buildBuilderOnlyExperience(corpus.bundle, { pages: corpus.pages });
    const found = discoverJourneys(buildJourneyIndex(model), {
      ...DISCOVERY_DEFAULTS,
      maxDepth: 4,
    });

    for (const journey of found.journeys) {
      expect(journey.stepCount).toBeLessThanOrEqual(4);
    }
  });
});

describe('determinism', () => {
  test('two runs over one snapshot produce identical journeys in identical order', () => {
    const first = buildCorpus(sourceFiles());
    const second = buildCorpus([...sourceFiles()].reverse());

    const of = (corpus: ReturnType<typeof buildCorpus>): string =>
      JSON.stringify(
        discoverJourneys(
          buildJourneyIndex(
            buildBuilderOnlyExperience(corpus.bundle, { pages: corpus.pages }),
          ),
        ).journeys,
      );

    expect(of(first)).toEqual(of(second));
  });
});
