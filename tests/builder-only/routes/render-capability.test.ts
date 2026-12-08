/**
 * One renderability policy, read by the extractor, coverage and the inspector.
 *
 * The failure this guards against is a layout offering "Open page view" while
 * the extractor never builds a page for it — a button that ends in "not
 * found" for a route that plainly exists.
 */
import { describe, expect, test } from 'vitest';

import {
  PAGE_ROUTE_KINDS,
  RECONSTRUCTABLE_ROUTE_KINDS,
  renderCapabilityOf,
} from '../../../packages/domain/src/application-knowledge/page';
import {
  ROUTE_KINDS,
  buildRouteIndex,
  projectRouteInspection,
} from '../../../packages/analysis/src/builder-only/routes';

import { appRouterGraph } from './fixtures';

describe('the render-capability policy', () => {
  test('pages and dynamic pages are reconstructed and open standalone', () => {
    for (const kind of ['PAGE', 'DYNAMIC']) {
      expect(renderCapabilityOf(kind)).toMatchObject({
        visualRole: 'PAGE',
        canReconstructPage: true,
        canOpenStandalonePageView: true,
      });
    }
  });

  test('layouts and templates compose into pages and never open on their own', () => {
    for (const kind of ['LAYOUT', 'TEMPLATE']) {
      expect(renderCapabilityOf(kind)).toMatchObject({
        canReconstructPage: false,
        canOpenStandalonePageView: false,
        participatesInComposition: true,
      });
    }
  });

  test('state files compose as states; API and unknown kinds are non-visual', () => {
    for (const kind of ['LOADING', 'ERROR', 'NOT_FOUND', 'DEFAULT']) {
      expect(renderCapabilityOf(kind).visualRole).toBe('STATE');
    }
    for (const kind of ['API', 'REDIRECT', 'MIDDLEWARE', 'SERVER_ACTION', 'UNKNOWN', undefined]) {
      expect(renderCapabilityOf(kind)).toMatchObject({
        visualRole: 'NON_VISUAL',
        canOpenStandalonePageView: false,
        participatesInComposition: false,
      });
    }
  });

  test('the extractor’s page-kind set is derived from the policy, not listed twice', () => {
    expect(PAGE_ROUTE_KINDS).toBe(RECONSTRUCTABLE_ROUTE_KINDS);
    expect([...PAGE_ROUTE_KINDS].sort()).toEqual(['DYNAMIC', 'PAGE']);
  });

  test('every catalogue kind that opens standalone is one the extractor reconstructs', () => {
    for (const kind of ROUTE_KINDS) {
      const capability = renderCapabilityOf(kind);
      if (capability.canOpenStandalonePageView) expect(capability.canReconstructPage).toBe(true);
    }
  });
});

describe('the inspector reads the policy', () => {
  const index = buildRouteIndex(appRouterGraph());
  const inspect = (id: string) => {
    const inspection = projectRouteInspection(index, id);
    if (!inspection) throw new Error(`no inspection for ${id}`);
    return inspection;
  };

  test('a page opens standalone and lists nothing it is composed into', () => {
    const page = inspect('rt_web_project');
    expect(page.capability.canOpenStandalonePageView).toBe(true);
    expect(page.composedInto).toBeUndefined();
  });

  test('a layout offers the pages that inherit it instead of a page view', () => {
    const layout = inspect('rt_web_dashboard_layout');
    expect(layout.capability.canOpenStandalonePageView).toBe(false);

    const ids = layout.composedInto?.pages.map((page) => page.subjectId) ?? [];
    expect(ids).toEqual(expect.arrayContaining(['rt_web_dashboard', 'rt_web_projects', 'rt_web_project']));
    expect(ids).not.toContain('rt_web_pricing');
    expect(ids).not.toContain('rt_web_dashboard_layout');
    expect(layout.composedInto?.total).toBe(ids.length);
  });

  test('a state file lists the pages beneath its folder', () => {
    const loading = inspect('rt_web_project_loading');
    expect(loading.capability.visualRole).toBe('STATE');
    expect(loading.composedInto?.pages.map((page) => page.subjectId)).toContain('rt_web_project');
  });
});
