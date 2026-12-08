/**
 * Which routes can have a page rebuilt for them.
 *
 * One predicate, shared by the extractor that decides what to reconstruct and
 * the query service that reports how much of it got done. Two copies would
 * agree until somebody taught one of them about a new route kind, and the
 * disagreement would surface as coverage: the interface would report a
 * complete page set over a repository whose pages were never all built, or a
 * permanently partial one over a repository where every page exists.
 *
 * Both failures are quiet, and both undermine the one thing coverage is for.
 */
import type { CanonicalSystemSubject } from '../../system-model';
import { RECONSTRUCTABLE_ROUTE_KINDS, renderCapabilityOf } from './render-capability';

/**
 * Route kinds that can have a page rebuilt.
 *
 * Derived from the render-capability policy rather than listed again here: a
 * layout appears inside the pages that inherit it and is reconstructed there,
 * and API routes, redirects and middleware render nothing of their own.
 */
export const PAGE_ROUTE_KINDS: ReadonlySet<string> = RECONSTRUCTABLE_ROUTE_KINDS;

export function isPageRouteSubject(subject: CanonicalSystemSubject): boolean {
  if (subject.subjectType !== 'ROUTE') return false;

  const kind = subject.detail?.routeKind;
  return typeof kind === 'string' && renderCapabilityOf(kind).canReconstructPage;
}

/** How many routes in this model could have a page rebuilt. */
export function countPageRoutes(subjects: readonly CanonicalSystemSubject[]): number {
  return subjects.filter(isPageRouteSubject).length;
}
