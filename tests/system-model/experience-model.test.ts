/**
 * The experience model, built from a real extraction rather than from
 * hand-written subjects.
 *
 * These tests run the actual pipeline over a small Next.js application and
 * then project the experience model from it, because the failures worth
 * catching here are the ones where the model looks right in isolation and
 * describes something the repository never said: a screen invented from an
 * empty directory, an action invented from a component name, a state invented
 * from a boolean, or an unresolved target quietly resolved to make a journey
 * look complete.
 */
import { describe, expect, test } from 'vitest';

import type { SourceFile } from '../../packages/analysis/src/workspace/extract/shared';
import { buildSystemModel } from '../../packages/analysis/src/system-model';
import { buildExperienceModel } from '../../packages/domain/src/system-model';
import { buildSystemExperience } from '../../packages/projections/src/system/experience-projection';
import { bundle } from './fixtures';

const SNAPSHOT_ID = 'snp_experience_1';
const NOW = new Date('2026-08-01T09:00:00.000Z');

function file(path: string, content: string): SourceFile {
  return { path, content };
}

/**
 * A Next.js App Router application with one of each awkward case:
 *
 * - a layout containing pages;
 * - a page that links to another page;
 * - a page whose link target is computed at runtime;
 * - a form bound to a server action;
 * - a control with an evidenced handler;
 * - route-level `loading` and `error` conventions;
 * - a component imported and never rendered;
 * - a directory with no page file in it at all.
 */
function application(): SourceFile[] {
  return [
    file('package.json', JSON.stringify({ name: 'northwind', dependencies: { next: '^15.0.0' } })),
    file(
      'app/layout.tsx',
      [
        'export default function RootLayout({ children }: { children: React.ReactNode }) {',
        '  return <html><body>{children}</body></html>;',
        '}',
      ].join('\n'),
    ),
    file(
      'app/orders/page.tsx',
      [
        "import Link from 'next/link';",
        // Imported, never mounted. No action, no render, on pain of the whole
        // model being untrustworthy.
        "import { OrderDetailModal } from '../../components/OrderDetailModal';",
        '',
        'export default function OrdersPage({ next }: { next: string }) {',
        '  return (',
        '    <main>',
        '      <Link href="/orders/new">New order</Link>',
        '      <Link href={next}>Wherever this goes</Link>',
        '    </main>',
        '  );',
        '}',
      ].join('\n'),
    ),
    file('app/orders/loading.tsx', 'export default function Loading() { return <p>Loading…</p>; }'),
    file(
      'app/orders/error.tsx',
      ["'use client';", 'export default function Error() { return <p>It broke</p>; }'].join('\n'),
    ),
    file(
      'app/orders/new/page.tsx',
      [
        "import { createOrder } from './actions';",
        '',
        'export default function NewOrderPage() {',
        '  return (',
        '    <form action={createOrder}>',
        '      <button type="submit" onClick={createOrder}>Create order</button>',
        '    </form>',
        '  );',
        '}',
      ].join('\n'),
    ),
    file(
      'app/orders/new/actions.ts',
      [
        "'use server';",
        '',
        'export async function createOrder(data: FormData) {',
        '  return data;',
        '}',
      ].join('\n'),
    ),
    file(
      'app/orders/[id]/page.tsx',
      [
        "'use client';",
        '',
        'export default function OrderPage() {',
        '  async function reorder() {',
        "    await fetch('/api/orders', { method: 'POST' });",
        '  }',
        '  return <button onClick={reorder}>Order again</button>;',
        '}',
      ].join('\n'),
    ),
    file(
      'app/api/orders/route.ts',
      [
        'export async function POST(request: Request) {',
        '  return Response.json(await request.json());',
        '}',
      ].join('\n'),
    ),
    file(
      'components/OrderDetailModal.tsx',
      'export function OrderDetailModal() { return <div>Detail</div>; }',
    ),
    // A directory with no route file. Nothing here is a screen.
    file('app/orders/lib/format.ts', 'export const format = (value: string) => value.trim();'),
  ];
}

function model() {
  const built = buildSystemModel({
    tenantId: 'ten_1',
    projectId: 'prj_1',
    snapshotId: SNAPSHOT_ID,
    files: application(),
    repositoryName: 'northwind/storefront',
    branch: 'main',
    commitSha: 'abc1234def5678',
    now: () => NOW,
  });

  return buildExperienceModel(built.subjects, built.relationships, { snapshotId: SNAPSHOT_ID });
}

