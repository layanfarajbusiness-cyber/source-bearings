/**
 * What the source spells out, and what it only appears to.
 *
 * Static evaluation is the most dangerous thing this extractor does, because
 * every step of it moves a value one hop further from the text a reader can
 * check. So the boundary is drawn explicitly here: a value is folded only when
 * every part of it is a literal the file declares, and the first part that is
 * not turns the whole result into a described placeholder rather than into a
 * half-filled string that reads like a fact.
 */
import { describe, expect, it } from 'vitest';

import { extractStaticPageModel } from '../../../packages/analysis/src/builder-only/page-model';
import { allNodes, findBySourceName } from './helpers';

function file(path: string, lines: readonly string[]): { path: string; content: string } {
  return { path, content: lines.join('\n') };
}

const LAYOUT = file('app/layout.tsx', [
  'export default function RootLayout({ children }) {',
  '  return <div>{children}</div>;',
  '}',
]);

function build(pageLines: readonly string[], extra: { path: string; content: string }[] = []) {
  return extractStaticPageModel({
    routeSubjectId: 'sub_static',
    snapshotId: 'snp_1',
    pageFile: 'app/page.tsx',
    files: [LAYOUT, file('app/page.tsx', pageLines), ...extra],
  });
}

describe('static string evaluation', () => {
  it('folds a template literal whose every part is a literal', () => {
    const model = build([
      "const product = 'Procli';",
      'export default function Page() {',
      '  return <h1>{`Welcome to ${product}`}</h1>;',
      '}',
    ]);

    const heading = findBySourceName(model, 'h1')[0];
    expect(heading?.text?.literal).toBe('Welcome to Procli');
    expect(heading?.text?.derivation).toBe('RESOLVED');
  });

  it('refuses a template literal with one unresolvable part, and says what it is', () => {
    const model = build([
      'export default function Page({ params }) {',
      '  return <h1>{`Project ${params.id}`}</h1>;',
      '}',
    ]);

    const heading = findBySourceName(model, 'h1')[0];
    expect(heading?.text?.literal).toBeUndefined();
    expect(heading?.text?.dynamicDescription).toContain('params.id');
  });

  it('folds string concatenation of declared constants', () => {
    const model = build([
      "const first = 'Sign';",
      "const second = 'out';",
      'export default function Page() {',
      "  return <button>{first + ' ' + second}</button>;",
      '}',
    ]);

    expect(findBySourceName(model, 'button')[0]?.text?.literal).toBe('Sign out');
  });

  it('never folds a binding the file reassigns', () => {
    const model = build([
      "let title = 'Draft';",
      "title = 'Published';",
      'export default function Page() {',
      '  return <h1>{title}</h1>;',
      '}',
    ]);

    expect(findBySourceName(model, 'h1')[0]?.text?.literal).toBeUndefined();
  });
});

describe('static repetition', () => {
  it('renders one item per entry of a statically declared array', () => {
    const model = build([
      "const tabs = ['Overview', 'Members', 'Billing'];",
      'export default function Page() {',
      '  return <ul>{tabs.map((tab) => <li key={tab}>{tab}</li>)}</ul>;',
      '}',
    ]);

    const items = findBySourceName(model, 'li');
    expect(items.map((item) => item.text?.literal)).toEqual(['Overview', 'Members', 'Billing']);
    for (const item of items) expect(item.text?.derivation).toBe('RESOLVED');
  });

  it('reads object fields of a statically declared array of objects', () => {
    const model = build([
      "const links = [{ label: 'Home', href: '/' }, { label: 'Docs', href: '/docs' }];",
      'export default function Page() {',
      '  return <nav>{links.map((link) => <a href={link.href}>{link.label}</a>)}</nav>;',
      '}',
    ]);

    const anchors = findBySourceName(model, 'a');
    expect(anchors.map((anchor) => anchor.text?.literal)).toEqual(['Home', 'Docs']);
    expect(anchors.map((anchor) => anchor.properties?.href)).toEqual(['/', '/docs']);
  });

  it('still describes a repetition over a collection it cannot see', () => {
    const model = build([
      'export default function Page({ projects }) {',
      '  return <ul>{projects.map((project) => <li>{project.name}</li>)}</ul>;',
      '}',
    ]);

    const items = findBySourceName(model, 'li');
    expect(items).toHaveLength(1);
    expect(items[0]?.properties?.repeatedFrom).toContain('projects.map');
    expect(allNodes(model).some((node) => node.text?.dynamicDescription?.includes('project.name'))).toBe(
      true,
    );
  });

  it('bounds a very long static array and says it truncated', () => {
    const entries = Array.from({ length: 80 }, (_unused, index) => `'Item ${index}'`).join(', ');
    const model = build([
      `const rows = [${entries}];`,
      'export default function Page() {',
      '  return <ul>{rows.map((row) => <li>{row}</li>)}</ul>;',
      '}',
    ]);

    const items = findBySourceName(model, 'li');
    expect(items.length).toBeLessThan(80);
    expect(items.length).toBeGreaterThan(0);
    expect(model.limitations).toContain('STATIC_REPETITION_TRUNCATED');
  });
});

describe('component props', () => {
  it('draws the children a wrapper component is given', () => {
    const model = build(
      [
        "import { Panel } from './Panel';",
        'export default function Page() {',
        '  return <Panel><h2>Inside the panel</h2></Panel>;',
        '}',
      ],
      [
        file('app/Panel.tsx', [
          'export function Panel({ children }) {',
          '  return <section className="panel">{children}</section>;',
          '}',
        ]),
      ],
    );

    const heading = findBySourceName(model, 'h2')[0];
    expect(heading?.text?.literal).toBe('Inside the panel');

    const section = findBySourceName(model, 'section')[0];
    const inSection = (node: typeof section): boolean =>
      (node?.children ?? []).some((child) => child.id === heading?.id || inSection(child));
    expect(inSection(section)).toBe(true);
  });

  it('substitutes a literal passed as a named prop', () => {
    const model = build(
      [
        "import { Title } from './Title';",
        'export default function Page() {',
        '  return <Title text="Quarterly report" />;',
        '}',
      ],
      [
        file('app/Title.tsx', [
          'export function Title({ text }) {',
          '  return <h1>{text}</h1>;',
          '}',
        ]),
      ],
    );

    expect(findBySourceName(model, 'h1')[0]?.text?.literal).toBe('Quarterly report');
  });

  it('describes a prop whose value the call site cannot prove', () => {
    const model = build(
      [
        "import { Title } from './Title';",
        'export default function Page({ params }) {',
        '  return <Title text={params.slug} />;',
        '}',
      ],
      [
        file('app/Title.tsx', [
          'export function Title({ text }) {',
          '  return <h1>{text}</h1>;',
          '}',
        ]),
      ],
    );

    const heading = findBySourceName(model, 'h1')[0];
    expect(heading?.text?.literal).toBeUndefined();
    expect(heading?.text?.dynamicDescription).toContain('params.slug');
  });

  it('fills a layout children slot with the nested route rather than a placeholder', () => {
    const model = build(['export default function Page() {', '  return <p>Body</p>;', '}']);

    expect(allNodes(model).find((node) => node.sourceName === 'children')).toBeUndefined();
    expect(allNodes(model).some((node) => node.kind === 'PAGE')).toBe(true);
  });
});
