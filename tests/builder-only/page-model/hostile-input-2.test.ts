/**
 * Rendering 2.0 widened what reaches the replica: resolved custom
 * properties, expanded utilities, positioned elements, transparent wrappers,
 * nested route slots, static helper calls. Each widening is attacked here.
 *
 * The rule is unchanged: nothing a repository writes may escape the replica,
 * load a resource, or stall the scan.
 */
import { describe, expect, it } from 'vitest';
import type { StaticPageModel, StaticStyleToken } from '@procli/contracts';

import { extractStaticPageModel } from '../../../packages/analysis/src/builder-only/page-model';
import { refusedStyleTokens, safeStyle } from '../../../apps/web/src/features/builder-only/page-view/safe-styles';
import { allNodes } from './helpers';

const PAGE = 'app/page.tsx';
const TAILWIND = { 'package.json': '{ "dependencies": { "tailwindcss": "3" } }' };

function build(files: Record<string, string>): StaticPageModel {
  return extractStaticPageModel({
    routeSubjectId: 'sub_hostile',
    snapshotId: 'snp_1',
    pageFile: PAGE,
    files: Object.entries(files).map(([path, content]) => ({ path, content })),
  });
}

function everyToken(model: StaticPageModel): StaticStyleToken[] {
  return allNodes(model).flatMap((node) => node.styles);
}

/** Every declaration the renderer would actually apply across the page. */
function applied(model: StaticPageModel): Record<string, string>[] {
  return allNodes(model).map((node) =>
    Object.fromEntries(
      Object.entries(safeStyle(node.styles, { theme: 'dark', viewportIds: ['vp_min_640', 'vp_min_768', 'vp_min_1024'] })),
    ) as Record<string, string>,
  );
}

