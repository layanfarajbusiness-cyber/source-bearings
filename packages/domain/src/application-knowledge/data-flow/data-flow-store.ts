/**
 * What survives a workspace run for the flows found in one snapshot.
 *
 * Data flows are derived while repository source is still in memory during the
 * scan, and then the source is gone. This record is what is left, and the
 * boundary it draws is the same one reconstructed pages draw: what is stored
 * is derived data — steps, values, mappings, evidence references — plus
 * bounded redacted excerpts for the ranges the Step Inspector needs to show.
 * A store that accumulated whole files would turn an analysis product into a
 * code host, with all of that obligation and none of the intent.
 *
 * Excerpts are kept rather than fetched on demand because there is no way to
 * fetch one: the provider reads whole repository archives, so a per-click
 * fetch would download the repository again to show six lines.
 */
import type { DataFlowDto, PageSourceExcerpt } from '@procli/contracts';

/**
 * The hard ceiling on one stored excerpt.
 *
 * The same bound reconstructed pages use, and for the same reason: a bounded
 * excerpt is evidence, an unbounded one is a copy of the repository.
 */
export const MAX_DATA_FLOW_EXCERPT_CHARS = 4000;

/** The most lines one excerpt may carry, whatever their length. */
export const MAX_DATA_FLOW_EXCERPT_LINES = 60;

export interface StoredDataFlow {
  readonly tenantId: string;
  readonly projectId: string;
  readonly snapshotId: string;
  /** Stable across snapshots for the same starting point. Never a row number. */
  readonly flowId: string;
  /** The canonical subject the flow starts from. Never a second identity. */
  readonly startSubjectId: string;
  readonly flow: DataFlowDto;
  /**
   * How many starting points the run that produced this flow found.
   *
   * A run-level tally carried on every row of the run rather than in a table
   * of its own. Coverage is the ratio of flows traced to starting points
   * found, and without the denominator a reader cannot tell a complete flow
   * set from one a budget cut short — the two render as the same catalogue.
   * Denormalised deliberately: every row of one snapshot is written by one
   * pass, so the value cannot disagree with itself.
   */
  readonly snapshotEligibleEntryCount: number;
  readonly excerpts: readonly PageSourceExcerpt[];
  readonly extractorId: string;
  readonly extractorVersion: string;
  readonly extractedAt: string;
}

export interface DataFlowStoreKey {
  /**
   * Carried on the key, not only on the record.
   *
   * A store-backed adapter has to open a tenant-scoped unit of work before it
   * can read anything, and it is constructed once at startup rather than per
   * request — so the tenant has to arrive with the question.
   */
  readonly tenantId: string;
  readonly projectId: string;
  readonly snapshotId: string;
  readonly flowId: string;
}

export interface DataFlowSnapshotKey {
  readonly tenantId: string;
  readonly projectId: string;
  readonly snapshotId: string;
}

export interface DataFlowStore {
  /**
   * Writes the flows for one or more snapshots.
   *
   * Replaces every stored flow for each `(projectId, snapshotId)` present in
   * the input and touches no other snapshot — rebuilding commit B leaves the
   * flows a reviewer read at commit A exactly as they were.
   *
   * An empty input is a no-op rather than a clear. A run that extracted
   * nothing has learned nothing, and must not erase what an earlier run
   * proved.
   */
  saveDataFlows(records: readonly StoredDataFlow[]): Promise<void>;

  /** One flow with its excerpts, or null when this snapshot has no such flow. */
  loadDataFlow(key: DataFlowStoreKey): Promise<StoredDataFlow | null>;

  /**
   * Every flow in one snapshot, sorted by flow id, without excerpts.
   *
   * The catalogue, the overview and the "where does this go?" lookups all read
   * across every flow at once, and excerpts are the largest part of a stored
   * flow by a wide margin. Loading them for a list nobody has opened would
   * make the honest catalogue the one that reads the whole repository's source
   * windows to draw twenty rows.
   */
  listDataFlows(key: DataFlowSnapshotKey): Promise<StoredDataFlow[]>;
}
