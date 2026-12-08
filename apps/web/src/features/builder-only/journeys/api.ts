import 'server-only';

/**
 * The Journeys destination's reads.
 *
 * Both stay `ReadResult`. A model that could not be read must arrive as a
 * named unavailability, never as an empty model — an empty experience model
 * renders as an application nobody can move through, which is the specific lie
 * this destination exists not to tell.
 *
 * The snapshot is forwarded rather than defaulted, so the journeys answer for
 * the commit the rest of the workspace is pinned to instead of quietly reading
 * the latest analysis.
 */
import type {
  ExperienceModelDto,
  PageModelView,
  PageReconstructionResult,
  ReadResult,
} from '@procli/contracts';

import { apiGet } from '../../../server/api-client';

export function experiencePath(projectId: string, snapshot?: string): string {
  const base = `/api/projects/${encodeURIComponent(projectId)}/builder-only/experience`;
  return snapshot ? `${base}?snapshot=${encodeURIComponent(snapshot)}` : base;
}

export async function readBuilderOnlyExperience(
  projectId: string,
  options: { snapshot?: string } = {},
): Promise<ReadResult<ExperienceModelDto>> {
  return apiGet<ExperienceModelDto>(experiencePath(projectId, options.snapshot));
}

/**
 * The reconstructed pages for the steps of one journey.
 *
 * Read only for the journey a reader has open, and only for its own steps.
 * Fetching a page per catalogue row would mean one request per screen in the
 * application to draw a list nobody has opened yet.
 *
 * A page that fails to read is dropped rather than propagated. A missing
 * thumbnail degrades a step card to its text; a failed journey page tells the
 * reader nothing at all.
 */
export async function readStepPages(
  projectId: string,
  routeSubjectIds: readonly string[],
  options: { snapshot?: string } = {},
): Promise<Map<string, PageModelView>> {
  const unique = [...new Set(routeSubjectIds)];

  const results = await Promise.all(
    unique.map(async (routeSubjectId) => {
      const base = `/api/projects/${encodeURIComponent(projectId)}/builder-only/page-model/${encodeURIComponent(routeSubjectId)}`;
      const path = options.snapshot
        ? `${base}?snapshot=${encodeURIComponent(options.snapshot)}`
        : base;

      return [routeSubjectId, await apiGet<PageModelView>(path)] as const;
    }),
  );

  const pages = new Map<string, PageModelView>();
  for (const [routeSubjectId, result] of results) {
    if (result.status === 'OK' && result.data?.model) pages.set(routeSubjectId, result.data);
  }
  return pages;
}

/**
 * One step's preview, as the storyboard needs to tell it apart.
 *
 * `REQUEST_FAILED` is the read itself not working, which is not a fact about
 * the page. Every other case is the stored reconstruction outcome.
 */
export type StepPreviewOutcome =
  | { readonly kind: 'OUTCOME'; readonly result: PageReconstructionResult }
  | { readonly kind: 'REQUEST_FAILED'; readonly code: string };

/**
 * Every step's reconstruction outcome, with the page where there is one.
 *
 * Replaces dropping failed reads: a card with no preview now says whether
 * the preview is pending, impossible, or failed, from the stored outcome.
 */
export async function readStepReconstructions(
  projectId: string,
  routeSubjectIds: readonly string[],
  options: { snapshot?: string } = {},
): Promise<{
  readonly pages: Map<string, PageModelView>;
  readonly outcomes: Map<string, StepPreviewOutcome>;
}> {
  const unique = [...new Set(routeSubjectIds)];

  const results = await Promise.all(
    unique.map(async (routeSubjectId) => {
      const base = `/api/projects/${encodeURIComponent(projectId)}/builder-only/page-reconstruction/${encodeURIComponent(routeSubjectId)}`;
      const path = options.snapshot ? `${base}?snapshot=${encodeURIComponent(options.snapshot)}` : base;
      return [routeSubjectId, await apiGet<PageReconstructionResult>(path)] as const;
    }),
  );

  const pages = new Map<string, PageModelView>();
  const outcomes = new Map<string, StepPreviewOutcome>();
  for (const [routeSubjectId, result] of results) {
    if (result.status !== 'OK' || !result.data) {
      outcomes.set(routeSubjectId, {
        kind: 'REQUEST_FAILED',
        code: result.status === 'OK' ? 'EMPTY_RESPONSE' : result.code,
      });
      continue;
    }
    outcomes.set(routeSubjectId, { kind: 'OUTCOME', result: result.data });
    if (result.data.page?.model) pages.set(routeSubjectId, result.data.page);
  }
  return { pages, outcomes };
}
