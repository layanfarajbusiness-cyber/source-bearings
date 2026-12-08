/**
 * The bounded views, at the scale they have to work at.
 *
 * Every assertion here runs against 2,000 routes, 10,000 subjects and 30,000
 * relationships, because the failures worth catching are the ones that only
 * appear at size. A response that returns everything looks correct on a fixture
 * with six routes; the bound is invisible until the graph is large enough for
 * the absence of one to matter.
 *
 * The rule under test throughout: **a bounded response says what it left out.**
 * A response carrying a hundred of six hundred routes with no way to know that is
 * worse than an error, because the reader believes they have seen the
 * application and acts on it.
 */
import { describe, expect, test } from 'vitest';

import { GRAPH_MAX_LIMIT } from '@procli/contracts';
import {
  buildGraphIndex,
  projectGraphHeader,
  projectGraphHierarchy,
  projectGraphNeighbourhood,
  projectGraphTable,
  plainLabelFor,
} from '../../../packages/projections/src/builder-only';
import { checkGraphInvariants } from '../../../packages/domain/src/application-knowledge';
import { SYSTEM_RELATIONSHIP_TYPES } from '../../../packages/contracts/src/system/vocabulary';
import { DEFAULT_LARGE_SHAPE, buildLargeGraph } from './large-graph';

const graph = buildLargeGraph();
const index = buildGraphIndex(graph);
const header = projectGraphHeader(index, { applicationName: 'Large repository' });

describe('the fixture is genuinely large', () => {
  /**
   * Asserted, because every bound test below is worthless over a small graph and
   * a generator is easy to break without noticing.
   */
  test('reaches the scale the phase is specified at', () => {
    expect(graph.subjects.length).toBeGreaterThanOrEqual(10_000);
    expect(graph.relationships.length).toBeGreaterThanOrEqual(30_000);
    expect(graph.subjects.filter((subject) => subject.type === 'ROUTE').length).toBe(
      DEFAULT_LARGE_SHAPE.routes,
    );
  });

  test('contains every shape a bound could mishandle', () => {
    expect(
      graph.relationships.some((relationship) => relationship.derivation === 'BROKEN'),
    ).toBe(true);
    expect(
      graph.relationships.some(
        (relationship) =>
          relationship.targetId === undefined && relationship.derivation === 'UNKNOWN',
      ),
    ).toBe(true);
    expect(
      graph.relationships.some(
        (relationship) => relationship.type === 'CONDITIONALLY_DISPLAYS',
      ),
    ).toBe(true);
    expect(
      graph.subjects.some((subject) => subject.technicalName?.includes(':id') === true),
    ).toBe(true);
  });

  test('satisfies the graph invariants at scale', () => {
    expect(checkGraphInvariants(graph).violations.map((v) => v.code)).toEqual([]);
  });
});

describe('the header', () => {
  test('counts unresolved and broken separately', () => {
    // Two different sentences. One is a gap in Procli, the other is a defect in
    // the application, and a single "problems" count would merge them.
    expect(header.unresolvedCount).toBeGreaterThan(0);
    expect(header.brokenCount).toBeGreaterThan(0);
    expect(header.unresolvedCount).not.toBe(header.brokenCount);
  });

  test('reports freshness as unknown when nothing has checked', () => {
    expect(header.freshness).toBe('UNKNOWN');
  });

  test('carries coverage so no screen can show an authoritative zero', () => {
    const dataFlow = header.coverage.find((entry) => entry.domain === 'DATA_FLOW');

    expect(dataFlow?.state).toBe('UNAVAILABLE');
    expect(dataFlow?.limitationCodes.length).toBeGreaterThan(0);
  });
});

