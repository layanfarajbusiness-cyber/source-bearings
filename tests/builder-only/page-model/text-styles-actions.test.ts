/**
 * Text, assets, styles and actions — the four places invention is tempting.
 *
 * Each of these has a shape that looks fine when it is wrong: a placeholder
 * row of plausible project names, a Tailwind class expanded into the colour it
 * probably means, a link that renders as working because the extractor could
 * not resolve where it goes. The assertions below are mostly about what must
 * *not* be there.
 */
import { describe, expect, it } from 'vitest';

import { extractStaticPageModel } from '../../../packages/analysis/src/builder-only/page-model';
import { PAGE_FILE, dashboardRepository } from './fixture-repository';
import { allNodes, findBySourceName, pageSubtree } from './helpers';

const built = extractStaticPageModel({
  routeSubjectId: 'sub_dashboard',
  snapshotId: 'snp_1',
  pageFile: PAGE_FILE,
  files: dashboardRepository(),
});

describe('text content', () => {
  it('carries a proven string as a literal', () => {
    const heading = findBySourceName(built, 'h1')[0];
    expect(heading?.text?.literal).toBe('Your projects');
    expect(heading?.text?.derivation).toBe('PROVEN');
  });

  it('describes dynamic content in words and never as a plausible literal', () => {
    const dynamic = allNodes(built).filter((node) => node.text?.dynamicDescription);

    expect(dynamic.length).toBeGreaterThan(0);
    for (const node of dynamic) {
      expect(node.text?.literal).toBeUndefined();
      expect(node.text?.derivation).toBe('UNKNOWN');
    }
    expect(dynamic.some((node) => node.text?.dynamicDescription?.includes('project'))).toBe(true);
  });

  it('represents a repeated list as one described row rather than invented rows', () => {
    const list = findBySourceName(built, 'ul')[0];
    expect(list?.kind).toBe('LIST');
    expect(JSON.stringify(list)).toContain('projects.map');
  });
});

describe('assets', () => {
  it('references a repository asset by path and never inlines it', () => {
    const image = allNodes(built).find((node) => node.kind === 'IMAGE');

    expect(image?.asset?.path).toBe('/logo.svg');
    expect(image?.asset?.kind).toBe('IMAGE');
    expect(image?.asset?.alt).toBe('Procli logo');
  });
});

describe('style tokens', () => {
  it('reads an inline style as an INLINE token', () => {
    const main = findBySourceName(built, 'main')[0];
    const inline = main?.styles.filter((token) => token.source === 'INLINE') ?? [];

    expect(inline).toEqual([
      expect.objectContaining({ property: 'padding', value: '16px', derivation: 'PROVEN' }),
    ]);
  });

  it('resolves a CSS-module member against the stylesheet that member points at', () => {
    const main = findBySourceName(built, 'main')[0];
    const cssModule = main?.styles.filter((token) => token.source === 'CSS_MODULE') ?? [];

    expect(cssModule.map((token) => [token.property, token.value])).toEqual([
      ['display', 'flex'],
      ['padding', '24px'],
    ]);
  });

  it('resolves a literal class against global CSS, and leaves an unmatched one as a utility class', () => {
    const header = findBySourceName(built, 'header')[0];
    expect(header?.styles.some((token) => token.source === 'GLOBAL_CSS' && token.property === 'height')).toBe(
      true,
    );

    const list = findBySourceName(built, 'li')[0];
    expect(list?.styles.every((token) => token.source !== 'THEME_TOKEN')).toBe(true);
  });

  it('gives every style token a source and a derivation', () => {
    for (const node of allNodes(built)) {
      for (const token of node.styles) {
        expect(token.source).toBeTruthy();
        expect(token.derivation).toBeTruthy();
      }
    }
  });
});

