/**
 * A component is one function and several pages.
 *
 * The early return for the loading case, the `if` that returns a permission
 * notice, the `switch` over a status — each is a view a builder's users see,
 * and only one is ever on screen. Drawing the first and stopping loses the
 * rest silently; drawing all of them at once composes a page the application
 * can never be in. The assertions below pin the third answer: every branch is
 * reachable through the state selector, and no two are ever drawn together.
 */
import { describe, expect, it } from 'vitest';
import type { StaticPageModel } from '@procli/contracts';

import { extractStaticPageModel } from '../../../packages/analysis/src/builder-only/page-model';
import { allNodes, pageNode } from './helpers';

function file(path: string, lines: readonly string[]): { path: string; content: string } {
  return { path, content: lines.join('\n') };
}

const LAYOUT = file('app/layout.tsx', [
  'export default function RootLayout({ children }) {',
  '  return <div>{children}</div>;',
  '}',
]);

function build(pageLines: readonly string[]): StaticPageModel {
  return extractStaticPageModel({
    routeSubjectId: 'sub_branches',
    snapshotId: 'snp_1',
    pageFile: 'app/page.tsx',
    files: [LAYOUT, file('app/page.tsx', pageLines)],
  });
}

/** The literal strings drawn when one state is selected, in document order. */
function textsInState(model: StaticPageModel, stateId: string | undefined): string[] {
  return allNodes(model)
    .filter((node) => node.stateIds.length === 0 || (stateId ? node.stateIds.includes(stateId) : false))
    .map((node) => node.text?.literal)
    .filter((text): text is string => text !== undefined);
}

function stateByCondition(model: StaticPageModel, fragment: string) {
  return model.states.find((state) => state.condition?.includes(fragment));
}

describe('early returns', () => {
  const model = build([
    'export default function Page({ isLoading, projects }) {',
    '  if (isLoading) {',
    '    return <p>Loading your projects</p>;',
    '  }',
    '  return <h1>Your projects</h1>;',
    '}',
  ]);

  it('keeps every returning branch instead of drawing only the first', () => {
    const literals = allNodes(model)
      .map((node) => node.text?.literal)
      .filter(Boolean);

    expect(literals).toContain('Loading your projects');
    expect(literals).toContain('Your projects');
  });

  it('makes each branch a selectable state named after its guard', () => {
    const loading = stateByCondition(model, 'isLoading');
    expect(loading).toBeDefined();
    expect(loading?.kind).toBe('LOADING');
    expect(loading?.derivation).toBe('INFERRED');
    expect(loading?.evidence.length).toBeGreaterThan(0);
  });

  it('never draws two mutually exclusive branches together', () => {
    const loading = stateByCondition(model, 'isLoading');
    expect(textsInState(model, loading?.id)).toContain('Loading your projects');
    expect(textsInState(model, loading?.id)).not.toContain('Your projects');
  });

  it('reports that the component draws more than one view', () => {
    const page = pageNode(model);
    expect(page?.limitationCodes).toContain('MULTIPLE_RETURN_BRANCHES');
  });
});

describe('if/else returns', () => {
  const model = build([
    'export default function Page({ canEdit }) {',
    '  if (canEdit) {',
    '    return <button>Edit</button>;',
    '  } else {',
    '    return <p>Read only</p>;',
    '  }',
    '}',
  ]);

  it('records the else arm as the negation of its own condition', () => {
    const negated = model.states.find((state) => state.condition?.startsWith('!('));
    expect(negated?.condition).toBe('!(canEdit)');
  });

  it('classifies a permission guard rather than calling it a plain variant', () => {
    const positive = model.states.find((state) => state.condition === 'canEdit');
    expect(positive?.kind).toBe('PERMISSION_DENIED');
  });
});

describe('switch returns', () => {
  const model = build([
    'export default function Page({ status }) {',
    '  switch (status) {',
    "    case 'loading':",
    '      return <p>Working</p>;',
    "    case 'error':",
    '      return <p>It failed</p>;',
    '    default:',
    '      return <p>Done</p>;',
    '  }',
    '}',
  ]);

  it('reads each case as an equality against the switch subject', () => {
    const conditions = model.states.map((state) => state.condition).filter(Boolean);
    expect(conditions).toContain("status === 'loading'");
    expect(conditions).toContain("status === 'error'");
  });

  it('gives the default clause a state of its own', () => {
    const fallback = model.states.find((state) => state.condition?.includes('no other'));
    expect(fallback).toBeDefined();
    expect(textsInState(model, fallback?.id)).toContain('Done');
  });

  it('draws all three views somewhere, and never together', () => {
    const literals = allNodes(model).map((node) => node.text?.literal);
    expect(literals).toEqual(expect.arrayContaining(['Working', 'It failed', 'Done']));

    const loading = stateByCondition(model, "'loading'");
    expect(textsInState(model, loading?.id)).not.toContain('It failed');
  });
});

describe('bounds', () => {
  it('stops expanding branches past the limit and says so', () => {
    const guards = Array.from(
      { length: 20 },
      (_unused, index) => `  if (flag${index}) return <p>View ${index}</p>;`,
    );
    const model = build([
      `export default function Page({ ${Array.from({ length: 20 }, (_u, i) => `flag${i}`).join(', ')} }) {`,
      ...guards,
      '  return <p>Fallback</p>;',
      '}',
    ]);

    expect(model.limitations).toContain('BRANCH_LIMIT_REACHED');
    expect(model.states.length).toBeLessThan(25);
  });

  it('leaves a single-branch component with no extra states', () => {
    const model = build(['export default function Page() {', '  return <h1>Only view</h1>;', '}']);

    expect(model.states.filter((state) => state.kind !== 'DEFAULT')).toHaveLength(0);
  });
});

/**
 * The branch nobody guards is the page.
 *
 * A component with one early return puts its entire body behind the
 * fall-through branch. If that branch gets a state of its own, the route opens
 * on the default state showing its layout chrome and nothing else — the page
 * is all there, and all of it is hidden. That failure is invisible in a unit
 * test of the extractor and obvious the moment anyone looks at the screen,
 * which is exactly the kind this assertion exists to keep caught.
 */
describe('the default view', () => {
  const model = build([
    'export default function Page({ isLoading }) {',
    '  if (isLoading) return <p>Loading</p>;',
    '  return <main><h1>Your projects</h1></main>;',
    '}',
  ]);

  it('draws the unguarded branch in the page default state', () => {
    const fallback = model.states.find((state) => state.kind === 'DEFAULT');
    expect(fallback).toBeDefined();
    expect(textsInState(model, fallback?.id)).toContain('Your projects');
  });

  it('keeps exactly one default state rather than two side by side', () => {
    expect(model.states.filter((state) => state.kind === 'DEFAULT')).toHaveLength(1);
  });

  it('still keeps the guarded branch out of the default view', () => {
    const fallback = model.states.find((state) => state.kind === 'DEFAULT');
    expect(textsInState(model, fallback?.id)).not.toContain('Loading');
  });
});
