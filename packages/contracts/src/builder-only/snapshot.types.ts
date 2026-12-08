/**
 * The snapshots a project has been analysed at.
 *
 * Read by Overview to find "the analysis before this one" and by the workspace
 * settings page to show a repository's scan history. Newest first.
 */
export interface BuilderOnlySnapshotSummary {
  readonly snapshotId: string;
  readonly branchName: string;
  readonly commitSha: string;
  readonly capturedAt: string;
  /** True once a workspace run has linked an analysis to the snapshot. */
  readonly analysed: boolean;
}

export interface BuilderOnlySnapshotsResponse {
  readonly snapshots: readonly BuilderOnlySnapshotSummary[];
}