describe('actions', () => {
  it('reads a Link as a navigation whose destination is carried unresolved', () => {
    const link = findBySourceName(built, 'Link')[0];
    const action = (built.actions ?? []).find((candidate) => candidate.id === link?.actionIds[0]);

    expect(action?.kind).toBe('NAVIGATE');
    expect(action?.unresolvedTarget).toBe('/settings');
    expect(action?.targetRouteSubjectId).toBeUndefined();
    expect(action?.label).toBe('Settings');
  });

  it('references only actions it actually emitted', () => {
    const ids = new Set((built.actions ?? []).map((action) => action.id));
    for (const node of allNodes(built)) {
      for (const actionId of node.actionIds) expect(ids.has(actionId)).toBe(true);
    }
  });
});

/**
 * Cases the shared fixture does not carry, each written against the smallest
 * page that exhibits it.
 */
function buildPage(content: string) {
  const files = dashboardRepository().filter((file) => file.path !== PAGE_FILE);
  files.push({ path: PAGE_FILE, content });
  return extractStaticPageModel({
    routeSubjectId: 'sub_dashboard',
    snapshotId: 'snp_1',
    pageFile: PAGE_FILE,
    files,
  });
}

describe('mixed and bound content', () => {
  it('splits literal and dynamic parts of one element rather than merging them', () => {
    const page = buildPage(
      [
        'export default function Page({ projects }) {',
        '  return <p>{projects.length} projects found</p>;',
        '}',
      ].join('\n'),
    );

    const texts = pageSubtree(page)
      .filter((node) => node.kind === 'TEXT' && node.text)
      .map((node) => node.text?.literal ?? node.text?.dynamicDescription);

    expect(texts).toEqual(['Value of `projects.length`', 'projects found']);
  });

  it('reads a form bound to an imported function as a server action', () => {
    const page = buildPage(
      [
        "import { saveProject } from '../../../components/Header';",
        'export default function Page() {',
        '  return (',
        '    <form action={saveProject}>',
        '      <input name="title" />',
        '      <button type="submit">Save</button>',
        '    </form>',
        '  );',
        '}',
      ].join('\n'),
    );

    const action = (page.actions ?? []).find((candidate) => candidate.kind === 'SERVER_ACTION');
    expect(action?.unresolvedTarget).toBe('saveProject');
    expect(allNodes(page).find((node) => node.sourceName === 'input')?.kind).toBe('FIELD');
    expect(allNodes(page).find((node) => node.sourceName === 'button')?.kind).toBe('BUTTON');
  });

  it('stops at a component that renders itself and says why', () => {
    const files = dashboardRepository().filter((file) => file.path !== PAGE_FILE);
    files.push({
      path: 'components/Tree.tsx',
      content: [
        "import { Tree } from './Tree';",
        'export function Tree() { return <div><Tree /></div>; }',
      ].join('\n'),
    });
    files.push({
      path: PAGE_FILE,
      content: [
        "import { Tree } from '../../../components/Tree';",
        'export default function Page() { return <Tree />; }',
      ].join('\n'),
    });

    const page = extractStaticPageModel({
      routeSubjectId: 'sub_dashboard',
      snapshotId: 'snp_1',
      pageFile: PAGE_FILE,
      files,
    });

    const stopped = allNodes(page).filter((node) => node.kind === 'COMPONENT');
    expect(stopped.length).toBeGreaterThan(0);
    expect(stopped[0]?.unknownReason).toContain('renders itself');
  });

  it('never expands a utility class into a style it cannot prove', () => {
    const page = buildPage(
      'export default function Page() { return <div className="bg-blue-500 p-4">x</div>; }',
    );

    const tokens = pageSubtree(page).flatMap((node) => node.styles);
    const utility = tokens.filter((token) => token.source === 'UTILITY_CLASS');

    expect(utility.map((token) => token.value)).toEqual(['bg-blue-500', 'p-4']);
    for (const token of utility) {
      expect(token.derivation).toBe('UNKNOWN');
      expect(token.property).toBe('utility-class');
    }
  });
});
