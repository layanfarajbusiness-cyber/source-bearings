/**
 * Static style engine 2.0: CSS variables, Tailwind, and the widened renderer.
 */
import { describe, expect, it } from 'vitest';
import type { StaticPageModel, StaticStyleToken } from '@procli/contracts';

import { extractStaticPageModel } from '../../../packages/analysis/src/builder-only/page-model';
import { safeStyle, refusedStyleTokens } from '../../../apps/web/src/features/builder-only/page-view/safe-styles';
import { allNodes } from './helpers';

const PAGE = 'app/page.tsx';

function build(files: Record<string, string>): StaticPageModel {
  return extractStaticPageModel({
    routeSubjectId: 'sub_home',
    snapshotId: 'snp_1',
    pageFile: PAGE,
    files: Object.entries(files).map(([path, content]) => ({ path, content })),
  });
}

function stylesOf(model: StaticPageModel, sourceName: string): readonly StaticStyleToken[] {
  return allNodes(model).find((node) => node.sourceName === sourceName)?.styles ?? [];
}

const TAILWIND_PACKAGE = '{ "dependencies": { "tailwindcss": "^3.4.0" } }';

describe('Tailwind', () => {
  it('makes a utility card look like a card', () => {
    const model = build({
      'package.json': TAILWIND_PACKAGE,
      [PAGE]: 'export default function Home() { return <div className="flex items-center gap-4 rounded-xl bg-white p-6 shadow-sm">Card</div>; }',
    });

    const applied = safeStyle(stylesOf(model, 'div'));
    expect(applied).toMatchObject({
      display: 'flex',
      alignItems: 'center',
      gap: '1rem',
      borderRadius: '0.75rem',
      backgroundColor: '#ffffff',
      padding: '1.5rem',
      boxShadow: '0 1px 2px 0 rgb(0 0 0 / 0.05)',
    });
  });

  it('keeps provenance on every expanded declaration', () => {
    const model = build({
      'package.json': TAILWIND_PACKAGE,
      [PAGE]: 'export default function Home() { return <div className="p-4 w-[420px] bg-blue-500/50">x</div>; }',
    });
    const tokens = stylesOf(model, 'div');
    expect(tokens.find((token) => token.property === 'padding')).toMatchObject({
      value: '1rem',
      utilityClass: 'p-4',
      origin: 'TAILWIND_STANDARD',
      derivation: 'RESOLVED',
    });
    expect(tokens.find((token) => token.property === 'width')).toMatchObject({ value: '420px', origin: 'TAILWIND_ARBITRARY' });
    expect(tokens.find((token) => token.property === 'background-color')?.value).toBe('rgb(59 130 246 / 0.5)');
  });

  it('reads responsive and dark variants as conditions', () => {
    const model = build({
      'package.json': TAILWIND_PACKAGE,
      [PAGE]: 'export default function Home() { return <div className="grid md:grid-cols-[280px_1fr] dark:bg-slate-900">x</div>; }',
    });
    const tokens = stylesOf(model, 'div');
    expect(tokens.find((token) => token.property === 'grid-template-columns')).toMatchObject({
      value: '280px 1fr',
      viewportId: 'vp_min_768',
    });
    expect(tokens.find((token) => token.property === 'background-color')).toMatchObject({ theme: 'dark', value: '#0f172a' });
  });

  it('does not expand anything in a repository that does not use Tailwind', () => {
    const model = build({ [PAGE]: 'export default function Home() { return <div className="p-4">x</div>; }' });
    expect(stylesOf(model, 'div').every((token) => token.property === 'utility-class')).toBe(true);
  });

  it('reads a shadcn config and its CSS variables, including dark mode', () => {
    const model = build({
      'tailwind.config.ts': [
        'export default {',
        '  darkMode: ["class"],',
        '  theme: { extend: {',
        '    colors: { primary: { DEFAULT: "hsl(var(--primary))", foreground: "hsl(var(--primary-foreground))" } },',
        '    borderRadius: { lg: "var(--radius)" },',
        '  } },',
        '};',
      ].join('\n'),
      'app/globals.css': [
        '@tailwind base;',
        '@layer base {',
        '  :root { --primary: 222.2 47.4% 11.2%; --primary-foreground: 210 40% 98%; --radius: 0.5rem; }',
        '  .dark { --primary: 210 40% 98%; }',
        '}',
      ].join('\n'),
      [PAGE]: 'export default function Home() { return <button className="bg-primary text-primary-foreground rounded-lg">Go</button>; }',
    });

    const tokens = stylesOf(model, 'button');
    const background = tokens.filter((token) => token.property === 'background-color');
    expect(background.find((token) => !token.theme)).toMatchObject({
      value: 'hsl(222.2 47.4% 11.2%)',
      origin: 'TAILWIND_CONFIG',
      authoredValue: 'hsl(var(--primary))',
    });
    expect(background.find((token) => token.theme === 'dark')?.value).toBe('hsl(210 40% 98%)');
    expect(tokens.find((token) => token.property === 'border-radius')?.value).toBe('0.5rem');
    expect(model.themeVariants.map((variant) => variant.id)).toContain('dark');
  });

  it('reads Tailwind v4 @theme colours', () => {
    const model = build({
      'app/globals.css': [
        '@import "tailwindcss";',
        '@theme { --color-brand: #ff5500; }',
      ].join('\n'),
      [PAGE]: 'export default function Home() { return <p className="text-brand">Hi</p>; }',
    });
    expect(stylesOf(model, 'p').find((token) => token.property === 'color')).toMatchObject({
      value: '#ff5500',
      origin: 'TAILWIND_THEME_CSS',
    });
  });
});

