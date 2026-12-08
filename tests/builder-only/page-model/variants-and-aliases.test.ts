/**
 * Conditional styling, and the honesty it demands.
 *
 * A media-query rule folded into the base style makes a phone page and a
 * desktop page render identically, and neither is what the repository says. A
 * dark-theme rule applied unconditionally is not a theme, it is a wrong
 * colour. And a page whose styling expresses no width-conditional rule must
 * say so, because a canvas that resizes without changing looks exactly like a
 * source that says it should not.
 */
import { describe, expect, it } from 'vitest';

import { extractStaticPageModel } from '../../../packages/analysis/src/builder-only/page-model';
import { findBySourceName } from './helpers';

function file(path: string, lines: readonly string[]): { path: string; content: string } {
  return { path, content: lines.join('\n') };
}

const LAYOUT = file('app/layout.tsx', [
  'export default function RootLayout({ children }) {',
  '  return <div>{children}</div>;',
  '}',
]);

function build(files: readonly { path: string; content: string }[]) {
  return extractStaticPageModel({
    routeSubjectId: 'sub_variants',
    snapshotId: 'snp_1',
    pageFile: 'app/page.tsx',
    files: [LAYOUT, ...files],
  });
}

describe('media queries', () => {
  const model = build([
    file('app/page.tsx', [
      'export default function Page() {',
      '  return <main className="board">Board</main>;',
      '}',
    ]),
    file('app/globals.css', [
      '.board { display: block; padding: 8px; }',
      '@media (min-width: 768px) {',
      '  .board { display: grid; }',
      '}',
      '@media (prefers-color-scheme: dark) {',
      '  .board { background-color: #101418; }',
      '}',
    ]),
  ]);

  const board = findBySourceName(model, 'main')[0];

  it('never applies a media-query rule unconditionally', () => {
    const grid = board?.styles.find((token) => token.value === 'grid');
    expect(grid?.viewportId).toBe('vp_min_768');

    const base = board?.styles.find((token) => token.value === 'block');
    expect(base?.viewportId).toBeUndefined();
  });

  it('offers the viewport the page itself conditions on, with its real width', () => {
    const viewport = (model.viewports ?? []).find((entry) => entry.id === 'vp_min_768');
    expect(viewport?.minWidth).toBe(768);
    expect(viewport?.derivation).toBe('RESOLVED');
  });

  it('reads a colour-scheme query as a theme rather than a width', () => {
    const dark = board?.styles.find((token) => token.theme === 'dark');
    expect(dark?.property).toBe('background-color');
    expect(dark?.source).toBe('THEME_TOKEN');
    expect((model.themeVariants ?? []).map((theme) => theme.id)).toContain('dark');
  });

  it('orders the base declaration before the rule that overrides it', () => {
    const properties = (board?.styles ?? []).filter((token) => token.property === 'display');
    expect(properties.map((token) => token.value)).toEqual(['block', 'grid']);
  });

  it('never claims a rule behind a pseudo-class the replica cannot enter', () => {
    const hovered = build([
      file('app/page.tsx', [
        'export default function Page() {',
        '  return <main className="board">Board</main>;',
        '}',
      ]),
      file('app/globals.css', ['.board:hover { background-color: red; }']),
    ]);

    const main = findBySourceName(hovered, 'main')[0];
    expect(main?.styles.some((token) => token.value === 'red')).toBe(false);
  });
});

describe('utility prefixes', () => {
  const model = build([
    file('app/page.tsx', [
      'export default function Page() {',
      '  return <main className="flex md:grid dark:bg-slate-900 hover:underline">Board</main>;',
      '}',
    ]),
  ]);

  const main = findBySourceName(model, 'main')[0];

  it('reads a breakpoint prefix as a viewport condition on that class', () => {
    const grid = main?.styles.find((token) => token.value === 'grid');
    expect(grid?.viewportId).toBe('vp_min_768');
  });

  it('says the breakpoint width was assumed rather than read from the repository', () => {
    const viewport = (model.viewports ?? []).find((entry) => entry.id === 'vp_min_768');
    expect(viewport?.derivation).toBe('INFERRED');
    expect(viewport?.limitationCodes).toContain('RESPONSIVE_BREAKPOINT_ASSUMED');
  });

  it('reads a theme prefix as a theme condition', () => {
    const dark = main?.styles.find((token) => token.theme === 'dark');
    expect(dark?.value).toBe('bg-slate-900');
  });

  it('leaves a prefix it cannot name attached to the class rather than dropping it', () => {
    const hover = main?.styles.find((token) => token.value === 'hover:underline');
    expect(hover).toBeDefined();
    expect(hover?.viewportId).toBeUndefined();
  });
});

