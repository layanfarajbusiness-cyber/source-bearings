/**
 * One route explained to somebody who does not read code.
 *
 * The inspector is where this product either earns trust or loses it. Every
 * sentence it produces is a claim about a repository the reader cannot check,
 * so the tests below are mostly about what it is not allowed to say: it may
 * not turn an absence of evidence into a "no", it may not resolve a
 * disagreement between two sources by picking one, and it may not describe
 * what happens when the application runs.
 *
 * The fixed section order is asserted too. A reader learning an unfamiliar
 * application is learning the shape of the explanation at the same time, and a
 * panel that reorders itself makes them re-find the answer on every route.
 */
import { describe, expect, test } from 'vitest';

import {
  ROUTE_INSPECTOR_SECTIONS,
  buildRouteIndex,
  projectRouteInspection,
} from '../../../packages/analysis/src/builder-only/routes';
import type { RouteInspectorSectionKey } from '../../../packages/analysis/src/builder-only/routes';

import { appRouterGraph } from './fixtures';

const index = buildRouteIndex(appRouterGraph());

function inspect(subjectId: string) {
  const inspection = projectRouteInspection(index, subjectId);
  if (!inspection) throw new Error(`no inspection for ${subjectId}`);
  return inspection;
}

function section(subjectId: string, key: RouteInspectorSectionKey): string {
  return inspect(subjectId)
    .sections.find((entry) => entry.key === key)!
    .lines.map((line) => line.text)
    .join(' ');
}

