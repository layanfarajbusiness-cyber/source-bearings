/**
 * Branches, and the rule that two arms of one choice are never both on screen.
 *
 * A page that shows the loading skeleton and the populated table at the same
 * time is not a page the application can ever be in. The state selector exists
 * so a builder can step between the branches the source proves; it only works
 * if the branches are disjoint.
 */
import { describe, expect, it } from 'vitest';

import { extractStaticPageModel } from '../../../packages/analysis/src/builder-only/page-model';
import type { SourceFile } from '../../../packages/analysis/src/workspace/extract/shared';
import { PAGE_FILE, dashboardRepository } from './fixture-repository';
import { allNodes } from './helpers';

function withPage(content: string): SourceFile[] {
  const files = dashboardRepository().filter((file) => file.path !== PAGE_FILE);
  files.push({ path: PAGE_FILE, content });
  return files;
}

function build(files: SourceFile[] = dashboardRepository()) {
  return extractStaticPageModel({
    routeSubjectId: 'sub_dashboard',
    snapshotId: 'snp_1',
    pageFile: PAGE_FILE,
    files,
  });
}

describe('conditional branches', () => {
  it('always publishes a default state', () => {
    expect(build().states.some((state) => state.kind === 'DEFAULT')).toBe(true);
  });

  it('keeps the condition as written alongside a plain-language summary', () => {
    const built = build();
    const branch = built.states.find((state) => state.condition === 'isLoading');

    expect(branch).toBeDefined();
    expect(branch?.conditionSummary).toBeTruthy();
    expect(branch?.conditionSummary).not.toBe(branch?.condition);
  });

  it('never puts one node in both arms of a ternary', () => {
    const built = build();
    const ternaryStates = built.states.filter((state) => state.condition === 'isLoading');
    const pairs = ternaryStates.map((state) => new Set(state.nodeIds));

    for (const [index, left] of pairs.entries()) {
      for (const right of pairs.slice(index + 1)) {
        expect([...left].filter((id) => right.has(id))).toEqual([]);
      }
    }
    expect(ternaryStates.length).toBe(2);
  });

  it('classifies an empty-collection guard as an EMPTY state', () => {
    const built = build(
      withPage(
        [
          'export default function Page({ projects }) {',
          '  return <div>{projects.length === 0 && <p>No projects yet</p>}</div>;',
          '}',
        ].join('\n'),
      ),
    );

    expect(built.states.some((state) => state.kind === 'EMPTY')).toBe(true);
  });

  it('cross-references states and nodes consistently in both directions', () => {
    const built = build();
    const nodes = new Map(allNodes(built).map((node) => [node.id, node]));

    for (const state of built.states) {
      for (const nodeId of state.nodeIds) {
        expect(nodes.get(nodeId)?.stateIds).toContain(state.id);
      }
    }

    const stateIds = new Set(built.states.map((state) => state.id));
    for (const node of nodes.values()) {
      for (const stateId of node.stateIds) expect(stateIds.has(stateId)).toBe(true);
    }
  });
});
