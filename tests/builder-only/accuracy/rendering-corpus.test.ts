/**
 * The Rendering 2.0 reference corpus: one small application exercising the
 * patterns real repositories use, measured three ways.
 *
 * - Structural: the layouts nest, the controls are controls, the text is
 *   there.
 * - Visual: the styles the renderer would actually apply to key elements.
 * - Honesty: every unknown stays visible, and Page View invents nothing.
 *
 * And the dashboard numbers, with floors, so a regression in any adapter or
 * the style engine shows up as a number that moved.
 */
import { describe, expect, it } from 'vitest';
import type { StaticPageModel, StaticPageNode } from '@procli/contracts';

import { extractPageModelsForSnapshot } from '../../../packages/analysis/src/builder-only/page-model/extract-page-models';
import { measureRendering } from '../../../packages/analysis/src/builder-only/accuracy/rendering-metrics';
import { safeStyle } from '../../../apps/web/src/features/builder-only/page-view/safe-styles';
import type { CanonicalSystemSubject } from '../../../packages/domain/src/system-model';
import { repositoryEvidence, subject } from '../../system-model/fixtures';

const FILES: Record<string, string> = {
  'package.json': '{ "dependencies": { "next": "15", "react": "19", "tailwindcss": "3.4.0", "@radix-ui/react-dialog": "1" } }',
  'tailwind.config.ts': [
    'export default {',
    '  darkMode: ["class"],',
    '  theme: { extend: {',
    '    colors: { background: "hsl(var(--background))", primary: { DEFAULT: "hsl(var(--primary))", foreground: "hsl(var(--primary-foreground))" } },',
    '    borderRadius: { lg: "var(--radius)" },',
    '  } },',
    '};',
  ].join('\n'),
  'app/globals.css': [
    '@tailwind base;',
    ':root { --background: 0 0% 100%; --primary: 222 47% 11%; --primary-foreground: 210 40% 98%; --radius: 0.5rem; }',
    '.dark { --background: 222 84% 5%; --primary: 210 40% 98%; }',
  ].join('\n'),
  'lib/locale.tsx': "import { createContext } from 'react';\nexport const LocaleContext = createContext('en');",
  'components/ui/button.tsx': [
    "import { cva } from 'class-variance-authority';",
    "import { cn } from '../../lib/utils';",
    'const buttonVariants = cva("inline-flex items-center rounded-lg px-4 py-2", {',
    '  variants: { variant: { default: "bg-primary text-primary-foreground", ghost: "bg-transparent" } },',
    '  defaultVariants: { variant: "default" },',
    '});',
    'export function Button({ variant, className, children }) {',
    '  return <button className={cn(buttonVariants({ variant, className }))}>{children}</button>;',
    '}',
  ].join('\n'),
  'components/ui/dialog.tsx': [
    "import * as DialogPrimitive from '@radix-ui/react-dialog';",
    'const Dialog = DialogPrimitive.Root;',
    'const DialogTrigger = DialogPrimitive.Trigger;',
    'const DialogContent = DialogPrimitive.Content;',
    'export { Dialog, DialogTrigger, DialogContent };',
  ].join('\n'),
  'components/Sidebar.tsx': [
    "import Link from 'next/link';",
    "const LINKS = [{ href: '/', label: 'Home' }, { href: '/learn', label: 'Learn' }];",
    'export function Sidebar() {',
    '  return <aside className="w-64 border-r p-4"><nav className="flex flex-col gap-2">{LINKS.map((link) => <Link key={link.href} href={link.href}>{link.label}</Link>)}</nav></aside>;',
    '}',
  ].join('\n'),
  'app/layout.tsx': [
    "import { LocaleContext } from '../lib/locale';",
    "import './globals.css';",
    'export default function RootLayout({ children }) {',
    '  return <html><body className="bg-background"><LocaleContext.Provider value="en">{children}</LocaleContext.Provider></body></html>;',
    '}',
  ].join('\n'),
  'app/(main)/layout.tsx': [
    "import { Sidebar } from '../../components/Sidebar';",
    'export default function MainLayout({ children }) {',
    '  return <div className="flex min-h-screen"><Sidebar /><main className="flex-1 p-8">{children}</main></div>;',
    '}',
  ].join('\n'),
  'app/(main)/page.tsx': [
    "import { Button } from '../../components/ui/button';",
    "import { Dialog, DialogTrigger, DialogContent } from '../../components/ui/dialog';",
    'export default function Home({ user }) {',
    '  return (',
    '    <section className="space-y-6">',
    '      <h1 className="text-3xl font-bold">Welcome back</h1>',
    '      <p>{user.name}</p>',
    '      <Dialog><DialogTrigger asChild><Button>New course</Button></DialogTrigger><DialogContent><h2>Create</h2></DialogContent></Dialog>',
    '    </section>',
    '  );',
    '}',
  ].join('\n'),
  'app/(main)/learn/page.tsx': [
    "import { Chart } from 'chart-lib';",
    'export default function Learn() { return <div className="grid grid-cols-2 gap-4"><h1>Learn</h1><Chart /></div>; }',
  ].join('\n'),
  'app/(main)/learn/loading.tsx': 'export default function Loading() { return <p>Loading lessons</p>; }',
  'app/(main)/learn/[id]/page.tsx': 'export default function Lesson({ params }) { return <article><h1>Lesson</h1></article>; }',
  'app/broken/page.tsx': 'export default function Broken() { return <div>unclosed }',
};