describe('CSS variables in plain CSS', () => {
  it('substitutes a :root variable into a class rule and leaves an undeclared one unapplied', () => {
    const model = build({
      'app/globals.css': ':root { --foreground: #111; }\n.title { color: var(--foreground); border-color: var(--missing); }',
      [PAGE]: 'export default function Home() { return <h1 className="title">T</h1>; }',
    });
    const tokens = stylesOf(model, 'h1');
    expect(tokens.find((token) => token.property === 'color')).toMatchObject({ value: '#111', origin: 'CSS_VARIABLE' });
    expect(safeStyle(tokens).borderColor).toBeUndefined();
    expect(allNodes(model).find((node) => node.sourceName === 'h1')?.limitationCodes).toContain(
      'CSS_VARIABLE_NOT_RESOLVED',
    );
  });

  it('uses a var() fallback when the variable is not declared', () => {
    const model = build({
      'app/globals.css': '.title { color: var(--nope, #222); }',
      [PAGE]: 'export default function Home() { return <h1 className="title">T</h1>; }',
    });
    expect(stylesOf(model, 'h1').find((token) => token.property === 'color')?.value).toBe('#222');
  });
});

describe('the widened renderer allowlist', () => {
  const token = (property: string, value: string): StaticStyleToken => ({
    property,
    value,
    source: 'INLINE',
    derivation: 'PROVEN',
  });

  it('applies contained positioning, shadows, overflow and transforms', () => {
    expect(
      safeStyle([
        token('position', 'absolute'),
        token('top', '8px'),
        token('z-index', '10'),
        token('box-shadow', '0 1px 2px rgb(0 0 0 / 0.1)'),
        token('overflow', 'hidden'),
        token('transform', 'translateY(-2px) scale(1.05)'),
      ]),
    ).toMatchObject({
      position: 'absolute',
      top: '8px',
      zIndex: '10',
      overflow: 'hidden',
      transform: 'translateY(-2px) scale(1.05)',
    });
  });

  it('refuses escapes: fixed, unbounded stacking, huge lengths, non-geometric transforms', () => {
    const tokens = [
      token('position', 'fixed'),
      token('z-index', '99999'),
      token('width', '100000vw'),
      token('transform', 'translate(0) url(x)'),
    ];
    expect(safeStyle(tokens)).toEqual({});
    expect(refusedStyleTokens(tokens)).toHaveLength(4);
  });
});
