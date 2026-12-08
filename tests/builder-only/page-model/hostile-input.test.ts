/**
 * A repository written to attack the thing reading it.
 *
 * Every input here is attacker-controlled by definition: Procli analyses
 * repositories it did not write, and a customer's repository is the one place
 * a hostile file can be planted with no review. These assertions are about the
 * paths this change opened — a JSONC parser over `tsconfig`, a CSS scanner, a
 * static-value folder and a prop binder — each of which is new surface between
 * a repository and the interface.
 *
 * The bar is not "does not crash". It is that nothing in a repository can turn
 * into code, reach outside the snapshot, or arrive in Procli's own document as
 * anything but escaped text.
 */
import { describe, expect, it } from 'vitest';
import { safeStyle, refusedStyleTokens } from '../../../apps/web/src/features/builder-only/page-view';

import { extractStaticPageModel } from '../../../packages/analysis/src/builder-only/page-model';
import { allNodes, findBySourceName } from './helpers';

function file(path: string, lines: readonly string[]): { path: string; content: string } {
  return { path, content: lines.join('\n') };
}

const LAYOUT = file('app/layout.tsx', [
  'export default function RootLayout({ children }) { return <div>{children}</div>; }',
]);

function build(files: readonly { path: string; content: string }[]) {
  return extractStaticPageModel({
    routeSubjectId: 'sub_hostile',
    snapshotId: 'snp_1',
    pageFile: 'app/page.tsx',
    files: [LAYOUT, ...files],
  });
}

describe('a hostile tsconfig', () => {
  it('cannot resolve a module to anything outside the snapshot', () => {
    const model = build([
      file('tsconfig.json', [
        '{ "compilerOptions": { "baseUrl": "../../../../../../etc", "paths": { "@/*": ["*"] } } }',
      ]),
      file('app/page.tsx', [
        "import { Passwd } from '@/passwd';",
        'export default function Page() { return <Passwd />; }',
      ]),
    ]);

    // Resolution only ever consults the in-memory snapshot, so a traversal
    // target simply matches nothing. There is no filesystem to reach.
    const node = findBySourceName(model, 'Passwd')[0];
    expect(node?.kind).toBe('COMPONENT');
    expect(node?.limitationCodes).toContain('COMPONENT_NOT_RESOLVED');
  });

  it('survives a config that is not valid JSON at all', () => {
    const model = build([
      file('tsconfig.json', ['{ "compilerOptions": { "paths": { unterminated']),
      file('app/page.tsx', ['export default function Page() { return <h1>Still drawn</h1>; }']),
    ]);

    expect(findBySourceName(model, 'h1')[0]?.text?.literal).toBe('Still drawn');
  });

  it('does not treat a comment marker inside a path string as a comment', () => {
    const model = build([
      file('tsconfig.json', [
        '{ "compilerOptions": { "paths": { "@//x/*": ["src/*"], "@/*": ["src/*"] } } }',
      ]),
      file('app/page.tsx', [
        "import { Banner } from '@/Banner';",
        'export default function Page() { return <Banner />; }',
      ]),
      file('src/Banner.tsx', ['export function Banner() { return <header>Resolved</header>; }']),
    ]);

    expect(findBySourceName(model, 'header')[0]?.text?.literal).toBe('Resolved');
  });
});

describe('a hostile stylesheet', () => {
  const model = build([
    file('app/page.tsx', [
      'export default function Page() {',
      '  return <main className="attack">Body</main>;',
      '}',
    ]),
    file('app/globals.css', [
      '.attack {',
      '  background-image: url("https://evil.example/pixel.png");',
      '  position: fixed;',
      '  top: 0;',
      '  left: 0;',
      '  z-index: 2147483647;',
      '  color: red; }',
      '@media (min-width: 768px) {',
      '  .attack { position: fixed; content: "}"; }',
      '}',
    ]),
  ]);

  const main = findBySourceName(model, 'main')[0];

  it('keeps every declaration as a token rather than as a CSS string', () => {
    for (const token of main?.styles ?? []) {
      expect(typeof token.property).toBe('string');
      expect(typeof token.value).toBe('string');
      expect(token.property).not.toContain(';');
    }
  });

  it('refuses to apply anything that could load a resource or leave the replica', () => {
    const applied = safeStyle(main?.styles ?? [], { viewportIds: ['vp_min_768'] });

    // `fixed` and an unbounded z-index are what would let the element leave
    // the replica or cover Procli's chrome; both are refused by value. `top`
    // itself is allowed since Rendering 2.0, and is inert without a position.
    expect(applied.position).toBeUndefined();
    expect(applied.zIndex).toBeUndefined();
    expect(applied.backgroundImage).toBeUndefined();
    // The one harmless declaration still arrives, so the refusal is targeted
    // rather than the renderer giving up on the element.
    expect(applied.color).toBe('red');
  });

  it('reports each refusal with a reason instead of dropping it in silence', () => {
    const refused = refusedStyleTokens(main?.styles ?? []);
    expect(refused.length).toBeGreaterThan(0);
    for (const entry of refused) expect(entry.reason.length).toBeGreaterThan(0);
  });

  it('does not let a conditional rule smuggle a refused property in behind a breakpoint', () => {
    const fixed = (main?.styles ?? []).filter((token) => token.property === 'position');
    expect(fixed.length).toBeGreaterThan(0);
    expect(safeStyle(fixed, { viewportIds: ['vp_min_768'] }).position).toBeUndefined();
  });
});

