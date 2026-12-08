/**
 * Nothing is drawn that cannot say where it came from.
 *
 * The contract makes `evidence` required, but a required array can still be
 * empty, and an empty one is the same assertion-without-provenance the
 * accuracy contract forbids. So the test is that every node, at every depth,
 * names a file and a line range.
 */
import { describe, expect, it } from 'vitest';

import { extractStaticPageModel } from '../../../packages/analysis/src/builder-only/page-model';
import { PAGE_FILE, dashboardRepository } from './fixture-repository';
import { allNodes } from './helpers';

const built = extractStaticPageModel({
  routeSubjectId: 'sub_dashboard',
  snapshotId: 'snp_1',
  commitSha: 'abc1234',
  pageFile: PAGE_FILE,
  files: dashboardRepository(),
});

describe('evidence', () => {
  it('gives every node at least one evidence reference with a file and a line range', () => {
    const offences = allNodes(built)
      .filter(
        (node) =>
          node.evidence.length === 0 ||
          node.evidence.some(
            (ref) => !ref.path || typeof ref.startLine !== 'number' || typeof ref.endLine !== 'number',
          ),
      )
      .map((node) => `${node.kind} ${node.sourceName ?? node.id}`);

    expect(offences).toEqual([]);
  });

  it('carries the snapshot and commit through onto every reference', () => {
    for (const node of allNodes(built)) {
      for (const ref of node.evidence) {
        expect(ref.snapshotId).toBe('snp_1');
        expect(ref.commitSha).toBe('abc1234');
      }
    }
  });

  it('evidences every state and every action too', () => {
    for (const state of built.states) expect(state.evidence.length).toBeGreaterThan(0);
    for (const action of built.actions ?? []) expect(action.evidence.length).toBeGreaterThan(0);
  });
});