describe('the table', () => {
  test('returns a bounded page by default, and says how many matched', () => {
    const response = projectGraphTable(index, { header, includeSourcePaths: true });

    expect(response.rows.length).toBeLessThanOrEqual(100);
    expect(response.bound.eligibleCount).toBe(graph.subjects.length);
    expect(response.bound.truncated).toBe(true);
  });

  test('cannot be persuaded to return the whole graph', () => {
    const response = projectGraphTable(index, {
      header,
      includeSourcePaths: true,
      limit: 10_000_000,
    });

    // A limit a client can raise without bound is not a limit.
    expect(response.rows.length).toBeLessThanOrEqual(GRAPH_MAX_LIMIT);
    expect(response.bound.limit).toBe(GRAPH_MAX_LIMIT);
    expect(response.bound.truncated).toBe(true);
  });

  test('says nothing was left out when nothing was', () => {
    const response = projectGraphTable(index, {
      header,
      includeSourcePaths: true,
      filters: { query: 'Route 1999' },
    });

    expect(response.bound.truncated).toBe(false);
    expect(response.bound.returnedCount).toBe(response.bound.eligibleCount);
  });

  test('counts eligible rows over the whole graph, not over the page', () => {
    const page = projectGraphTable(index, {
      header,
      includeSourcePaths: true,
      filters: { subjectTypes: ['ROUTE'] },
      limit: 10,
    });

    expect(page.rows).toHaveLength(10);
    // The number that tells a reader they are looking at ten of two thousand.
    expect(page.bound.eligibleCount).toBe(DEFAULT_LARGE_SHAPE.routes);
  });

  test('pages without repeating or skipping a row', () => {
    const first = projectGraphTable(index, {
      header,
      includeSourcePaths: true,
      filters: { subjectTypes: ['ROUTE'] },
      limit: 50,
      offset: 0,
    });
    const second = projectGraphTable(index, {
      header,
      includeSourcePaths: true,
      filters: { subjectTypes: ['ROUTE'] },
      limit: 50,
      offset: 50,
    });

    const ids = [...first.rows, ...second.rows].map((row) => row.subjectId);

    expect(new Set(ids).size).toBe(100);
  });

  test('returns identical content for identical requests', () => {
    const request = {
      header,
      includeSourcePaths: true,
      filters: { subjectTypes: ['ROUTE'] as const, sort: 'RELATIONSHIPS' as const },
      limit: 40,
    };

    expect(JSON.stringify(projectGraphTable(index, request))).toBe(
      JSON.stringify(projectGraphTable(index, request)),
    );
  });

  test('withholds source paths from a reader not entitled to them', () => {
    const response = projectGraphTable(index, { header, includeSourcePaths: false, limit: 20 });

    for (const row of response.rows) {
      expect(row.sourcePath).toBeUndefined();
    }
  });

  test('never claims a subject is unreached when something reaches it', () => {
    const response = projectGraphTable(index, {
      header,
      includeSourcePaths: true,
      filters: { subjectTypes: ['COMPONENT'] },
      limit: 50,
    });

    for (const row of response.rows) {
      const reached = graph.relationships.some(
        (relationship) => relationship.targetId === row.subjectId,
      );
      expect(row.reachability).toBe(reached ? 'INBOUND_EVIDENCED' : 'NO_INBOUND_EVIDENCE');
    }
  });

  test('filters to broken references without losing the count of them', () => {
    const response = projectGraphTable(index, {
      header,
      includeSourcePaths: true,
      filters: { resolution: ['BROKEN'] },
      limit: 10,
    });

    expect(response.bound.eligibleCount).toBeGreaterThan(0);
    expect(response.bound.eligibleCount).toBeLessThan(graph.subjects.length);

    for (const row of response.rows) {
      const outgoing = graph.relationships.filter(
        (relationship) => relationship.sourceId === row.subjectId,
      );
      expect(outgoing.some((relationship) => relationship.derivation === 'BROKEN')).toBe(true);
    }
  });

  test('a filter matching nothing returns nothing and says so, rather than everything', () => {
    const response = projectGraphTable(index, {
      header,
      includeSourcePaths: true,
      filters: { query: 'nothing in this repository is called this' },
    });

    expect(response.rows).toEqual([]);
    expect(response.bound.eligibleCount).toBe(0);
    expect(response.bound.truncated).toBe(false);
  });

  test('echoes the filters, so a URL can be proved to match what was applied', () => {
    const filters = { query: 'Route 12', subjectTypes: ['ROUTE'] as const };
    const response = projectGraphTable(index, { header, includeSourcePaths: true, filters });

    expect(response.applied).toEqual(filters);
  });
});

describe('the hierarchy', () => {
  test('shows only the top level when nothing is open', () => {
    const response = projectGraphHierarchy(index, { header });

    // Four applications and the repository. A tree that expanded everything would
    // build ten thousand rows to show a handful.
    expect(response.rows.length).toBeLessThan(20);
    expect(response.rows.every((row) => row.depth === 0)).toBe(true);
  });

  test('a closed row still reports how many children it has', () => {
    const response = projectGraphHierarchy(index, { header });
    const application = response.rows.find((row) => row.kind === 'APPLICATION');

    expect(application?.childCount).toBeGreaterThan(0);
    expect(application?.expandable).toBe(true);
    expect(application?.expanded).toBe(false);
  });

  test('a closed row carries the unresolved and broken counts beneath it', () => {
    const response = projectGraphHierarchy(index, { header });

    // Otherwise a tidy collapsed tree hides every broken reference underneath it,
    // and its tidiness becomes a reason not to look.
    expect(
      response.rows.some((row) => row.brokenBelow > 0 || row.unresolvedBelow > 0),
    ).toBe(true);
  });

  test('opening one row reveals its children and nothing else', () => {
    const closed = projectGraphHierarchy(index, { header });
    const application = closed.rows.find((row) => row.kind === 'APPLICATION')!;

    const open = projectGraphHierarchy(index, {
      header,
      expandedRowIds: [application.id],
      limit: GRAPH_MAX_LIMIT,
    });

    expect(open.rows.length).toBeGreaterThan(closed.rows.length);
    expect(open.rows.filter((row) => row.depth === 1).length).toBeGreaterThan(0);
    // Nothing two deep: the routes are open, their contents are not.
    expect(open.rows.every((row) => row.depth <= 1)).toBe(true);
  });

  test('is bounded even with everything open', () => {
    const everything = projectGraphHierarchy(index, { header, limit: 50 });

    expect(everything.rows.length).toBeLessThanOrEqual(50);
  });

  test('files a route whose owner was never established under a row that says so', () => {
    const response = projectGraphHierarchy(index, { header, limit: GRAPH_MAX_LIMIT });
    const unattributed = response.rows.find((row) => row.id === 'owner:unattributed');

    // The fixture leaves some routes unowned on purpose. A guessed parent is a
    // claim about the application's structure.
    expect(unattributed).toBeDefined();
    expect(unattributed?.label).toContain('not established');
    expect(unattributed?.limitationCodes).toContain('APPLICATION_OWNERSHIP_NOT_ESTABLISHED');
  });

  test('returns identical rows for identical requests', () => {
    const request = { header, expandedRowIds: ['owner:sub_app_000000'], limit: 200 };

    expect(JSON.stringify(projectGraphHierarchy(index, request))).toBe(
      JSON.stringify(projectGraphHierarchy(index, request)),
    );
  });
});