function route(id: string, path: string, routeKind = 'PAGE'): CanonicalSystemSubject {
  return subject({
    id,
    subjectType: 'ROUTE',
    canonicalKey: `route:app:next:GET:/${id}`,
    humanName: id,
    technicalName: `/${id}`,
    detail: { routeKind },
    evidence: [repositoryEvidence({ id: `ev_${id}`, path })],
  });
}

const SUBJECTS = [
  route('home', 'app/(main)/page.tsx'),
  route('learn', 'app/(main)/learn/page.tsx'),
  route('lesson', 'app/(main)/learn/[id]/page.tsx', 'DYNAMIC'),
  route('broken', 'app/broken/page.tsx'),
  route('main-layout', 'app/(main)/layout.tsx', 'LAYOUT'),
];

const started = Date.now();
const RESULT = extractPageModelsForSnapshot({
  tenantId: 'ten_1',
  projectId: 'prj_1',
  snapshotId: 'snp_corpus',
  subjects: SUBJECTS,
  files: Object.entries(FILES).map(([path, content]) => ({ path, content })),
  now: () => new Date('2026-09-26T00:00:00.000Z'),
});
const METRICS = measureRendering(RESULT, { totalMs: Date.now() - started });

function page(id: string): StaticPageModel {
  const found = RESULT.models.find((model) => model.routeSubjectId === id);
  if (!found) throw new Error(`no page for ${id}`);
  return found.model;
}

function nodes(model: StaticPageModel): StaticPageNode[] {
  const out: StaticPageNode[] = [];
  const visit = (node: StaticPageNode): void => {
    out.push(node);
    node.children.forEach(visit);
  };
  model.roots.forEach(visit);
  return out;
}

describe('structural accuracy', () => {
  it('nests root layout → section layout → page, with the sidebar beside the page', () => {
    const home = nodes(page('home'));
    const files = home.filter((node) => node.kind === 'LAYOUT' || node.kind === 'PAGE').map((node) => node.properties?.file);
    expect(files).toEqual(['app/layout.tsx', 'app/(main)/layout.tsx', 'app/(main)/page.tsx']);
    expect(home.filter((node) => node.kind === 'LINK').map((node) => node.text?.literal)).toEqual(['Home', 'Learn']);
  });

  it('draws the provider through and the shadcn/Radix controls as controls', () => {
    const home = nodes(page('home'));
    expect(home.some((node) => node.sourceName === 'LocaleContext.Provider')).toBe(false);
    const button = home.find((node) => node.kind === 'BUTTON')!;
    expect(nodes({ ...page('home'), roots: [button] }).map((node) => node.text?.literal).join(' ')).toContain('New course');
    expect(home.some((node) => node.kind === 'DIALOG')).toBe(true);
    expect(home.some((node) => node.kind === 'COMPONENT')).toBe(false);
  });

  it('reconstructs the dynamic route and carries the loading state', () => {
    expect(nodes(page('lesson')).some((node) => node.text?.literal === 'Lesson')).toBe(true);
    expect(page('learn').states.some((state) => state.kind === 'LOADING')).toBe(true);
  });

  it('records an outcome for every eligible route and none for the layout', () => {
    expect(RESULT.reconstructions.map((record) => record.routeSubjectId).sort()).toEqual([
      'broken',
      'home',
      'learn',
      'lesson',
    ]);
  });
});

describe('visual fidelity', () => {
  it('styles the primary button from the config and CSS variables, light and dark', () => {
    const button = nodes(page('home')).find((node) => node.kind === 'BUTTON')!;
    expect(safeStyle(button.styles)).toMatchObject({
      display: 'inline-flex',
      backgroundColor: 'hsl(222 47% 11%)',
      color: 'hsl(210 40% 98%)',
      borderRadius: '0.5rem',
      paddingLeft: '1rem',
    });
    expect(safeStyle(button.styles, { theme: 'dark' }).backgroundColor).toBe('hsl(210 40% 98%)');
  });

  it('lays out the shell as a flex row with a fixed-width sidebar', () => {
    const home = nodes(page('home'));
    const shell = home.find((node) => node.sourceName === 'div' && node.styles.some((token) => token.utilityClass === 'flex'))!;
    expect(safeStyle(shell.styles)).toMatchObject({ display: 'flex', minHeight: '100vh' });
    const aside = home.find((node) => node.sourceName === 'aside')!;
    expect(safeStyle(aside.styles)).toMatchObject({ width: '16rem', padding: '1rem' });
  });
});

describe('honesty', () => {
  it('keeps unknowns visible: dynamic text, the opaque chart, the broken page', () => {
    expect(nodes(page('home')).some((node) => node.text?.dynamicDescription)).toBe(true);
    expect(nodes(page('learn')).find((node) => node.sourceName === 'Chart')?.kind).toBe('COMPONENT');
    const broken = RESULT.reconstructions.find((record) => record.routeSubjectId === 'broken');
    expect(broken?.status).not.toBe('RECONSTRUCTED');
  });

  it('never invents a value for dynamic content', () => {
    const text = nodes(page('home'))
      .map((node) => node.text?.literal ?? '')
      .join(' ');
    expect(text).not.toMatch(/John|Jane|example|lorem/i);
  });
});

describe('the dashboard', () => {
  it('meets its floors', () => {
    expect(METRICS.eligibleRoutes).toBe(4);
    expect(METRICS.reconstructedRoutes + METRICS.partialRoutes).toBeGreaterThanOrEqual(3);
    expect(METRICS.resolvedComponentShare).toBeGreaterThanOrEqual(0.8);
    expect(METRICS.resolvedStyleShare).toBeGreaterThanOrEqual(0.85);
    expect(METRICS.transparentWrapperShare).toBeGreaterThan(0.5);
  });
});
