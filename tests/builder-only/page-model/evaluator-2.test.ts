/**
 * The static evaluator, widened so ordinary React code does not degrade.
 *
 * Every case here is still a reading of text: nothing is called, and a value
 * the source does not spell out stays unknown.
 */
import { describe, expect, it } from 'vitest';
import type { StaticPageModel } from '@procli/contracts';

import { extractStaticPageModel } from '../../../packages/analysis/src/builder-only/page-model';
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

function literals(model: StaticPageModel): string[] {
  return allNodes(model)
    .map((node) => node.text?.literal)
    .filter((text): text is string => text !== undefined);
}

describe('static values', () => {
  it('reads enum members and destructured constants', () => {
    const model = build({
      [PAGE]: [
        "enum Plan { Free = 'Free plan', Pro = 'Pro plan' }",
        "const SITE = { title: 'Acme', tagline: 'Build faster' };",
        'const { title, tagline } = SITE;',
        'export default function Home() { return <main><h1>{title}</h1><p>{tagline}</p><span>{Plan.Pro}</span></main>; }',
      ].join('\n'),
    });
    expect(literals(model)).toEqual(expect.arrayContaining(['Acme', 'Build faster', 'Pro plan']));
  });

  it('draws JSX held in a static array of objects, with shorthand and spread', () => {
    const model = build({
      [PAGE]: [
        "const base = { href: '/' };",
        "const label = 'Home';",
        'const links = [{ ...base, label, icon: <svg /> }, { href: "/about", label: "About", icon: <svg /> }];',
        'export default function Home() {',
        '  return <nav>{links.map((link) => <a key={link.href} href={link.href}>{link.icon}{link.label}</a>)}</nav>;',
        '}',
      ].join('\n'),
    });
    expect(allNodes(model).filter((node) => node.kind === 'LINK')).toHaveLength(2);
    expect(allNodes(model).filter((node) => node.kind === 'ICON')).toHaveLength(2);
    expect(literals(model)).toEqual(expect.arrayContaining(['Home', 'About']));
  });

  it('uses a component’s declared default for a prop the call site omits', () => {
    const model = build({
      [PAGE]: [
        "function Banner({ message = 'Welcome back' }) { return <p>{message}</p>; }",
        'export default function Home() { return <Banner />; }',
      ].join('\n'),
    });
    expect(literals(model)).toContain('Welcome back');
  });

  it('walks a local helper function that returns JSX, binding its arguments', () => {
    const model = build({
      [PAGE]: [
        'function renderTitle(text) { return <h2>{text}</h2>; }',
        "export default function Home() { return <section>{renderTitle('Dashboard')}</section>; }",
      ].join('\n'),
    });
    const heading = allNodes(model).find((node) => node.kind === 'HEADING');
    expect(heading?.text?.literal).toBe('Dashboard');
  });
});

describe('class helpers', () => {
  const TAILWIND = { 'package.json': '{ "devDependencies": { "tailwindcss": "3" } }' };

  it('reads a cva() variant the shadcn way, falling back to its default', () => {
    const model = build({
      ...TAILWIND,
      'components/ui/button.tsx': [
        "import { cva } from 'class-variance-authority';",
        "import { cn } from '../../lib/utils';",
        'const buttonVariants = cva("inline-flex items-center rounded-md", {',
        '  variants: {',
        '    variant: { default: "bg-slate-900 text-white", outline: "border bg-white" },',
        '    size: { default: "h-10 px-4", sm: "h-9 px-3" },',
        '  },',
        '  defaultVariants: { variant: "default", size: "default" },',
        '});',
        'export function Button({ variant, size, className, children }) {',
        '  return <button className={cn(buttonVariants({ variant, size, className }))}>{children}</button>;',
        '}',
      ].join('\n'),
      [PAGE]: [
        "import { Button } from '../components/ui/button';",
        'export default function Home() { return <div><Button>Save</Button><Button variant="outline" size="sm">Cancel</Button></div>; }',
      ].join('\n'),
    });

    const buttons = allNodes(model).filter((node) => node.sourceName === 'button');
    const style = (index: number, property: string) =>
      buttons[index]?.styles.find((token) => token.property === property)?.value;

    expect(style(0, 'background-color')).toBe('#0f172a');
    expect(style(0, 'height')).toBe('2.5rem');
    expect(style(1, 'background-color')).toBe('#ffffff');
    expect(style(1, 'height')).toBe('2.25rem');
    expect(buttons[0]?.limitationCodes).not.toContain('DYNAMIC_CLASS_NOT_RESOLVED');
  });

  it('adds no class for a guard the source proves false', () => {
    const model = build({
      ...TAILWIND,
      [PAGE]: [
        "import clsx from 'clsx';",
        'const active = false;',
        "export default function Home() { return <div className={clsx('p-2', active && 'bg-red-500')}>x</div>; }",
      ].join('\n'),
    });
    const div = allNodes(model).find((node) => node.sourceName === 'div');
    expect(div?.styles.some((token) => token.property === 'background-color')).toBe(false);
    expect(div?.styles.some((token) => token.utilityClass === 'false')).toBe(false);
  });
});

describe('element chosen by a local variable', () => {
  it('draws a heading when every candidate tag is a heading', () => {
    const model = build({
      [PAGE]: [
        "function Section({ heading }: { heading: 'h2' | 'h3' }) {",
        "  const Heading = heading === 'h2' ? 'h3' : 'h4';",
        '  return <div><Heading>Title</Heading></div>;',
        '}',
        "function Member({ level }: { level: 'h4' | 'h5' }) {",
        '  const Heading = level;',
        '  return <Heading>Name</Heading>;',
        '}',
        'export default function Home({ h }) { return <main><Section heading={h} /><Member level={h} /></main>; }',
      ].join('\n'),
    });
    const headings = allNodes(model).filter((node) => node.sourceName === 'Heading');
    expect(headings.map((node) => node.kind)).toEqual(['HEADING', 'HEADING']);
  });
});