describe('screens', () => {
  const experience = model();

  test('a screen exists for each page, and points at its canonical route', () => {
    const patterns = experience.screens.map((screen) => screen.routePattern).sort();

    expect(patterns).toEqual(['/orders', '/orders/:id', '/orders/new']);

    for (const screen of experience.screens) {
      expect(screen.routeSubjectId).toMatch(/^sub_/);
      expect(screen.evidence.length).toBeGreaterThan(0);
    }
  });

  test('a layout is not a screen', () => {
    // The layout is a route subject and stays one. It is not something a user
    // navigates to, so it never becomes a screen of its own.
    expect(
      experience.screens.some((screen) => screen.humanName.toLowerCase().startsWith('layout')),
    ).toBe(false);
  });

  test('a directory with no route file produces no screen', () => {
    expect(experience.screens.some((screen) => screen.routePattern?.includes('lib'))).toBe(false);
  });

  test('a screen is named the way a person would name it, with the path kept beside it', () => {
    const create = experience.screens.find((screen) => screen.routePattern === '/orders/new');

    expect(create?.humanName).toBe('Create order');
    expect(create?.technicalName).toBe('/orders/new');
  });
});

describe('screen states', () => {
  const experience = model();

  test('every screen has a default state', () => {
    for (const screen of experience.screens) {
      expect(
        experience.states.some((state) => state.screenId === screen.id && state.kind === 'DEFAULT'),
      ).toBe(true);
    }
  });

  test('a route-level loading and error convention becomes a state on that screen', () => {
    const orders = experience.screens.find((screen) => screen.routePattern === '/orders');
    const kinds = experience.states
      .filter((state) => state.screenId === orders?.id)
      .map((state) => state.kind)
      .sort();

    expect(kinds).toEqual(['DEFAULT', 'ERROR', 'LOADING']);
  });

  test('a state says the convention proved it and stops there', () => {
    const loading = experience.states.find((state) => state.kind === 'LOADING');

    expect(loading?.convention).toBe('loading');
    expect(loading?.subjectId).toBeTruthy();
    // The file proves the state is reachable. What the user sees inside it is
    // not established, and the state says so rather than implying otherwise.
    expect(loading?.limitationCodes).toContain('STATE_CONTENT_NOT_ESTABLISHED_FROM_SOURCE');
  });

  test('a screen with no state convention gets no invented states', () => {
    const create = experience.screens.find((screen) => screen.routePattern === '/orders/new');
    const kinds = experience.states
      .filter((state) => state.screenId === create?.id)
      .map((state) => state.kind);

    expect(kinds).toEqual(['DEFAULT']);
  });

  test('runtime-only states are reported as unprovable rather than omitted silently', () => {
    expect(experience.limitationCodes).toContain('RUNTIME_ONLY_UI_STATES_NOT_PROVABLE_FROM_SOURCE');
  });
});

describe('user actions', () => {
  const experience = model();

  test('a form bound to a server action is a submit action', () => {
    const submits = experience.actions.filter((action) => action.kind === 'SUBMIT');

    expect(submits.length).toBeGreaterThan(0);
    expect(submits.every((action) => action.navigationKind === 'SERVER_ACTION')).toBe(true);
    expect(submits.every((action) => action.evidence.length > 0)).toBe(true);
  });

  test('a control with a resolved handler is an action, whichever way the binding was stored', () => {
    const controls = experience.actions.filter((action) => action.kind === 'CONTROL');

    expect(controls.length).toBeGreaterThan(0);
    expect(controls.every((action) => Boolean(action.targetSubjectId))).toBe(true);
    // Read from the element, not from a guess at what the button is for — and
    // now read from the words on the button rather than from its tag. The name
    // used to be the bare string `button`, and the canonical identity was built
    // from a character offset, so a non-coder was shown `/orders/button/238` as
    // the name of a thing they are meant to recognise. "Order again" is what
    // they would call it, and it is a literal in the source rather than a guess.
    expect(controls.some((action) => action.humanName === 'Order again')).toBe(true);

    // Nothing here is named after its tag or its position in a file any more.
    for (const action of controls) {
      expect(action.humanName).not.toMatch(/^(button|input|select|textarea|form)$/i);
      expect(action.humanName).not.toMatch(/\/\d+$/);
    }
  });

  test('a dynamic route is marked dynamic rather than presented as one screen', () => {
    const dynamic = experience.screens.find((screen) => screen.routePattern === '/orders/:id');

    expect(dynamic?.dynamic).toBe(true);
  });

  test('controls whose handler could not be resolved are declared missing, not implied absent', () => {
    expect(experience.limitationCodes).toContain(
      'CONTROLS_WITH_UNRESOLVED_HANDLERS_ARE_NOT_LISTED',
    );
  });

  test('an action carries the relationship that evidenced it', () => {
    for (const action of experience.actions) {
      expect(action.relationshipId).toBeTruthy();
      expect(action.origin).toBeTruthy();
    }
  });

  test('a link out of a screen is a navigate action', () => {
    const orders = experience.screens.find((screen) => screen.routePattern === '/orders');
    const navigations = experience.actions.filter(
      (action) => action.screenId === orders?.id && action.kind === 'NAVIGATE',
    );

    expect(navigations.length).toBeGreaterThan(0);
    expect(navigations.some((action) => action.navigationKind === 'LINK')).toBe(true);
  });

  test('a component that is imported and never rendered contributes no action', () => {
    expect(
      experience.actions.some((action) => action.humanName.toLowerCase().includes('modal')),
    ).toBe(false);
  });

  test('an unresolved action target stays unresolved and says so', () => {
    const unresolved = experience.actions.filter((action) => !action.targetSubjectId);

    for (const action of unresolved) {
      expect(action.limitationCodes).toContain('ACTION_TARGET_UNRESOLVED');
    }
  });
});

