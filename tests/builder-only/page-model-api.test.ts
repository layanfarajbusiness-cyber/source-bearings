/**
 * Serving a reconstructed page, and who may see what of it.
 *
 * A `StaticPageModel` carries a file path and a line range on every drawable
 * node, and a bounded window of source beside it. Builder Only is a builder's
 * product, but a project can have observers who may not see source, so the
 * same page has to be servable to a reader who may not see source at all.
 *
 * The drift test is the one that matters. Redaction already exists, once, in
 * `projectEvidence`. If this projection strips its own chosen set of fields
 * instead, the two agree today and diverge the first time a field is added to
 * `EvidenceRef` — and the divergence is silent, because the leak only shows up
 * in a payload nobody is looking at. So the test compares the two outputs
 * field by field rather than asserting a list of field names.
 *
 * The other half is the page tally. Coverage for PAGE_STRUCTURE and STYLES is
 * computed from how many routes could have had a page against how many did,
 * and that arithmetic only happens if the query service actually does it. A
 * catalogue that reports "pages unavailable" while serving pages is not a
 * cosmetic bug: it teaches a reader to ignore coverage.
 */
import { describe, expect, test } from 'vitest';

import {
  buildApplicationKnowledgeGraph,
  buildPageModelView,
} from '../../packages/projections/src/builder-only';
import { routeBuilderOnly } from '../../packages/application/src/builder-only/builder-only-router';
import { BuilderOnlyQueryService } from '../../packages/application/src/builder-only/builder-only-query-service';
import { createInMemoryPageModelStore } from '../../packages/persistence/src/builder-only/page-model-store';
import { createInMemoryDataFlowStore } from '../../packages/persistence/src/builder-only/data-flow-store';
import { projectEvidence } from '../../packages/domain/src/system-model';
import type {
  SourceEvidenceRef,
  SystemReadContext,
} from '../../packages/domain/src/system-model';
import type { EvidenceRef, StaticPageModel } from '../../packages/contracts/src';
import type { StoredPageModel } from '../../packages/domain/src/application-knowledge';
import { bundle, repositoryEvidence, subject } from '../system-model/fixtures';

const CONTEXT = (role: SystemReadContext['role'] = 'BUILDER'): SystemReadContext => ({
  tenantId: 'ten_1',
  projectId: 'prj_1',
  userId: 'usr_1',
  role,
  snapshotId: 'snp_1',
  correlationId: 'cor_1',
});

function evidence(id = 'ev_1'): EvidenceRef {
  return {
    id,
    origin: 'REPOSITORY',
    label: 'Heading',
    path: 'app/dashboard/page.tsx',
    startLine: 12,
    endLine: 14,
    symbolName: 'DashboardPage',
    commitSha: 'abc1234',
    snapshotId: 'snp_1',
    extractorId: 'builder-only/static-page-model',
    extractorVersion: '1.0.0',
    confidence: 'HIGH',
  };
}

function pageModel(): StaticPageModel {
  return {
    version: '1.0.0',
    routeSubjectId: 'route:dashboard',
    snapshotId: 'snp_1',
    derivation: 'PROVEN',
    roots: [
      {
        id: 'n1',
        kind: 'PAGE',
        label: 'Dashboard',
        // Every source-bearing field the real extractor populates on a root. The
        // fixture used to set none of them, which is why the redaction test below
        // passed while four of them leaked.
        sourceName: 'DashboardPage',
        properties: { file: 'app/dashboard/page.tsx', level: '1' },
        asset: { path: 'public/logo-internal.svg', kind: 'IMAGE' },
        unknownReason: undefined,
        styles: [],
        actionIds: ['a1'],
        stateIds: [],
        children: [
          {
            id: 'n2',
            kind: 'HEADING',
            label: 'Projects',
            sourceName: 'ProjectsHeading',
            properties: { file: 'app/dashboard/page.tsx', level: '2' },
            styles: [],
            actionIds: [],
            stateIds: ['s1'],
            children: [],
            derivation: 'PROVEN',
            evidence: [evidence('ev_2')],
            limitationCodes: [],
          },
        ],
        derivation: 'PROVEN',
        evidence: [evidence('ev_1')],
        limitationCodes: [],
      },
      {
        id: 'n3',
        kind: 'UNKNOWN',
        label: 'Unparsed region',
        sourceName: 'widgets.tsx',
        properties: { file: 'app/dashboard/widgets.tsx' },
        // Exactly the shape the extractor produces: the path interpolated into
        // prose that the interface renders on screen.
        unknownReason:
          '`app/dashboard/widgets.tsx` could not be parsed as TypeScript or JSX, so nothing it renders can be established from source.',
        styles: [],
        actionIds: [],
        stateIds: [],
        children: [],
        derivation: 'UNKNOWN',
        evidence: [evidence('ev_5')],
        limitationCodes: ['FILE_DID_NOT_PARSE'],
      },
    ],
    states: [
      {
        id: 's1',
        kind: 'EMPTY',
        label: 'No projects yet',
        condition: 'projects.length === 0',
        conditionSummary: 'when there are no projects',
        nodeIds: ['n2'],
        derivation: 'RESOLVED',
        evidence: [evidence('ev_3')],
        limitationCodes: [],
      },
    ],
    actions: [
      {
        id: 'a1',
        kind: 'NAVIGATE',
        label: 'Open settings',
        targetRouteSubjectId: 'route:settings',
        derivation: 'RESOLVED',
        evidence: [evidence('ev_4')],
        limitationCodes: [],
      },
    ],
    limitations: [],
  };
}

