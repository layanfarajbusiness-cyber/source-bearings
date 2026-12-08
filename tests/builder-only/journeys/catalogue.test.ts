/**
 * The catalogue, the declared journeys and the URL that addresses both.
 *
 * Two properties are load-bearing. A filter the catalogue does not recognise
 * must be dropped rather than applied — an unrecognised value that reached a
 * comparison would match nothing, and the page would show an empty catalogue
 * for an application full of journeys. And a declared journey must never be
 * mistaken for a traced one: a declaration is what somebody meant to build,
 * and awarding it `COMPLETE` is how a plan turns into a report of working
 * software.
 */
import { describe, expect, test } from 'vitest';

import { buildBuilderOnlyExperience } from '@procli/domain/application-knowledge';
import {
  buildJourneyIndex,
  discoverJourneys,
  journeyActors,
  journeyApplications,
  selectJourneyWindow,
  toDeclaredJourneyRecords,
} from '@procli/analysis/builder-only/journeys';
import type { JourneyRecord } from '@procli/analysis/builder-only/journeys';

import { parseJourneyQuery, journeyHref, toggleValueHref } from '../../../apps/web/src/features/builder-only/journeys/query';
import { buildCorpus } from './corpus';

function context() {
  const corpus = buildCorpus();
  const model = buildBuilderOnlyExperience(corpus.bundle, { pages: corpus.pages });
  const index = buildJourneyIndex(model);
  return { model, index, journeys: [...discoverJourneys(index).journeys] };
}

const { model, index, journeys } = context();

describe('windowing', () => {
  test('returns a slice and reports the number that matched', () => {
    const view = selectJourneyWindow(journeys, { limit: 2 });

    expect(view.rows).toHaveLength(2);
    expect(view.matched).toBe(journeys.length);
    expect(view.truncated).toBe(true);
  });

  test('a limit past the ceiling is capped rather than honoured', () => {
    expect(selectJourneyWindow(journeys, { limit: 10_000 }).limit).toBeLessThanOrEqual(100);
  });

  test('sorts the least complete first by default', () => {
    const view = selectJourneyWindow(journeys, { limit: 100 });
    const order = ['BROKEN', 'UNKNOWN', 'PARTIAL', 'COMPLETE'];

    const positions = view.rows.map((row) => order.indexOf(row.completeness));
    expect([...positions].sort((left, right) => left - right)).toEqual(positions);
  });

  test('the same request answers identically twice', () => {
    expect(JSON.stringify(selectJourneyWindow(journeys, { limit: 5 }))).toEqual(
      JSON.stringify(selectJourneyWindow(journeys, { limit: 5 })),
    );
  });
});

describe('filtering', () => {
  test('narrows by completeness', () => {
    const view = selectJourneyWindow(journeys, {
      filters: { completeness: ['COMPLETE'] },
      limit: 100,
    });

    expect(view.rows.length).toBeGreaterThan(0);
    for (const row of view.rows) expect(row.completeness).toBe('COMPLETE');
  });

  test('narrows to journeys with something unresolved on them', () => {
    const view = selectJourneyWindow(journeys, {
      filters: { onlyUnresolved: true },
      limit: 100,
    });

    for (const row of view.rows) expect(row.unresolvedCount).toBeGreaterThan(0);
  });

  test('narrows by the route a journey touches', () => {
    const view = selectJourneyWindow(journeys, {
      filters: { routeText: '/checkout' },
      limit: 100,
    });

    expect(view.rows.length).toBeGreaterThan(0);
    for (const row of view.rows) {
      expect(row.steps.some((step) => step.routePattern === '/checkout')).toBe(true);
    }
  });

  test('narrows by a state a journey passes through', () => {
    const view = selectJourneyWindow(journeys, {
      filters: { stateKinds: ['SUCCESS'] },
      limit: 100,
    });

    expect(view.rows.length).toBeGreaterThan(0);
    for (const row of view.rows) {
      expect(row.steps.some((step) => step.stateKind === 'SUCCESS')).toBe(true);
    }
  });

  test('searches the labels a person reads, not only the route names', () => {
    const view = selectJourneyWindow(journeys, { query: 'Pay now', limit: 100 });

    expect(view.rows.length).toBeGreaterThan(0);
  });

  test('an empty result is a statement about the filters, not about the application', () => {
    const view = selectJourneyWindow(journeys, { query: 'no-such-thing-anywhere', limit: 100 });

    expect(view.rows).toEqual([]);
    expect(view.matched).toBe(0);
  });
});

describe('filter options', () => {
  test('applications are offered by name', () => {
    const applications = journeyApplications(index);

    for (const application of applications) {
      expect(application.subjectId.length).toBeGreaterThan(0);
      expect(application.name.length).toBeGreaterThan(0);
    }
  });

  test('actors are only offered where a journey names one', () => {
    // Nothing in the corpus declares a journey, so no actor is invented.
    expect(journeyActors(journeys)).toEqual([]);
  });
});