describe('navigation', () => {
  const experience = model();

  test('a link between two pages is navigation between two screens', () => {
    const orders = experience.screens.find((screen) => screen.routePattern === '/orders');
    const create = experience.screens.find((screen) => screen.routePattern === '/orders/new');

    const step = experience.navigation.find(
      (candidate) => candidate.fromScreenId === orders?.id && candidate.toScreenId === create?.id,
    );

    expect(step).toBeDefined();
    expect(step?.kind).toBe('LINK');
    expect(step?.relationshipId).toBeTruthy();
  });

  test('a computed link target is kept as unresolved navigation, not dropped', () => {
    const unresolved = experience.navigation.filter((step) => !step.toScreenId);

    expect(unresolved.length).toBeGreaterThan(0);
    for (const step of unresolved) {
      const explained =
        step.limitationCodes.includes('NAVIGATION_TARGET_UNRESOLVED') ||
        step.limitationCodes.includes('NAVIGATION_TARGET_IS_NOT_A_SCREEN');

      expect(explained).toBe(true);
    }
  });

  test('every navigation step refers to a canonical relationship', () => {
    for (const step of experience.navigation) {
      expect(step.relationshipId).toBeTruthy();
      expect(step.evidence.length).toBeGreaterThan(0);
    }
  });
});

describe('an empty or unrecognised model', () => {
  test('produces no screens and says why, rather than throwing', () => {
    const empty = buildExperienceModel([], []);

    expect(empty.screens).toEqual([]);
    expect(empty.limitationCodes).toContain('NO_ROUTES_EXTRACTED_NO_SCREENS_CAN_BE_BUILT');
    expect(empty.limitationCodes).toContain('NO_EVIDENCED_USER_ACTIONS_FOUND');
  });
});

describe('role projection', () => {
  const built = buildSystemModel({
    tenantId: 'ten_1',
    projectId: 'prj_1',
    snapshotId: SNAPSHOT_ID,
    files: application(),
    repositoryName: 'northwind/storefront',
    now: () => NOW,
  });

  const source = bundle({
    subjects: [...built.subjects],
    relationships: [...built.relationships],
  });

  test('a builder sees the technical identity behind each screen', () => {
    const payload = buildSystemExperience(source, { role: 'BUILDER', now: NOW });

    expect(payload.screens.length).toBeGreaterThan(0);
    expect(payload.screens.some((screen) => Boolean(screen.technicalName))).toBe(true);
  });

  test('an observer sees the screens and not the paths behind them', () => {
    const payload = buildSystemExperience(source, { role: 'OBSERVER', now: NOW });

    expect(payload.screens.length).toBeGreaterThan(0);
    for (const screen of payload.screens) {
      expect(screen.technicalName).toBeUndefined();
      expect(screen.humanName.startsWith('/')).toBe(false);
    }

    // Source literals are withheld from an observer, but the gap they describe is
    // not: an unresolved action still reports itself as unresolved.
    for (const action of payload.actions) {
      expect(action.unresolvedTargetRef).toBeUndefined();
    }
  });

  test('the payload states what it could not establish', () => {
    const payload = buildSystemExperience(source, { role: 'BUILDER', now: NOW });

    expect(payload.limitations.length).toBeGreaterThan(0);
  });
});
