/**
 * Getting to Data Flow from somewhere else, without losing identity.
 *
 * Every link here carries the *canonical* subject id — the same id the route
 * catalogue, the element inspector and every journey step use — plus the
 * snapshot that is on screen. Two things follow from that, and both are the
 * point.
 *
 * The destination never has to re-resolve a subject from a name, so a route
 * whose file moved or whose label changed still lands on the same flows. And
 * the commit the reader was looking at travels with them, so "where does this
 * data go?" answers for the code they were reading rather than for whatever
 * has been analysed since.
 *
 * The wording of each link is fixed. "Show where this data goes" and "Show
 * where this displayed value comes from" are two different questions, and a
 * single "Data flow" link would leave the reader to guess which one they were
 * about to be shown.
 */
import { builderOnlyProjectPath } from '../navigation';

export const DOWNSTREAM_LINK_LABEL = 'Show where this data goes';
export const UPSTREAM_LINK_LABEL = 'Show where this displayed value comes from';
export const JOURNEY_STEP_LINK_LABEL = 'Inspect data used in this step';

export function dataFlowSubjectHref(input: {
  readonly projectId: string;
  readonly subjectId: string;
  readonly direction: 'UPSTREAM' | 'DOWNSTREAM';
  readonly snapshot?: string;
}): string {
  const search = new URLSearchParams();
  search.set('subject', input.subjectId);
  if (input.direction === 'UPSTREAM') search.set('direction', 'UPSTREAM');
  if (input.snapshot) search.set('snapshot', input.snapshot);
  search.sort();

  return `${builderOnlyProjectPath(input.projectId, 'data-flow')}?${search.toString()}`;
}

/** The link straight to one traced flow, with one step already open. */
export function dataFlowStepHref(input: {
  readonly projectId: string;
  readonly flowId: string;
  readonly stepId?: string;
  readonly snapshot?: string;
}): string {
  const search = new URLSearchParams();
  search.set('flow', input.flowId);
  if (input.stepId) search.set('step', input.stepId);
  if (input.snapshot) search.set('snapshot', input.snapshot);
  search.sort();

  return `${builderOnlyProjectPath(input.projectId, 'data-flow')}?${search.toString()}`;
}