describe('the route inspector', () => {
  test('answers the same nine questions in the same order on every route', () => {
    for (const subjectId of ['rt_web_home', 'rt_web_api_projects', 'rt_admin_users']) {
      expect(inspect(subjectId).sections.map((entry) => entry.key)).toEqual([
        ...ROUTE_INSPECTOR_SECTIONS,
      ]);
    }
  });

  test('opens with a sentence a non-coder can read', () => {
    expect(section('rt_web_pricing', 'WHAT_IT_IS')).toContain(
      'This is a page visitors can open at /pricing.',
    );
    expect(section('rt_web_api_projects', 'WHAT_IT_IS')).toContain(
      'It answers with data, not a screen.',
    );
    expect(section('rt_web_about', 'WHAT_IT_IS')).toContain('sends the visitor straight on');
  });

  test('explains a route group as organisation rather than as address', () => {
    expect(section('rt_web_pricing', 'HOW_THE_URL_IS_FORMED')).toContain(
      'The (marketing) group organises the source files but does not appear in the URL.',
    );
  });

  test('explains each dynamic part of the address in its own words', () => {
    expect(section('rt_web_project', 'HOW_THE_URL_IS_FORMED')).toContain(
      '[projectId] — stands for a value',
    );
    expect(section('rt_web_docs', 'HOW_THE_URL_IS_FORMED')).toContain(
      'also matches when nothing is there',
    );
    expect(section('rt_web_files', 'HOW_THE_URL_IS_FORMED')).toContain(
      'matches everything remaining',
    );
  });

  test('names the layouts a route is drawn inside, outermost first', () => {
    const contains = inspect('rt_web_project').sections.find(
      (entry) => entry.key === 'WHAT_CONTAINS_IT',
    )!;

    expect(contains.lines[0]?.subjectId).toBe('rt_web_root_layout');
    expect(contains.lines[1]?.subjectId).toBe('rt_web_dashboard_layout');
    expect(contains.lines[0]?.text).toContain('drawn inside');
  });

  test('says an absent inbound path is an absent finding, not an unreachable route', () => {
    const text = section('rt_web_docs', 'WHAT_CAN_REACH_IT');

    expect(text).toContain('No inbound route was established');
    expect(text).toContain('does not prove the page is unreachable');
    expect(text).not.toMatch(/\bunreachable\.$/);
  });

  test('says an absent gate is an absent finding, not an open route', () => {
    expect(section('rt_web_docs', 'WHAT_CAN_REACH_IT')).toContain(
      'not proof the route is open',
    );
    expect(section('rt_web_dashboard', 'WHAT_CAN_REACH_IT')).toContain(
      'found a sign-in or permission check',
    );
  });

  test('reports an unresolved destination as unresolved rather than as nothing', () => {
    const text = section('rt_web_project', 'WHERE_IT_LEADS');

    expect(text).toContain('`/projects/${next}`');
    expect(text).toContain('known only while the application runs');
  });

  test('lists what is nested beneath a route, and the states beside it', () => {
    const text = section('rt_web_projects', 'WHAT_IT_CONTAINS');

    expect(text).toContain('/projects/[projectId]');
    expect(text).toContain('Project detail');
  });

  test('distinguishes an empty branch from one that was never read', () => {
    expect(section('rt_web_pricing', 'WHAT_IT_CONTAINS')).toContain(
      'Nothing is nested beneath this route in the source tree.',
    );
  });

  test('describes an intercepting route and a parallel slot in plain words', () => {
    const text = section('rt_web_project_modal', 'WHAT_IT_IS');

    expect(text).toContain('takes over');
    expect(text).toContain('@modal slot');
  });

  test('keeps the technical identity out of the first eight sections', () => {
    const inspection = inspect('rt_web_pricing');

    for (const entry of inspection.sections.filter(
      (candidate) => candidate.key !== 'SOURCE_EVIDENCE' && candidate.key !== 'WHERE_IT_APPEARS',
    )) {
      for (const line of entry.lines) {
        expect(line.technical ?? false, `${entry.key}: ${line.text}`).toBe(false);
      }
    }

    const evidence = inspection.sections.find((entry) => entry.key === 'SOURCE_EVIDENCE')!;
    expect(evidence.lines.every((line) => line.technical)).toBe(true);
    expect(evidence.lines[0]?.text).toContain('apps/web/src/app/(marketing)/pricing/page.tsx:1-12');
    expect(evidence.lines[0]?.text).toContain('c0ffee1');
    expect(evidence.lines[0]?.text).toContain('next-app-router');
  });

  test('says when a reader is not being shown where the evidence is', () => {
    const withheld = buildRouteIndex({
      ...appRouterGraph(),
      subjects: appRouterGraph().subjects.map((subject) =>
        subject.id === 'rt_web_pricing'
          ? { ...subject, detail: undefined, evidence: [] }
          : subject,
      ),
    });

    const text = projectRouteInspection(withheld, 'rt_web_pricing')!
      .sections.find((entry) => entry.key === 'SOURCE_EVIDENCE')!
      .lines.map((line) => line.text)
      .join(' ');

    expect(text).toContain('No source evidence is attached');
  });

  test('shows both spellings when two sources describe one route differently', () => {
    const conflicting = buildRouteIndex({
      ...appRouterGraph(),
      subjects: appRouterGraph().subjects.map((subject) =>
        subject.id === 'rt_web_pricing'
          ? { ...subject, detail: { ...subject.detail, routePattern: '/plans' } }
          : subject,
      ),
    });

    const text = projectRouteInspection(conflicting, 'rt_web_pricing')!
      .sections.find((entry) => entry.key === 'WHAT_IT_IS')!
      .lines.map((line) => line.text)
      .join(' ');

    expect(text).toContain('/pricing');
    expect(text).toContain('/plans');
    expect(text).toContain('nothing here can settle which is right');
  });

  test('does not treat two notations for one route as a disagreement', () => {
    // `/projects/:projectId` and `/projects/[projectId]` are one route said
    // twice. So are `/docs/[[...slug]]` and `/docs/:slug*`: the flavour of
    // parameter notation differs, the address does not.
    for (const subjectId of ['rt_web_project', 'rt_web_docs', 'rt_web_files']) {
      expect(section(subjectId, 'WHAT_IT_IS')).not.toContain('describe this route differently');
    }
  });

  test('returns nothing for a subject that is not a route', () => {
    expect(projectRouteInspection(index, 'app_web')).toBeUndefined();
  });
});