describe('declared journeys', () => {
  test('are absent when nobody declared one, rather than invented', () => {
    expect(toDeclaredJourneyRecords(index)).toEqual([]);
  });

  test('never claim to be complete', () => {
    const declared = toDeclaredJourneyRecords(index, [
      {
        id: 'jny_1',
        humanName: 'Buy a product',
        actor: 'Shopper',
        outcome: 'An order is placed',
        steps: [
          {
            id: 'stp_1',
            order: 1,
            humanName: 'Browse',
            routeSubjectId: model.screens[0]!.routeSubjectId,
            screenId: model.screens[0]!.id,
            asynchronous: false,
            derivation: 'RESOLVED',
          },
        ],
        derivation: 'RESOLVED',
        evidence: [],
        limitationCodes: [],
      },
    ]);

    expect(declared[0]!.source).toBe('DECLARED');
    // A declaration matching every screen proves the screens exist, not that a
    // person can move between them.
    expect(declared[0]!.completeness).not.toBe('COMPLETE');
  });

  test('keep a step whose route is not a screen here, and say so', () => {
    const declared = toDeclaredJourneyRecords(index, [
      {
        id: 'jny_2',
        humanName: 'Return an order',
        actor: 'Shopper',
        steps: [
          {
            id: 'stp_1',
            order: 1,
            humanName: 'Open the returns form',
            routeSubjectId: 'rt_gone',
            asynchronous: false,
            derivation: 'UNKNOWN',
          },
        ],
        derivation: 'RESOLVED',
        evidence: [],
        limitationCodes: [],
      },
    ]);

    // The declaration's own words survive: a plan trimmed to what matched
    // would read as a shorter intention than anybody had.
    expect(declared[0]!.steps[0]!.screenName).toBe('Open the returns form');
    expect(declared[0]!.steps[0]!.limitationCodes).toContain(
      'A_DECLARED_STEP_NAMES_A_ROUTE_THAT_IS_NOT_A_SCREEN_HERE',
    );
  });

  test('are filterable apart from traced paths', () => {
    const declared = toDeclaredJourneyRecords(index, [
      {
        id: 'jny_3',
        humanName: 'Declared thing',
        actor: 'Shopper',
        steps: [],
        derivation: 'RESOLVED',
        evidence: [],
        limitationCodes: [],
      },
    ]);

    const all: JourneyRecord[] = [...journeys, ...declared];
    const view = selectJourneyWindow(all, { filters: { sources: ['DECLARED'] }, limit: 100 });

    expect(view.rows.map((row) => row.id)).toEqual(['jny_3']);
  });
});

describe('the URL', () => {
  test('drops a filter value the catalogue does not recognise', () => {
    const parsed = parseJourneyQuery({ state: ['COMPLETE', 'NOT-A-THING'] });

    expect(parsed.request.filters?.completeness).toEqual(['COMPLETE']);
  });

  test('keeps a reader’s search when a filter changes', () => {
    const href = toggleValueHref('/j', { q: 'checkout' }, 'state', 'BROKEN');

    expect(href).toContain('q=checkout');
    expect(href).toContain('state=BROKEN');
  });

  test('removes a value that is toggled off', () => {
    const href = toggleValueHref('/j', { state: 'BROKEN' }, 'state', 'BROKEN');

    expect(href).not.toContain('state=BROKEN');
  });

  test('resets paging when a filter changes', () => {
    expect(toggleValueHref('/j', { offset: '50' }, 'state', 'BROKEN')).not.toContain('offset');
  });

  test('round-trips the open journey, the step, the layout and the zoom', () => {
    const parsed = parseJourneyQuery({
      journey: 'journey:x:1',
      step: '3',
      layout: 'horizontal',
      zoom: '150',
    });

    expect(parsed.journeyId).toBe('journey:x:1');
    expect(parsed.stepOrder).toBe(3);
    expect(parsed.orientation).toBe('HORIZONTAL');
    expect(parsed.zoom).toBe(150);
  });

  test('falls back rather than trusting a zoom the page does not offer', () => {
    expect(parseJourneyQuery({ zoom: '9000' }).zoom).toBe(100);
  });

  test('ignores a step number that is not a step', () => {
    expect(parseJourneyQuery({ step: '-4' }).stepOrder).toBeUndefined();
    expect(parseJourneyQuery({ step: 'three' }).stepOrder).toBeUndefined();
  });

  test('builds a link that changes one parameter and keeps the rest', () => {
    const href = journeyHref('/j', { q: 'cart', state: 'BROKEN' }, { journey: 'journey:x:1' });

    expect(href).toContain('q=cart');
    expect(href).toContain('state=BROKEN');
    expect(href).toContain('journey=journey%3Ax%3A1');
  });

  test('produces the same link whatever order the parameters arrived in', () => {
    expect(journeyHref('/j', { q: 'a', state: 'BROKEN' }, {})).toEqual(
      journeyHref('/j', { state: 'BROKEN', q: 'a' }, {}),
    );
  });
});
