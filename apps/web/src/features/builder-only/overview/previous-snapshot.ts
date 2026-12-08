import 'server-only';

/**
 * The analysed snapshot before this one, where there is one.
 *
 * Overview says what changed since the last analysis, and the honest version
 * of that sentence needs a real earlier snapshot rather than an assumption
 * that one exists. Three things can be true — there is a comparable snapshot,
 * there is none, or the list could not be read — and the screen says which.
 *
 * Failure is never allowed to take the page down with it. A change summary is
 * the least important thing on Overview; a reader who cannot see what this
 * repository contains because a snapshot list timed out has lost the whole
 * screen for a footnote.
 */
import { buildRouteIndex } from '@procli/analysis/builder-only/routes';
import type { RouteIndex } from '@procli/analysis/builder-only/routes';

import { readBuilderOnlySnapshots } from '../api/project-api';
import { readBuilderOnlyRouteGraph } from '../routes/api';

export interface PreviousSnapshotReading {
  readonly index?: RouteIndex;
  readonly snapshotId?: string;
  /**
   * Why there is no comparison, when the absence is Source Bearings's rather than the
   * project's. Absent when there genuinely is no earlier snapshot — which is
   * a different sentence, and the one this module exists to keep separate.
   */
  readonly unreadable?: string;
}

export async function readPreviousRouteIndex(
  projectId: string,
  currentSnapshotId: string | undefined,
): Promise<PreviousSnapshotReading> {
  if (!currentSnapshotId) {
    return {
      unreadable:
        'Source Bearings could not tell which snapshot this analysis describes, so it has nothing to compare it against.',
    };
  }

  const listed = await readBuilderOnlySnapshots(projectId);

  // A payload without a snapshot list is treated as no comparison rather than
  // trusted: a malformed response is exactly where an assumption about shape
  // turns a footnote into a crashed page.
  if (listed.status !== 'OK' || !Array.isArray(listed.data?.snapshots)) {
    return {
      unreadable:
        'The list of earlier snapshots could not be read, so nothing here says whether anything changed. That is not the same as nothing having changed.',
    };
  }

  const analysed = [...listed.data.snapshots]
    .filter((snapshot) => snapshot.analysed)
    // Newest first, so "the one before this" is the next entry after it.
    .sort((left, right) => (left.capturedAt < right.capturedAt ? 1 : -1));

  const position = analysed.findIndex((snapshot) => snapshot.snapshotId === currentSnapshotId);

  if (position < 0) {
    return {
      unreadable:
        'The snapshot on screen is not in this project’s list of analysed snapshots, so Source Bearings cannot tell which one came before it.',
    };
  }

  const previous = analysed[position + 1];

  // Genuinely the first analysed snapshot. This is the one case where the
  // absence belongs to the project rather than to Source Bearings, so it is the one
  // case that carries no reason of its own.
  if (!previous) return {};

  const graph = await readBuilderOnlyRouteGraph(projectId, { snapshot: previous.snapshotId });
  if (graph.status !== 'OK') {
    return {
      unreadable: `Snapshot ${previous.snapshotId} is the one before this, and it could not be read, so no comparison is shown.`,
    };
  }

  return { index: buildRouteIndex(graph.data), snapshotId: previous.snapshotId };
}
