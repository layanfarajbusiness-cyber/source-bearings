/**
 * The storyboard, and the same journey in words.
 *
 * The assertion this file exists for is the completeness of the text
 * alternative. A picture with a caption is not an accessible picture: somebody
 * reading with a screen reader needs the steps, the labels on the connectors,
 * the branches, the boundaries and the place the evidence stopped — the same
 * things a sighted reader gets from the diagram.
 *
 * So the text is checked against the journey rather than against itself: every
 * step number, every screen name and every branch label has to appear.
 */
import { describe, expect, test } from 'vitest';

import { buildBuilderOnlyExperience } from '@procli/domain/application-knowledge';
import {
  buildJourneyIndex,
  buildStoryboard,
  discoverJourneys,
  storyboardText,
} from '@procli/analysis/builder-only/journeys';
import type { JourneyRecord } from '@procli/analysis/builder-only/journeys';

import { buildCorpus } from './corpus';

function journeys(): JourneyRecord[] {
  const corpus = buildCorpus();
  const model = buildBuilderOnlyExperience(corpus.bundle, { pages: corpus.pages });
  return [...discoverJourneys(buildJourneyIndex(model)).journeys];
}

const ALL = journeys();
const BRANCHING = ALL.find((journey) => journey.branchCount > 1)!;
const LOOPING = ALL.find((journey) => journey.ending === 'LOOPS_BACK')!;

describe('layout', () => {
  test('the followed path runs down one column in step order', () => {
    const board = buildStoryboard(BRANCHING);
    const main = board.nodes.filter((node) => node.column === 0);

    expect(main.map((node) => node.row)).toEqual(main.map((_, position) => position));
    expect(main.map((node) => node.order)).toEqual(
      BRANCHING.steps.map((step) => step.order),
    );
  });

  test('alternatives hang off their own step rather than continuing the path', () => {
    const board = buildStoryboard(BRANCHING);

    for (const node of board.nodes.filter((entry) => entry.column === 1)) {
      expect(board.nodes.some((entry) => entry.column === 0 && entry.row === node.row)).toBe(
        true,
      );
    }
  });

  test('every edge names an action and the transition that evidenced it', () => {
    const board = buildStoryboard(BRANCHING);

    for (const edge of board.edges) {
      expect(edge.label.length).toBeGreaterThan(0);
      expect(edge.transitionId).toBeTruthy();
    }
  });

  test('a branch into an unresolved destination is an edge to nothing, not a hidden one', () => {
    const board = buildStoryboard(BRANCHING);
    const stub = board.edges.find((edge) => edge.outcome === 'UNRESOLVED');

    if (stub) expect(stub.toNodeId).toBeUndefined();
    // The branch is still drawn: the gap is visible rather than absent.
    expect(board.edges.length).toBeGreaterThanOrEqual(BRANCHING.branchCount);
  });

  test('orientation changes how the grid is read, not what is in it', () => {
    const vertical = buildStoryboard(BRANCHING, 'VERTICAL');
    const horizontal = buildStoryboard(BRANCHING, 'HORIZONTAL');

    expect(horizontal.nodes).toEqual(vertical.nodes);
    expect(horizontal.edges).toEqual(vertical.edges);
    expect(horizontal.orientation).toBe('HORIZONTAL');
  });

  test('an orientation passed positionally wins over one in the options', () => {
    // Both forms are accepted so existing callers keep working. A call that
    // says HORIZONTAL must not lay out vertically because an options object
    // beside it happened to carry a default.
    const board = buildStoryboard(BRANCHING, 'HORIZONTAL', { orientation: 'VERTICAL' });

    expect(board.orientation).toBe('HORIZONTAL');
  });

  test('the layout is the same on every run', () => {
    expect(JSON.stringify(buildStoryboard(BRANCHING))).toEqual(
      JSON.stringify(buildStoryboard(BRANCHING)),
    );
  });
});

describe('the text alternative', () => {
  test('is the whole path, not a summary of it', () => {
    const lines = storyboardText(BRANCHING).join('\n');

    for (const step of BRANCHING.steps) {
      expect(lines).toContain(`Step ${step.order}`);
      expect(lines).toContain(step.screenName);
    }
  });

  test('carries every branch label as text', () => {
    const lines = storyboardText(BRANCHING).join('\n');

    for (const step of BRANCHING.steps) {
      for (const branch of step.branches) {
        expect(lines).toContain(branch.label);
      }
    }
  });

  test('names the action on every connector', () => {
    const lines = storyboardText(BRANCHING).join('\n');

    for (const step of BRANCHING.steps.slice(1)) {
      expect(lines).toContain(step.arrivedBy!.label);
    }
  });

  test('says where the evidence stops', () => {
    expect(storyboardText(BRANCHING).join('\n')).toContain(BRANCHING.endingSummary);
  });

  test('says which steps need a running application', () => {
    const runtime = ALL.find((journey) =>
      journey.steps.some((step) => step.arrivedBy?.runtimeRequired),
    )!;

    expect(storyboardText(runtime).join('\n')).toContain('needs a running application to confirm');
  });

  test('says a loop is shown once rather than repeated', () => {
    expect(storyboardText(LOOPING).join('\n')).toContain('shown once rather than repeated');
  });

  test('says where no page was reconstructed instead of drawing an empty frame', () => {
    const journey = ALL.find((entry) => entry.steps.some((step) => !step.reconstructed));

    if (journey) {
      expect(storyboardText(journey).join('\n')).toContain('no reconstructed page');
    }
  });

  test('states the journey source, so declared and traced never read the same', () => {
    expect(storyboardText(BRANCHING)[0]).toContain('Traced from source.');
  });

  test('is produced by the same call that produces the diagram', () => {
    // Not a parallel implementation that can drift: one function, two views.
    expect(buildStoryboard(BRANCHING).textAlternative).toEqual(storyboardText(BRANCHING));
  });
});
