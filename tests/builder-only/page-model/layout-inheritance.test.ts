/**
 * Layout inheritance, in the order the App Router applies it.
 *
 * The order is the claim. A builder reading Page View is being told "this
 * chrome wraps that chrome wraps your page"; reversing it, or dropping the
 * route-group layout because the group contributes nothing to the URL, tells
 * them the application is assembled differently from the way it is.
 */
import { describe, expect, it } from 'vitest';
import type { StaticPageModel, StaticPageNode } from '@procli/contracts';

import { extractStaticPageModel } from '../../../packages/analysis/src/builder-only/page-model';
import { PAGE_FILE, dashboardRepository } from './fixture-repository';
import { allNodes } from './helpers';

function model() {
  return extractStaticPageModel({
    routeSubjectId: 'sub_dashboard',
    snapshotId: 'snp_1',
    pageFile: PAGE_FILE,
    files: dashboardRepository(),
  });
}

/** The file of each LAYOUT/PAGE node from the outermost root down to the page. */
function chainTo(roots: readonly StaticPageNode[]): string[] {
  const path: string[] = [];
  const find = (nodes: readonly StaticPageNode[]): boolean => {
    for (const node of nodes) {
      const composed = node.kind === 'LAYOUT' || node.kind === 'PAGE';
      if (composed) path.push(node.properties?.file ?? '?');
      if (node.kind === 'PAGE' || find(node.children)) return true;
      if (composed) path.pop();
    }
    return false;
  };
  find(roots);
  return path;
}

function withFiles(overrides: Record<string, string>): StaticPageModel {
  const files = dashboardRepository().filter((file) => !(file.path in overrides));
  for (const [path, content] of Object.entries(overrides)) files.push({ path, content });
  return extractStaticPageModel({
    routeSubjectId: 'sub_dashboard',
    snapshotId: 'snp_1',
    pageFile: PAGE_FILE,
    files,
  });
}

describe('layout inheritance', () => {
  it('nests each layer inside the one above it, outermost layout first', () => {
    const built = model();

    expect(built.roots).toHaveLength(1);
    expect(chainTo(built.roots)).toEqual([
      'app/layout.tsx',
      'app/(marketing)/layout.tsx',
      'app/(marketing)/dashboard/layout.tsx',
      'app/(marketing)/dashboard/template.tsx',
      PAGE_FILE,
    ]);
  });

  it('draws the page where the layout renders children, after the layout chrome before it', () => {
    const root = model().roots[0];
    const shell = root?.children[0];
    expect(shell?.sourceName).toBe('div');
    expect(shell?.children.map((child) => child.sourceName)).toEqual(['nav', 'MarketingLayout']);
  });

  it('keeps a route-group layout in the chain even though the group is not in the URL', () => {
    expect(chainTo(model().roots)).toContain('app/(marketing)/layout.tsx');
  });

  it('leaves no unfilled route slot behind', () => {
    expect(allNodes(model()).some((node) => node.label === 'Nested route content')).toBe(false);
  });

  it('carries loading, error and not-found as state-scoped siblings of the page, inside the layouts', () => {
    const built = model();
    const conventionalFiles = [
      'app/(marketing)/dashboard/loading.tsx',
      'app/(marketing)/dashboard/error.tsx',
      'app/(marketing)/dashboard/not-found.tsx',
    ];
    const conventional = allNodes(built).filter((node) =>
      conventionalFiles.includes(node.properties?.file ?? ''),
    );

    expect(conventional).toHaveLength(3);
    expect(built.roots.some((root) => conventionalFiles.includes(root.properties?.file ?? ''))).toBe(false);
    for (const node of conventional) expect(node.stateIds.length).toBeGreaterThan(0);

    const kinds = conventional.flatMap((node) =>
      node.stateIds.map((id) => built.states.find((state) => state.id === id)?.kind),
    );
    expect(new Set(kinds)).toEqual(new Set(['LOADING', 'REQUEST_ERROR', 'NOT_FOUND']));

    const template = allNodes(built).find(
      (node) => node.properties?.file === 'app/(marketing)/dashboard/template.tsx',
    );
    const inTemplate = allNodes({ ...built, roots: template ? [template] : [] });
    const pageIndex = inTemplate.findIndex((node) => node.kind === 'PAGE');
    expect(pageIndex).toBeGreaterThan(-1);
    for (const node of conventional) expect(inTemplate.indexOf(node)).toBeGreaterThan(pageIndex);
  });

  it('follows children through a context provider and a shell component', () => {
    const built = withFiles({
      'app/layout.tsx': [
        "import { createContext } from 'react';",
        "import { Shell } from '../components/Shell';",
        'const LocaleContext = createContext("en");',
        'export default function RootLayout(props) {',
        '  return (',
        '    <LocaleContext.Provider value="en">',
        '      <Shell>{props.children}</Shell>',
        '    </LocaleContext.Provider>',
        '  );',
        '}',
      ].join('\n'),
      'components/Shell.tsx': [
        'export function Shell({ children }) {',
        '  return <div className="shell"><aside>Sidebar</aside><main>{children}</main></div>;',
        '}',
      ].join('\n'),
    });

    const main = allNodes(built).find((node) => node.sourceName === 'main' && node.children.some((child) => child.kind === 'LAYOUT'));
    expect(main).toBeDefined();
    expect(chainTo(built.roots).at(-1)).toBe(PAGE_FILE);
    expect(built.limitations).not.toContain('ROUTE_SLOT_NOT_RENDERED');
  });

  it('still draws the page when a layout never renders children, and names the gap', () => {
    const built = withFiles({
      'app/(marketing)/layout.tsx': 'export default function MarketingLayout() { return <header>Top</header>; }',
    });

    expect(chainTo(built.roots).at(-1)).toBe(PAGE_FILE);
    expect(built.limitations).toContain('ROUTE_SLOT_NOT_RENDERED');
  });

  it('still draws the page when a layout does not parse', () => {
    const built = withFiles({
      'app/(marketing)/layout.tsx': 'export default function MarketingLayout({ children }) { return <section>',
    });

    expect(allNodes(built).some((node) => node.kind === 'PAGE')).toBe(true);
    expect(allNodes(built).some((node) => node.kind === 'UNKNOWN' && node.properties?.file === 'app/(marketing)/layout.tsx')).toBe(true);
  });

  it('draws the route once when a layout renders children in two exclusive branches', () => {
    const built = withFiles({
      'app/(marketing)/layout.tsx': [
        'export default function MarketingLayout({ children, wide }) {',
        '  return wide ? <section>{children}</section> : <article>{children}</article>;',
        '}',
      ].join('\n'),
    });

    expect(allNodes(built).filter((node) => node.kind === 'PAGE')).toHaveLength(1);
    const ids = allNodes(built).map((node) => node.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
