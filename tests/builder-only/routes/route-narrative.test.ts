/**
 * The sentences Overview says, and where it tells a reader to begin.
 *
 * A generated summary is the most dangerous thing on this screen: it reads
 * fluently, it sounds authoritative, and the reader came here precisely
 * because they cannot check it. So the assertions below are mostly about
 * restraint — the same input produces the same words, a number never appears
 * unless its domain licensed it, and no sentence claims anything about what
 * happens when the application runs.
 *
 * The starting points are held to the same rule. Phase one offered the
 * alphabetically-first five routes, which is a statement about the alphabet.
 * Every suggestion here has to carry the structural reason it qualifies.
 */
import { describe, expect, test } from 'vitest';
import type { KnowledgeDomain, KnowledgeDomainCoverage } from '@procli/contracts';
import { KNOWLEDGE_DOMAINS } from '@procli/contracts';

import {
  applicationSummary,
  buildRouteIndex,
  routeChangeSummary,
  startingPoints,
} from '../../../packages/analysis/src/builder-only/routes';

import { appRouterGraph, handBuiltGraph, reorderedGraph } from './fixtures';

function coverage(
  overrides: Partial<Record<KnowledgeDomain, KnowledgeDomainCoverage['state']>>,
): KnowledgeDomainCoverage[] {
  return KNOWLEDGE_DOMAINS.map((domain) => ({
    domain,
    state: overrides[domain] ?? 'UNAVAILABLE',
    limitationCodes: overrides[domain] === 'AVAILABLE' ? [] : [`${domain}_NOT_COVERED`],
  }));
}

const READABLE = coverage({ ROUTES: 'AVAILABLE', ACTIONS: 'AVAILABLE' });

function summaryText(
  graph = appRouterGraph(READABLE),
  selectedName?: string,
): string {
  const index = buildRouteIndex(graph);
  const selected = index.applications.find((application) => application.name === selectedName);
  return applicationSummary(graph, index, { selected })
    .sentences.map((sentence) => sentence.text)
    .join(' ');
}

describe('the plain-language summary', () => {
  test('says how many applications there are and what they are called', () => {
    expect(summaryText()).toContain('two applications');
    expect(summaryText()).toContain('Admin and Web');
  });

  test('names the framework from the file convention rather than from a package name', () => {
    expect(summaryText()).toContain('Next.js App Router');
  });

  test('counts the selected application and not the repository', () => {
    const admin = summaryText(appRouterGraph(READABLE), 'Admin');

    expect(admin).toContain('Admin has 2 page routes');
    expect(admin).not.toContain('10 page routes');
  });

  test('says where the routes sit only when one route group really holds most', () => {
    // Web's routes are split between two groups, so no claim is made.
    expect(summaryText(appRouterGraph(READABLE), 'Web')).not.toContain(
      'without appearing in any address',
    );

    const marketingOnly = appRouterGraph(READABLE);
    const trimmed = {
      ...marketingOnly,
      // Every Web route inside the marketing group, and nothing else from Web.
      subjects: marketingOnly.subjects.filter((subject) => {
        const path = String(subject.detail?.sourcePath ?? '');
        return !path.startsWith('apps/web/') || path.includes('(marketing)');
      }),
    };

    const index = buildRouteIndex(trimmed);
    const text = applicationSummary(trimmed, index, {
      selected: index.applications.find((application) => application.name === 'Web'),
    })
      .sentences.map((sentence) => sentence.text)
      .join(' ');

    expect(text).toContain('(marketing) route group');
    expect(text).toContain('without appearing in any address');
  });

  test('withholds every count when route extraction did not run, and says why', () => {
    const graph = appRouterGraph(coverage({}));
    const index = buildRouteIndex(graph);
    const summary = applicationSummary(graph, index);
    const text = summary.sentences.map((sentence) => sentence.text).join(' ');

    expect(text).not.toMatch(/\d+ page routes/);
    expect(summary.limitations.join(' ')).toContain('Route extraction did not cover this commit');
  });

  test('never claims a route is open, only that no gate was found', () => {
    const text = summaryText();

    expect(text).toContain('not proven to be open');
    expect(text).not.toMatch(/\bpublic route/i);
  });

  test('says the same thing about the same commit whatever order the graph arrived in', () => {
    expect(summaryText(reorderedGraph(appRouterGraph(READABLE)))).toBe(summaryText());
  });
});