describe('custom properties', () => {
  it('never lets a variable smuggle a resource into an applied value', () => {
    const model = build({
      'app/globals.css': [
        ':root { --bg: url(https://evil.example/p.png); --img: image-set("x.png" 1x); }',
        '.dark { --bg: url(//evil.example/dark.png); }',
        '.hero { background-color: var(--bg); color: var(--img); }',
      ].join('\n'),
      [PAGE]: 'export default function P() { return <div className="hero">x</div>; }',
    });

    for (const style of applied(model)) {
      for (const value of Object.values(style)) {
        expect(value).not.toMatch(/url\(|image-set\(/i);
      }
    }
  });

  it('stops a self-referencing or mutually recursive variable', () => {
    const model = build({
      'app/globals.css': ':root { --a: var(--b); --b: var(--a); --c: var(--c); }\n.x { color: var(--a); border-color: var(--c); }',
      [PAGE]: 'export default function P() { return <p className="x">x</p>; }',
    });
    const node = allNodes(model).find((candidate) => candidate.sourceName === 'p');
    expect(safeStyle(node?.styles ?? []).color).toBeUndefined();
  });
});

describe('utilities', () => {
  it('refuses arbitrary values that load or escape', () => {
    const model = build({
      ...TAILWIND,
      [PAGE]: [
        'export default function P() {',
        '  return <div className="bg-[url(https://evil.example/x.png)] w-[100000vw] z-[99999] fixed inset-0 top-[expression(alert(1))]">x</div>;',
        '}',
      ].join('\n'),
    });

    const style = applied(model).find((entry) => Object.keys(entry).length > 0) ?? {};
    expect(style.position).toBeUndefined();
    expect(style.width).toBeUndefined();
    expect(style.zIndex).toBeUndefined();
    expect(Object.values(style).join(' ')).not.toMatch(/url\(|expression\(/i);
  });

  it('bounds a gigantic class string without stalling', () => {
    const classes = Array.from({ length: 20_000 }, (_, index) => `p-${index % 96} text-red-${(index % 9 + 1) * 100}`).join(' ');
    const started = Date.now();
    const model = build({
      ...TAILWIND,
      [PAGE]: `export default function P() { return <div className="${classes}">x</div>; }`,
    });
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(allNodes(model).length).toBeGreaterThan(0);
  });

  it('refuses a config colour that is a resource rather than a colour', () => {
    const model = build({
      'tailwind.config.js': 'module.exports = { theme: { extend: { colors: { brand: "url(https://evil.example/c.png)" } } } };',
      [PAGE]: 'export default function P() { return <div className="bg-brand">x</div>; }',
    });
    for (const style of applied(model)) expect(style.backgroundColor ?? '').not.toMatch(/url\(/i);
    const refused = refusedStyleTokens(everyToken(model));
    expect(refused.some((entry) => /resource/.test(entry.reason))).toBe(true);
  });
});

describe('structure', () => {
  it('survives a thousand nested providers, naming the region it could not read', () => {
    const depth = 1000;
    const open = Array.from({ length: depth }, () => '<Ctx.Provider value={1}>').join('');
    const close = Array.from({ length: depth }, () => '</Ctx.Provider>').join('');
    const model = build({
      'app/layout.tsx': 'export default function L({ children }) { return <body><nav>Top</nav>{children}</body>; }',
      [PAGE]: [
        "import { createContext } from 'react';",
        'const Ctx = createContext(0);',
        `export default function P() { return ${open}<h1>Deep</h1>${close}; }`,
      ].join('\n'),
    });

    // Either drawn through, or stopped at a named bound — never a thrown scan.
    const nodes = allNodes(model);
    const drawn = nodes.some((node) => node.text?.literal === 'Deep');
    const named = ['JSX_NESTING_LIMIT_REACHED', 'FILE_DID_NOT_PARSE'].some((code) => model.limitations.includes(code));
    expect(drawn || named).toBe(true);
    expect(nodes.some((node) => node.sourceName === 'nav')).toBe(true);
  });

  it('stops cyclic aliases and cyclic namespace re-exports', () => {
    const model = build({
      'lib/a.ts': "export { B as A } from './b';",
      'lib/b.ts': "export { A as B } from './a';",
      [PAGE]: [
        "import * as Lib from '../lib/a';",
        'const X = Y;',
        'const Y = X;',
        'export default function P() { return <main><Lib.A /><X /></main>; }',
      ].join('\n'),
    });
    expect(allNodes(model).some((node) => node.sourceName === 'main')).toBe(true);
  });

  it('stops a helper that renders itself', () => {
    const model = build({
      [PAGE]: [
        'function renderRow(n) { return <li>{renderRow(n)}</li>; }',
        'export default function P() { return <ul>{renderRow(1)}</ul>; }',
      ].join('\n'),
    });
    expect(allNodes(model).length).toBeLessThan(200);
  });

  it('bounds a gigantic static array', () => {
    const items = Array.from({ length: 50_000 }, (_, index) => `'item ${index}'`).join(',');
    const model = build({
      [PAGE]: `const ITEMS = [${items}];\nexport default function P() { return <ul>{ITEMS.map((item) => <li key={item}>{item}</li>)}</ul>; }`,
    });
    expect(allNodes(model).filter((node) => node.sourceName === 'li').length).toBeLessThanOrEqual(24);
  });

  it('bounds deep layout nesting through route slots', () => {
    const segments = Array.from({ length: 40 }, (_, index) => `s${index}`);
    const files: Record<string, string> = {};
    let directory = 'app';
    for (const segment of segments) {
      files[`${directory}/layout.tsx`] = 'export default function L({ children }) { return <div>{children}</div>; }';
      directory = `${directory}/${segment}`;
    }
    files[`${directory}/page.tsx`] = 'export default function P() { return <p>Leaf</p>; }';

    const model = extractStaticPageModel({
      routeSubjectId: 'sub_deep',
      snapshotId: 'snp_1',
      pageFile: `${directory}/page.tsx`,
      files: Object.entries(files).map(([path, content]) => ({ path, content })),
    });
    expect(allNodes(model).some((node) => node.text?.literal === 'Leaf')).toBe(true);
  });
});
