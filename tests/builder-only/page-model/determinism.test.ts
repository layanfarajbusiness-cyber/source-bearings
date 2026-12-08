/**
 * The same snapshot, the same model — byte for byte.
 *
 * §11.9 of the design makes this a contract, not a nicety. Builder Only diffs
 * snapshots and pins annotations to node ids; a model that reorders itself
 * because a directory listing came back differently would report change where
 * the repository did not change, which is worse than reporting nothing.
 */
import { describe, expect, it } from 'vitest';

import { extractStaticPageModel } from '../../../packages/analysis/src/builder-only/page-model';
import { PAGE_FILE, dashboardRepository } from './fixture-repository';

function build(files = dashboardRepository()) {
  return extractStaticPageModel({
    routeSubjectId: 'sub_dashboard',
    snapshotId: 'snp_1',
    pageFile: PAGE_FILE,
    files,
  });
}

/** A fixed permutation, so the test itself is deterministic. */
function rotated<T>(items: readonly T[], by: number): T[] {
  return [...items.slice(by), ...items.slice(0, by)];
}

describe('determinism', () => {
  it('produces identical output across two runs of the same snapshot', () => {
    expect(JSON.stringify(build())).toBe(JSON.stringify(build()));
  });

  it('produces identical output whatever order the files arrive in', () => {
    const forwards = JSON.stringify(build(dashboardRepository()));

    expect(JSON.stringify(build([...dashboardRepository()].reverse()))).toBe(forwards);
    expect(JSON.stringify(build(rotated(dashboardRepository(), 5)))).toBe(forwards);
    expect(
      JSON.stringify(
        build([...dashboardRepository()].sort((a, b) => b.path.localeCompare(a.path))),
      ),
    ).toBe(forwards);
  });

  it('gives a node the same id in both runs, so an annotation stays pinned', () => {
    const ids = (): string[] => {
      const out: string[] = [];
      const visit = (node: { id: string; children: readonly unknown[] }): void => {
        out.push(node.id);
        (node.children as { id: string; children: readonly unknown[] }[]).forEach(visit);
      };
      build().roots.forEach(visit);
      return out;
    };

    expect(ids()).toEqual(ids());
    expect(new Set(ids()).size).toBe(ids().length);
  });
});