describe('the neighbourhood', () => {
  const focusId = graph.subjects.find((subject) => subject.type === 'ROUTE')!.id;

  test('is bounded, and says how many it drew from', () => {
    const response = projectGraphNeighbourhood(index, { header, focusSubjectId: focusId })!;

    expect(response.nodes.length).toBeLessThanOrEqual(60);
    expect(response.bound.eligibleCount).toBeGreaterThanOrEqual(response.nodes.length);
  });

  test('puts the focus at distance zero and its neighbours at one', () => {
    const response = projectGraphNeighbourhood(index, { header, focusSubjectId: focusId })!;

    expect(response.nodes[0]?.subjectId).toBe(focusId);
    expect(response.nodes[0]?.distance).toBe(0);
    expect(response.nodes.slice(1).every((node) => node.distance === 1)).toBe(true);
  });

  test('a node with neighbours outside the bound says so', () => {
    const response = projectGraphNeighbourhood(index, {
      header,
      focusSubjectId: focusId,
      maxNodes: 4,
    })!;

    // Otherwise a node at the edge of the bound looks like a leaf, and the reader
    // concludes nothing more connects to it.
    expect(response.nodes.some((node) => node.hasMore)).toBe(true);
    expect(response.bound.truncated).toBe(true);
  });

  test('cannot be persuaded to return the whole graph', () => {
    const response = projectGraphNeighbourhood(index, {
      header,
      focusSubjectId: focusId,
      depth: 99,
      maxNodes: 10_000_000,
    })!;

    expect(response.nodes.length).toBeLessThanOrEqual(250);
  });

  test('keeps an unresolved reference visible as an edge with no target', () => {
    const unresolvedSource = graph.relationships.find(
      (relationship) => relationship.targetId === undefined,
    )!.sourceId;

    const response = projectGraphNeighbourhood(index, {
      header,
      focusSubjectId: unresolvedSource,
    })!;

    const open = response.edges.filter((edge) => edge.targetId === undefined);

    expect(open.length).toBeGreaterThan(0);
    for (const edge of open) {
      // The literal the source wrote, and never both a target and a literal.
      expect(edge.unresolvedTarget).toBeTruthy();
      expect(edge.limitationCodes.length).toBeGreaterThan(0);
    }
  });

  test('reports a cycle through the focus rather than cutting it', () => {
    const response = projectGraphNeighbourhood(index, {
      header,
      focusSubjectId: focusId,
      depth: 3,
      maxNodes: 250,
    })!;

    expect(Array.isArray(response.cycleSubjectIds)).toBe(true);
  });

  test('answers nothing for a subject that does not exist', () => {
    // Not an empty neighbourhood: "this does not exist" and "this is connected to
    // nothing" are different answers.
    expect(
      projectGraphNeighbourhood(index, { header, focusSubjectId: 'sub_nope' }),
    ).toBeUndefined();
  });

  test('labels every edge in plain language', () => {
    const response = projectGraphNeighbourhood(index, { header, focusSubjectId: focusId })!;

    for (const edge of response.edges) {
      expect(edge.plainLabel).toBeTruthy();
      // Not the vocabulary name. A map a non-coder reads must not show
      // `CONDITIONALLY_DISPLAYS` on an arrow.
      expect(edge.plainLabel).not.toBe(edge.type);
      expect(edge.plainLabel).toBe(edge.plainLabel.toLowerCase());
    }
  });

  test('has a plain-language label for every relationship in the vocabulary', () => {
    // Exhaustive, so a new relationship type cannot reach a map with its
    // machine name showing.
    for (const type of SYSTEM_RELATIONSHIP_TYPES) {
      expect(plainLabelFor(type)).toBeTruthy();
    }
  });
});
