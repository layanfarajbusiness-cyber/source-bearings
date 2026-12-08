/**
 * What survives a workspace run for one reconstructed page.
 *
 * Page models are derived while repository source is still in memory during
 * the scan, and then the source is gone. This record is what is left.
 *
 * The boundary it draws is the important part. Procli reads source at an
 * authorized commit and does not keep it: what is stored here is the derived
 * `StaticPageModel` — inert data, no source text — plus bounded redacted
 * excerpts for the ranges the inspector needs to show. A store that
 * accumulated whole files would quietly turn an analysis product into a code
 * host, with all of that obligation and none of the intent.
 *
 * Excerpts are kept rather than fetched on demand because there is no way to
 * fetch one. The provider reads whole repository archives; a per-click fetch
 * would download the repository again to show six lines. Capturing the excerpt
 * once, while the file is already open, is the only design that is both honest
 * about provenance and usable.
 */
import type { PageSourceExcerpt, StaticPageModel } from '@procli/contracts';

export type { PageSourceExcerpt } from '@procli/contracts';

/**
 * The hard ceiling on one stored excerpt.
 *
 * This is the store's contract with the rest of the platform, not a tuning
 * knob: a bounded excerpt is evidence, an unbounded one is a file. Raising it
 * past a few thousand characters would make this table a partial copy of the
 * repository, which is exactly what §18 forbids.
 */
export const MAX_PAGE_EXCERPT_CHARS = 4000;

/** The most lines one excerpt may carry, whatever their length. */
export const MAX_PAGE_EXCERPT_LINES = 60;

export interface StoredPageModel {
  readonly tenantId: string;
  readonly projectId: string;
  readonly snapshotId: string;
  /** The canonical route subject this page belongs to. Never a second id. */
  readonly routeSubjectId: string;
  readonly model: StaticPageModel;
  readonly excerpts: readonly PageSourceExcerpt[];
  readonly extractorId: string;
  readonly extractorVersion: string;
  readonly extractedAt: string;
}

export interface PageModelStoreKey {
  /**
   * Carried on the key, not only on the record.
   *
   * A store-backed adapter has to open a tenant-scoped unit of work before it
   * can read anything, and it is constructed once at startup rather than per
   * request — so the tenant has to arrive with the question. Same reason
   * `SystemReadModelStore` keys carry it.
   */
  readonly tenantId: string;
  readonly projectId: string;
  readonly snapshotId: string;
  readonly routeSubjectId: string;
}

export interface PageModelSnapshotKey {
  readonly tenantId: string;
  readonly projectId: string;
  readonly snapshotId: string;
}

export interface PageModelStore {
  /**
   * Writes the page models for one or more snapshots.
   *
   * Replaces every stored model for each `(projectId, snapshotId)` present in
   * the input, and touches no other snapshot — rebuilding commit B leaves the
   * pages a reviewer read at commit A exactly as they were.
   *
   * An empty input is a no-op rather than a clear. A run that extracted
   * nothing has learned nothing, and must not erase what an earlier run
   * proved.
   */
  savePageModels(models: readonly StoredPageModel[]): Promise<void>;

  /**
   * Adds or replaces the given pages, route by route, touching no other route.
   *
   * For a continuation pass: it reconstructs the routes an earlier pass did
   * not reach, and must not erase the pages that pass stored.
   */
  appendPageModels(models: readonly StoredPageModel[]): Promise<void>;

  /** The stored page, or null when this route has no extracted model. */
  loadPageModel(key: PageModelStoreKey): Promise<StoredPageModel | null>;

  /**
   * The route ids that have a page, sorted, without loading any model.
   *
   * The catalogue marks thousands of rows with this. A listing that returned
   * models instead of ids would make the honest catalogue the one that loads
   * the whole repository's pages to draw a list.
   */
  listExtractedRouteIds(key: PageModelSnapshotKey): Promise<string[]>;

  /**
   * Every page in one snapshot, sorted by route, without excerpts.
   *
   * The Experience Model is built across the whole application at once: a
   * journey crosses screens, so the states and controls of every screen have
   * to be in hand before any path can be traced. Loading them one route at a
   * time would be one round trip per screen, which on a two-thousand-route
   * repository is not a slow page, it is no page at all.
   *
   * Excerpts are deliberately left behind. They exist so the inspector can
   * show the six lines behind one claim, they are the largest part of a stored
   * page by a wide margin, and nothing that builds journeys reads them — the
   * step inspector fetches the one page it is looking at through
   * `loadPageModel`, where the role check that governs source already lives.
   */
  listPageModels(key: PageModelSnapshotKey): Promise<StoredPageModel[]>;
}