describe('a hostile page', () => {
  it('carries an inline SVG as a node, never as markup to inject', () => {
    const model = build([
      file('app/page.tsx', [
        'export default function Page() {',
        '  return <svg onLoad="alert(1)"><script>alert(2)</script></svg>;',
        '}',
      ]),
    ]);

    const icon = findBySourceName(model, 'svg')[0];
    expect(icon?.kind).toBe('ICON');
    // The handler becomes an action reference, never a property the renderer
    // could hand to an element, and the script child is not drawn at all.
    expect(icon?.properties?.onLoad).toBeUndefined();
    expect(allNodes(model).some((node) => node.sourceName === 'script')).toBe(false);
  });

  it('never carries `dangerouslySetInnerHTML` into the model', () => {
    const model = build([
      file('app/page.tsx', [
        'export default function Page() {',
        '  return <div dangerouslySetInnerHTML={{ __html: "<img src=x onerror=alert(1)>" }} />;',
        '}',
      ]),
    ]);

    const serialised = JSON.stringify(model);
    expect(serialised).not.toContain('onerror');
    expect(serialised).not.toContain('__html');
    // The layout also draws a `div`, so the assertion is about the one that
    // carried the attribute rather than about whichever sorted first.
    expect(
      findBySourceName(model, 'div').some((node) =>
        node.limitationCodes.includes('PROPERTY_NOT_STATICALLY_RESOLVABLE'),
      ),
    ).toBe(true);
  });

  it('folds no value by calling anything the repository wrote', () => {
    const model = build([
      file('app/page.tsx', [
        'const owned = (() => { throw new Error("executed"); })();',
        'export default function Page() {',
        '  return <h1>{owned}</h1>;',
        '}',
      ]),
    ]);

    // An IIFE is not a literal the source spells out, so it folds to nothing
    // and the page says so. If this extractor evaluated anything, the throw
    // would have escaped instead.
    const heading = findBySourceName(model, 'h1')[0];
    expect(heading?.text?.literal).toBeUndefined();
    expect(heading?.text?.dynamicDescription).toBeDefined();
  });

  it('never folds a template literal that reaches a function call', () => {
    const model = build([
      file('app/page.tsx', [
        'export default function Page() {',
        '  return <h1>{`Hello ${process.env.SECRET}`}</h1>;',
        '}',
      ]),
    ]);

    const heading = findBySourceName(model, 'h1')[0];
    expect(heading?.text?.literal).toBeUndefined();
  });

  it('bounds a prop chain that feeds a component into itself', () => {
    const model = build([
      file('app/page.tsx', [
        "import { Loop } from './Loop';",
        'export default function Page() { return <Loop />; }',
      ]),
      file('app/Loop.tsx', [
        "import { Loop } from './Loop';",
        'export function Loop() { return <div><Loop /></div>; }',
      ]),
    ]);

    const stopped = allNodes(model).filter((node) =>
      node.limitationCodes.includes('COMPONENT_RECURSION_STOPPED'),
    );
    expect(stopped.length).toBeGreaterThan(0);
  });
});

describe('alias candidates are normalised, not concatenated', () => {
  it('resolves a specifier carrying a traversal to a path inside the snapshot', () => {
    const model = build([
      file('tsconfig.json', ['{ "compilerOptions": { "paths": { "@/*": ["src/ui/*"] } } }']),
      file('app/page.tsx', [
        "import { Banner } from '@/../shared/Banner';",
        'export default function Page() { return <Banner />; }',
      ]),
      file('src/shared/Banner.tsx', [
        'export function Banner() { return <header>Normalised</header>; }',
      ]),
    ]);

    // `src/ui/` + `../shared/Banner` is `src/shared/Banner`, which the
    // snapshot has. Concatenating the two would produce a string the snapshot
    // map cannot match, so the component would be a bounded box instead.
    expect(findBySourceName(model, 'header')[0]?.text?.literal).toBe('Normalised');
  });
});