describe('when nothing conditional is found', () => {
  it('says so instead of leaving an empty list to be read as "none"', () => {
    const model = build([
      file('app/page.tsx', ['export default function Page() {', '  return <p>Flat</p>;', '}']),
    ]);

    expect(model.viewports).toEqual([]);
    expect(model.limitations).toContain('RESPONSIVE_VARIANTS_NOT_ESTABLISHED');
    expect(model.limitations).toContain('THEME_VARIANTS_NOT_ESTABLISHED');
  });
});

describe('class combiners', () => {
  it('resolves a clsx call whose arguments the source settles', () => {
    const model = build([
      file('app/page.tsx', [
        "import clsx from 'clsx';",
        "const base = 'card';",
        'export default function Page() {',
        "  return <div className={clsx(base, { 'card--wide': true, 'card--tall': false })}>Body</div>;",
        '}',
      ]),
      file('app/globals.css', [
        '.card { padding: 12px; }',
        '.card--wide { width: 100%; }',
        '.card--tall { height: 100%; }',
      ]),
    ]);

    const values = findBySourceName(model, 'div').flatMap((node) =>
      node.styles.map((token) => `${token.property}:${token.value}`),
    );
    expect(values).toContain('padding:12px');
    expect(values).toContain('width:100%');
    expect(values).not.toContain('height:100%');
  });

  it('claims nothing from a condition the source does not settle', () => {
    const model = build([
      file('app/page.tsx', [
        "import { cn } from './cn';",
        'export default function Page({ active }) {',
        "  return <div className={cn('card', active && 'card--wide')}>Body</div>;",
        '}',
      ]),
      file('app/cn.ts', ['export function cn(...parts) { return parts.join(" "); }']),
      file('app/globals.css', ['.card { padding: 12px; }', '.card--wide { width: 100%; }']),
    ]);

    const values = findBySourceName(model, 'div').flatMap((node) =>
      node.styles.map((token) => token.value),
    );
    expect(values).toContain('12px');
    expect(values).not.toContain('100%');
  });
});

describe('tsconfig path aliases', () => {
  it('opens a component reached through the repository’s own paths mapping', () => {
    const model = build([
      file('tsconfig.json', [
        '{',
        '  // the repository maps its own root',
        '  "compilerOptions": {',
        '    "baseUrl": ".",',
        '    "paths": { "@ui/*": ["src/design/*"], "@/*": ["src/*"] },',
        '  }',
        '}',
      ]),
      file('app/page.tsx', [
        "import { Banner } from '@ui/Banner';",
        'export default function Page() {',
        '  return <Banner />;',
        '}',
      ]),
      file('src/design/Banner.tsx', [
        'export function Banner() {',
        '  return <header>Aliased banner</header>;',
        '}',
      ]),
    ]);

    expect(findBySourceName(model, 'header')[0]?.text?.literal).toBe('Aliased banner');
  });

  it('prefers the longer alias prefix, as the compiler does', () => {
    const model = build([
      file('tsconfig.json', [
        '{ "compilerOptions": { "paths": { "@/*": ["wrong/*"], "@/ui/*": ["right/*"] } } }',
      ]),
      file('app/page.tsx', [
        "import { Banner } from '@/ui/Banner';",
        'export default function Page() { return <Banner />; }',
      ]),
      file('right/Banner.tsx', ['export function Banner() { return <header>Right</header>; }']),
      file('wrong/ui/Banner.tsx', ['export function Banner() { return <header>Wrong</header>; }']),
    ]);

    expect(findBySourceName(model, 'header')[0]?.text?.literal).toBe('Right');
  });

  it('reports an aliased specifier that matches no file rather than guessing another root', () => {
    const model = build([
      file('tsconfig.json', ['{ "compilerOptions": { "paths": { "@/*": ["src/*"] } } }']),
      file('app/page.tsx', [
        "import { Missing } from '@/Missing';",
        'export default function Page() { return <Missing />; }',
      ]),
    ]);

    const node = findBySourceName(model, 'Missing')[0];
    expect(node?.kind).toBe('COMPONENT');
    expect(node?.limitationCodes).toContain('COMPONENT_NOT_RESOLVED');
  });
});