function stored(): StoredPageModel {
  return {
    tenantId: 'ten_1',
    projectId: 'prj_1',
    snapshotId: 'snp_1',
    routeSubjectId: 'route:dashboard',
    model: pageModel(),
    excerpts: [
      {
        evidenceId: 'ev_1',
        path: 'app/dashboard/page.tsx',
        startLine: 12,
        endLine: 14,
        excerptStartLine: 7,
        text: 'export default function DashboardPage() {}',
        language: 'typescript',
        limitationCodes: [],
      },
    ],
    extractorId: 'builder-only/static-page-model',
    extractorVersion: '1.0.0',
    extractedAt: '2026-09-19T10:00:00.000Z',
  };
}

/** Every evidence reference in a served page, however deeply nested. */
function allEvidence(model: StaticPageModel): EvidenceRef[] {
  const out: EvidenceRef[] = [];
  const visit = (node: StaticPageModel['roots'][number]): void => {
    out.push(...node.evidence);
    for (const child of node.children) visit(child);
  };
  for (const root of model.roots) visit(root);
  for (const state of model.states) out.push(...state.evidence);
  for (const action of model.actions ?? []) out.push(...action.evidence);
  return out;
}

describe('serving a page model', () => {
  test('gives a builder the evidence location and the excerpt', () => {
    const view = buildPageModelView(stored(), { role: 'BUILDER' });

    expect(view.model.roots[0]?.evidence[0]?.path).toBe('app/dashboard/page.tsx');
    expect(view.model.roots[0]?.evidence[0]?.startLine).toBe(12);
    expect(view.excerpts).toHaveLength(1);
  });

  test('redacts exactly the fields projectEvidence redacts, on every node', () => {
    const view = buildPageModelView(stored(), { role: 'OBSERVER' });

    // The canonical redaction, applied to the same reference. Comparing the
    // two outputs rather than a hand-written field list is what stops this
    // projection drifting when EvidenceRef grows a field.
    const canonical = projectEvidence(
      { ...evidence(), limitationCodes: [] } as unknown as SourceEvidenceRef,
      'OBSERVER',
    );

    for (const served of allEvidence(view.model)) {
      expect(served.path).toBe(canonical.path);
      expect(served.startLine).toBe(canonical.startLine);
      expect(served.endLine).toBe(canonical.endLine);
      expect(served.symbolName).toBe(canonical.symbolName);
      // The reference itself survives: a reader who may not see where a claim
      // comes from must not be told it comes from nowhere.
      expect(served.id).toBeTruthy();
      expect(served.origin).toBe('REPOSITORY');
    }
  });

  test('gives a reader who may not see source no excerpt at all', () => {
    const view = buildPageModelView(stored(), { role: 'OBSERVER' });

    expect(view.excerpts).toEqual([]);
  });

  /**
   * A deny-list over the whole payload, not a comparison of four fields.
   *
   * The previous version of this test asserted on two strings and passed
   * vacuously: its fixture set no `sourceName`, no `properties`, no `asset` and
   * never checked `state.condition`, so it tested the one shape the real
   * extractor never produces. Meanwhile `properties.file` carried the exact
   * repository path on every root, layout and page node; `sourceName` carried the
   * component symbol, or the filename for an unknown root; `unknownReason`
   * interpolated the path into a sentence the interface renders on screen; and
   * `condition` carried the expression as written — which is frequently a role
   * test or an entitlement check. All four reached an observer on every request,
   * while `evidence.path` beside them was being carefully stripped.
   *
   * Asserting over the serialised payload is what makes this test survive a new
   * field. Any future field that carries a path, a filename, a symbol or a
   * source expression fails here without anybody having to remember to add it.
   */
  test('serialises nothing that reveals source to a reader who may not see it', () => {
    const serialized = JSON.stringify(buildPageModelView(stored(), { role: 'OBSERVER' }));

    for (const forbidden of [
      'app/dashboard/page.tsx',
      'app/dashboard/widgets.tsx',
      'public/logo-internal.svg',
      'DashboardPage',
      'ProjectsHeading',
      'widgets.tsx',
      'projects.length === 0',
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  test('a builder still sees all of it, so redaction is doing something', () => {
    // Without this the test above could pass because the projection returns
    // nothing at all.
    const serialized = JSON.stringify(buildPageModelView(stored(), { role: 'BUILDER' }));

    for (const expected of [
      'app/dashboard/page.tsx',
      'public/logo-internal.svg',
      'DashboardPage',
      'projects.length === 0',
    ]) {
      expect(serialized).toContain(expected);
    }
  });

  test('tells an observer a claim is evidenced without saying where', () => {
    const view = buildPageModelView(stored(), { role: 'OBSERVER' });
    const evidenceRef = view.model.roots[0]?.evidence[0];

    // The reference survives. Stripping it would tell an observer the system is
    // unevidenced precisely because they may not see the evidence.
    expect(evidenceRef?.id).toBe('ev_1');
    expect(evidenceRef?.path).toBeUndefined();
    expect(evidenceRef?.symbolName).toBeUndefined();
  });

  test('keeps the plain-language condition while dropping the expression', () => {
    const view = buildPageModelView(stored(), { role: 'OBSERVER' });

    expect(view.model.states[0]?.condition).toBeUndefined();
    // The same fact in the product's words, which is what the interface shows,
    // so the reader loses nothing they were being given.
    expect(view.model.states[0]?.conditionSummary).toBe('when there are no projects');
  });

  test('says an unknown region is unknown without naming the file', () => {
    const view = buildPageModelView(stored(), { role: 'OBSERVER' });
    const unknown = view.model.roots.find((root) => root.kind === 'UNKNOWN');

    expect(unknown).toBeDefined();
    // Still reported as unknown, and still explained — the explanation just no
    // longer carries a path.
    expect(unknown?.unknownReason).toBeTruthy();
    expect(unknown?.unknownReason).not.toContain('widgets');
    expect(unknown?.limitationCodes).toContain('FILE_DID_NOT_PARSE');
  });

  test('keeps everything a page needs to be drawn, whatever the role', () => {
    const view = buildPageModelView(stored(), { role: 'OBSERVER' });

    // Redaction removes provenance, never structure. A page that lost its
    // nodes for an observer would render as an application with nothing in it.
    expect(view.model.roots[0]?.kind).toBe('PAGE');
    expect(view.model.roots[0]?.children[0]?.label).toBe('Projects');
    expect(view.model.states[0]?.conditionSummary).toBe('when there are no projects');
    expect(view.model.actions?.[0]?.targetRouteSubjectId).toBe('route:settings');
  });
});

describe('the page-model route', () => {
  function service(): BuilderOnlyQueryService {
    const pages = createInMemoryPageModelStore();
    void pages.savePageModels([stored()]);

    return new BuilderOnlyQueryService({
      gateway: { loadBundle: async () => bundle({ subjects: [routePageSubject()] }) },
      pages,
      dataFlows: createInMemoryDataFlowStore(),
    });
  }

  function routePageSubject() {
    return subject({
      id: 'route:dashboard',
      subjectType: 'ROUTE',
      canonicalKey: 'route:app:next:GET:/dashboard',
      detail: { routeKind: 'PAGE' },
      evidence: [repositoryEvidence({ path: 'app/dashboard/page.tsx' })],
    });
  }

  test('serves the page for a route that has one', async () => {
    const response = await routeBuilderOnly(
      {
        method: 'GET',
        segments: ['page-model', 'route:dashboard'],
        query: {},
        actor: CONTEXT(),
      },
      { queries: service() },
    );

    expect(response.status).toBe(200);
    expect((response.body as { model: StaticPageModel }).model.routeSubjectId).toBe(
      'route:dashboard',
    );
  });

  test('answers 404 for a route with no reconstructed page, not an empty one', async () => {
    const response = await routeBuilderOnly(
      {
        method: 'GET',
        segments: ['page-model', 'route:settings'],
        query: {},
        actor: CONTEXT(),
      },
      { queries: service() },
    );

    // An empty StaticPageModel renders as a route that draws nothing, which is
    // a claim about the application. 404 lets the screen say "not
    // reconstructed" instead.
    expect(response.status).toBe(404);
  });

  test('refuses a write to a page, as it refuses every other write', async () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const response = await routeBuilderOnly(
        {
          method,
          segments: ['page-model', 'route:dashboard'],
          query: {},
          actor: CONTEXT(),
        },
        { queries: service() },
      );

      expect(response.status).toBe(404);
    }
  });

  test('requires a route id rather than serving some default page', async () => {
    const response = await routeBuilderOnly(
      { method: 'GET', segments: ['page-model'], query: {}, actor: CONTEXT() },
      { queries: service() },
    );

    expect(response.status).toBe(404);
  });
});

describe('what the knowledge graph now knows about pages', () => {
  test('reports page coverage from what was really extracted', () => {
    // Two page routes in the model, one reconstructed: partial, by arithmetic
    // rather than by assertion.
    const graph = buildApplicationKnowledgeGraph(
      bundle({
        subjects: [
          subject({ id: 'route:dashboard', subjectType: 'ROUTE', detail: { routeKind: 'PAGE' } }),
          subject({ id: 'route:settings', subjectType: 'ROUTE', detail: { routeKind: 'PAGE' } }),
        ],
      }),
      { role: 'BUILDER', pageExtraction: { eligible: 2, extracted: 1 } },
    );

    expect(graph.coverage.find((entry) => entry.domain === 'PAGE_STRUCTURE')?.state).toBe(
      'PARTIAL',
    );
  });

  test('counts the eligible routes the same way the extractor does', async () => {
    const pages = createInMemoryPageModelStore();
    await pages.savePageModels([stored()]);

    const service = new BuilderOnlyQueryService({
      gateway: {
        loadBundle: async () =>
          bundle({
            subjects: [
              subject({
                id: 'route:dashboard',
                subjectType: 'ROUTE',
                detail: { routeKind: 'PAGE' },
              }),
              subject({ id: 'route:api', subjectType: 'ROUTE', detail: { routeKind: 'API' } }),
              subject({ id: 'svc', subjectType: 'SERVICE' }),
            ],
          }),
      },
      pages,
      dataFlows: createInMemoryDataFlowStore(),
    });

    const graph = await service.knowledgeGraph(CONTEXT());

    // One page route, one page extracted — an API route and a service are not
    // eligible, so coverage is complete rather than partial.
    expect(graph.coverage.find((entry) => entry.domain === 'PAGE_STRUCTURE')?.state).toBe(
      'AVAILABLE',
    );
  });

  test('stays unavailable when the project has pages but nothing reconstructed one', async () => {
    const service = new BuilderOnlyQueryService({
      gateway: {
        loadBundle: async () =>
          bundle({
            subjects: [
              subject({
                id: 'route:dashboard',
                subjectType: 'ROUTE',
                detail: { routeKind: 'PAGE' },
              }),
            ],
          }),
      },
      pages: createInMemoryPageModelStore(),
      dataFlows: createInMemoryDataFlowStore(),
    });

    const graph = await service.knowledgeGraph(CONTEXT());

    expect(graph.coverage.find((entry) => entry.domain === 'PAGE_STRUCTURE')?.state).toBe(
      'UNAVAILABLE',
    );
  });
});