describe('where to start', () => {
  const index = buildRouteIndex(appRouterGraph(READABLE));

  test('offers the root entry, gated entries and the most linked-to routes', () => {
    const categories = startingPoints(index).map((group) => group.category);

    expect(categories).toContain('ROOT');
    expect(categories).toContain('BEHIND_A_GATE');
    expect(categories).toContain('MOST_LINKED');
    expect(categories).toContain('API_ROOT');
    expect(categories).toContain('STRUCTURAL');
  });

  test('gives every suggestion a structural reason, never a reading of its name', () => {
    for (const group of startingPoints(index)) {
      for (const point of group.points) {
        expect(point.reason.length).toBeGreaterThan(0);
        expect(point.reason).not.toContain(point.label);
      }
    }
  });

  test('ranks the most linked-to routes by evidence, and breaks ties the same way every time', () => {
    const linked = startingPoints(index).find((group) => group.category === 'MOST_LINKED');

    // Exactly the routes something was found leading to, and nothing else.
    expect(linked?.points.map((point) => point.subjectId)).toEqual([
      'rt_web_api_projects',
      'rt_web_pricing',
      'rt_web_project',
      'rt_web_projects',
    ]);
    expect(linked?.points[0]?.reason).toContain('leading here');

    // Every one of them has inbound evidence; none is here for its name.
    for (const point of linked?.points ?? []) {
      expect(index.bySubjectId.get(point.subjectId)?.inboundCount).toBeGreaterThan(0);
    }
  });

  test('offers nothing from another application when one is selected', () => {
    const points = startingPoints(index, { applicationKey: 'app_admin' }).flatMap(
      (group) => group.points,
    );

    expect(points.every((point) => point.subjectId.startsWith('rt_admin'))).toBe(true);
  });

  test('leaves a category out rather than showing it empty', () => {
    const groups = startingPoints(index, { applicationKey: 'app_admin' });

    // Admin has no authentication evidence and no API routes in this commit.
    expect(groups.map((group) => group.category)).not.toContain('BEHIND_A_GATE');
    expect(groups.map((group) => group.category)).not.toContain('API_ROOT');
  });
});

describe('the change summary', () => {
  test('says there is nothing to compare against rather than inventing a diff', () => {
    const summary = routeChangeSummary(undefined, buildRouteIndex(appRouterGraph(READABLE)));

    expect(summary.comparable).toBe(false);
    expect(summary.added).toBe(0);
    expect(summary.reason).toContain('no earlier analysed snapshot');
  });

  test('counts what arrived, what left and what moved', () => {
    const before = buildRouteIndex(handBuiltGraph());
    const after = buildRouteIndex(appRouterGraph(READABLE));
    const summary = routeChangeSummary(before, after, { previousSnapshotId: 'snp_before' });

    expect(summary.comparable).toBe(true);
    expect(summary.added).toBe(after.routes.length);
    expect(summary.removed).toBe(before.routes.length);
    expect(summary.previousSnapshotId).toBe('snp_before');
  });

  test('reads a route moved between route groups as moved, not as one added and one removed', () => {
    const before = buildRouteIndex(appRouterGraph(READABLE));

    const moved = appRouterGraph(READABLE);
    const after = buildRouteIndex({
      ...moved,
      subjects: moved.subjects.map((subject) =>
        subject.id === 'rt_web_pricing'
          ? {
              ...subject,
              detail: { ...subject.detail, sourcePath: 'apps/web/src/app/(sales)/pricing/page.tsx' },
            }
          : subject,
      ),
    });

    const summary = routeChangeSummary(before, after);

    expect(summary.added).toBe(0);
    expect(summary.removed).toBe(0);
    expect(summary.moved).toBe(1);
  });

  test('reports the change in unresolved destinations, in either direction', () => {
    const withUnresolved = buildRouteIndex(appRouterGraph(READABLE));
    const withoutUnresolved = buildRouteIndex({
      ...appRouterGraph(READABLE),
      relationships: appRouterGraph(READABLE).relationships.filter(
        (relationship) => relationship.unresolvedTarget === undefined,
      ),
    });

    expect(routeChangeSummary(withUnresolved, withoutUnresolved).unresolvedDelta).toBe(-1);
    expect(routeChangeSummary(withoutUnresolved, withUnresolved).unresolvedDelta).toBe(1);
  });
});
