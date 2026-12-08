/**
 * The inputs to page extraction, and nothing else.
 *
 * Types only. Every *output* type lives in
 * `packages/contracts/src/builder-only/page.types.ts` and is imported from
 * there; this module deliberately declares no shape the renderer also has to
 * understand, because a second declaration of a page concept would fork the
 * model between the pipeline and the renderer.
 *
 * The named constants that used to live here are in `page-model.constants.ts`.
 * They are a vocabulary shared by the style resolver, the property resolver
 * and the JSX walk, all of which are also reachable from whatever builds a
 * request — so keeping them beside the request type made a cycle out of what
 * is really a leaf.
 */
import type { SourceFile } from '../../workspace/extract/shared';
import type { ExtractionCache } from './extraction-cache';
import type { Snapshot } from './source-project';


export interface PageModelRequest {
  /** The canonical route subject this page belongs to. */
  readonly routeSubjectId: string;
  /** Repository-relative path of the App Router `page` file. */
  readonly pageFile: string;
  /** The snapshot, as text. Order is irrelevant; the pipeline sorts it. */
  readonly files: readonly SourceFile[];
  /**
   * The already-parsed snapshot and its shared derived work.
   *
   * Optional so a caller rebuilding one page need not know they exist, and
   * load-bearing for every caller rebuilding more than one: parsing the
   * repository per route is what made page extraction quadratic and what the
   * old route ceiling was really hiding.
   */
  readonly snapshot?: Snapshot;
  readonly cache?: ExtractionCache;
  readonly snapshotId?: string;
  readonly commitSha?: string;
}
