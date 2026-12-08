/**
 * Eight ways a reconstruction was confidently wrong.
 *
 * None of these broke a test, none of them threw, and every one of them put
 * something on the page that the source does not say. They are grouped here
 * rather than scattered because they share a shape worth naming: each was a
 * reading that looked right in the common case and produced a specific,
 * plausible falsehood in a case nobody had tried.
 */
import { describe, expect, it } from 'vitest';

import { extractStaticPageModel } from '../../../packages/analysis/src/builder-only/page-model';
import { classifyCondition } from '../../../packages/analysis/src/builder-only/page-model/conditions';
import { allNodes, findBySourceName } from './helpers';

function file(path: string, lines: readonly string[]): { path: string; content: string } {
  return { path, content: lines.join('\n') };
}

const LAYOUT = file('app/layout.tsx', [
  'export default function RootLayout({ children }) { return <div>{children}</div>; }',
]);

function build(files: readonly { path: string; content: string }[]) {
  return extractStaticPageModel({
    routeSubjectId: 'sub_regressions',
    snapshotId: 'snp_1',
    pageFile: 'app/page.tsx',
    files: [LAYOUT, ...files],
  });
}

describe('`+` between numbers', () => {
  it('adds rather than concatenating', () => {
    const model = build([
      file('app/page.tsx', [
        'const base = 2;',
        'const extra = 3;',
        'export default function Page() { return <h1>{base + extra}</h1>; }',
      ]),
    ]);

    // "23" is a number the source does not contain, presented as resolved.
    expect(findBySourceName(model, 'h1')[0]?.text?.literal).toBe('5');
  });

  it('still concatenates when either side is a string', () => {
    const model = build([
      file('app/page.tsx', [
        "const label = 'Step ';",
        'const step = 2;',
        'export default function Page() { return <h1>{label + step}</h1>; }',
      ]),
    ]);

    expect(findBySourceName(model, 'h1')[0]?.text?.literal).toBe('Step 2');
  });
});

describe('condition classification', () => {
  it('reads a `can…` guard as a permission check', () => {
    expect(classifyCondition('canEdit').kind).toBe('PERMISSION_DENIED');
  });

  it('does not read every word starting with "can" as one', () => {
    // The `i` flag on a pattern containing `[A-Z]` matched `cancelled` and
    // `canvasReady`, labelling ordinary state a permission guard.
    expect(classifyCondition('cancelled').kind).not.toBe('PERMISSION_DENIED');
    expect(classifyCondition('canvasReady').kind).not.toBe('PERMISSION_DENIED');
  });
});

describe('text beside an expression', () => {
  it('keeps the space the source wrote', () => {
    const model = build([
      file('app/page.tsx', [
        "const name = 'World';",
        'export default function Page() { return <h1>Hello {name}</h1>; }',
      ]),
    ]);

    expect(findBySourceName(model, 'h1')[0]?.text?.literal).toBe('Hello World');
  });

  it('does not invent a space where the source wrote a line break', () => {
    const model = build([
      file('app/page.tsx', [
        "const name = 'World';",
        'export default function Page() {',
        '  return (',
        '    <h1>',
        '      {name}',
        '    </h1>',
        '  );',
        '}',
      ]),
    ]);

    expect(findBySourceName(model, 'h1')[0]?.text?.literal).toBe('World');
  });
});

describe('a component whose only return is guarded', () => {
  const model = build([
    file('app/page.tsx', [
      "import { Banner } from './Banner';",
      'export default function Page() { return <main><Banner /></main>; }',
    ]),
    file('app/Banner.tsx', [
      'export function Banner({ isLoading }) {',
      '  if (isLoading) {',
      '    return <p>Still loading</p>;',
      '  }',
      '  return null;',
      '}',
    ]),
  ]);

  it('keeps the guard instead of drawing the branch unconditionally', () => {
    const loading = allNodes(model).find((node) => node.text?.literal === 'Still loading');
    expect(loading).toBeDefined();
    expect(loading?.stateIds.length).toBeGreaterThan(0);
  });

  it('names the state after the guard the source wrote', () => {
    expect(model.states.some((state) => state.condition === 'isLoading')).toBe(true);
  });
});

describe('a stylesheet with a brace inside a string', () => {
  const model = build([
    file('app/page.tsx', [
      'export default function Page() {',
      '  return <main className="after"><span className="quoted">Body</span></main>;',
      '}',
    ]),
    file('app/globals.css', [
      '@media (min-width: 768px) {',
      '  .quoted::after { content: "}"; }',
      '  .after { display: grid; }',
      '}',
      '/* a comment with a } in it */',
      '.after { color: red; }',
    ]),
  ]);

  it('does not let the brace close the media query early', () => {
    // A `}` inside a string used to pop the `@media` prelude, so every rule
    // after it in the block was indexed as unconditional and applied at
    // every canvas width.
    const main = findBySourceName(model, 'main')[0];
    const grid = main?.styles.find((token) => token.value === 'grid');
    expect(grid?.viewportId).toBe('vp_min_768');
  });

  it('reads the rule after the comment normally', () => {
    const main = findBySourceName(model, 'main')[0];
    const red = main?.styles.find((token) => token.value === 'red');
    expect(red).toBeDefined();
    expect(red?.viewportId).toBeUndefined();
  });
});

describe('a utility class this reader gives up on', () => {
  it('offers no viewport the page is not actually conditioned on', () => {
    const model = build([
      file('app/page.tsx', [
        'export default function Page() {',
        '  return <main className="md:hover:flex">Body</main>;',
        '}',
      ]),
    ]);

    // The prefix chain is not understood, so the class is kept whole — and
    // the breakpoint it mentions must not reach the width selector, which
    // would offer a "Source" width nothing on this page responds to.
    expect(model.viewports).toEqual([]);
    expect(model.limitations).toContain('RESPONSIVE_VARIANTS_NOT_ESTABLISHED');
    const main = findBySourceName(model, 'main')[0];
    expect(main?.styles.some((token) => token.value === 'md:hover:flex')).toBe(true);
  });
});
