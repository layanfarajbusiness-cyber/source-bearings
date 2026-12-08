/**
 * What composition means here: the tree is what the route *renders*, not what
 * its files mention.
 *
 * An import list is a statement about the module graph. A page is a statement
 * about the screen. Showing an imported-but-unrendered component on the page
 * is the sort of plausible falsehood that costs more trust than an obvious
 * gap does, because there is nothing about it that looks wrong.
 */
import { describe, expect, it } from 'vitest';

import { extractStaticPageModel } from '../../../packages/analysis/src/builder-only/page-model';
import { PAGE_FILE, dashboardRepository } from './fixture-repository';
import { allNodes, findBySourceName } from './helpers';

function model() {
  return extractStaticPageModel({
    routeSubjectId: 'sub_dashboard',
    snapshotId: 'snp_1',
    pageFile: PAGE_FILE,
    files: dashboardRepository(),
  });
}

describe('component composition', () => {
  it('does not draw a component that is imported and never rendered', () => {
    const built = model();

    expect(findBySourceName(built, 'NeverRendered')).toEqual([]);
    expect(JSON.stringify(built)).not.toContain('Never drawn');
  });

  it('resolves a rendered local component and inlines what it renders', () => {
    const built = model();
    const header = findBySourceName(built, 'Header');

    expect(header).toHaveLength(1);
    expect(allNodes(built).some((node) => node.sourceName === 'img' && node.kind === 'IMAGE')).toBe(
      true,
    );
  });

  it('attributes the inlined component body to the component file, not to the page', () => {
    const built = model();
    const image = allNodes(built).find((node) => node.kind === 'IMAGE');

    expect(image?.evidence[0]?.path).toBe('components/Header.tsx');
  });

  it('maps HTML elements onto the closed primitive set', () => {
    const built = model();
    const byName = new Map(allNodes(built).map((node) => [node.sourceName, node.kind]));

    expect(byName.get('main')).toBe('REGION');
    expect(byName.get('h1')).toBe('HEADING');
    expect(byName.get('ul')).toBe('LIST');
    expect(byName.get('Link')).toBe('LINK');
  });
});
