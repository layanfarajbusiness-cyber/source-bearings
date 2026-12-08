/**
 * The URL, read into a Gaps request.
 *
 * Total and closed: a value the catalogue does not recognise is dropped here
 * rather than forwarded. A filter value sent on unchecked reaches a comparison
 * that matches nothing, and the page then shows an empty catalogue for an
 * application full of findings — an honest component rendering a dishonest
 * result because the request was never validated.
 *
 * Parsing is also what makes the surface shareable. The whole view lives in
 * the URL — the search text, every filter, the open section, the open finding
 * and the open comparison — so a link to one finding with its reconciliation
 * table expanded is a link somebody else opens and sees the same thing.
 */
import {
  GAP_ANNOTATION_STATUSES,
  GAP_CATEGORIES,
  GAP_CLASSIFICATIONS,
  GAP_LIFECYCLE_STATES,
  KNOWLEDGE_DERIVATION_STATES,
} from '@procli/contracts';
import type {
  GapAnnotationStatus,
  GapCategory,
  GapClassification,
  GapLifecycleState,
  KnowledgeDerivationState,
} from '@procli/contracts';
import {
  DEFAULT_GAPS_PAGE_SIZE,
  GAP_SORTS,
  MAX_GAPS_PAGE_SIZE,
} from '@procli/analysis/builder-only/gaps';
import type { GapSort } from '@procli/analysis/builder-only/gaps';

export type GapQueryParameters = Readonly<Record<string, string | string[] | undefined>>;

/** Which of the five sections is open. The summary is always shown above them. */
export type GapSection = 'BROKEN' | 'RECONCILIATION' | 'DUPLICATION' | 'LIMITATIONS';

export const GAP_SECTIONS: readonly GapSection[] = [
  'BROKEN',
  'RECONCILIATION',
  'DUPLICATION',
  'LIMITATIONS',
];

export interface GapQuery {
  readonly section: GapSection;
  readonly searchText: string;
  readonly applicationSubjectIds: readonly string[];
  readonly categories: readonly GapCategory[];
  readonly classifications: readonly GapClassification[];
  readonly lifecycles: readonly GapLifecycleState[];
  readonly derivations: readonly KnowledgeDerivationState[];
  readonly routeText: string;
  readonly journeyIds: readonly string[];
  /** Tri-state: unset means do not filter by whether anyone has annotated. */
  readonly annotated?: boolean;
  readonly annotationStatuses: readonly GapAnnotationStatus[];
  readonly sort: GapSort;
  readonly offset: number;
  readonly limit: number;
  /** The finding whose detail is open, by fingerprint. */
  readonly findingFingerprint?: string;
  /** Whether the finding's evidence list is expanded. */
  readonly showEvidence: boolean;
}

function values(parameter: string | string[] | undefined): string[] {
  if (parameter === undefined) return [];
  return Array.isArray(parameter) ? parameter : [parameter];
}

function single(parameter: string | string[] | undefined): string | undefined {
  return values(parameter)[0];
}

function only<T extends string>(candidates: readonly T[], given: readonly string[]): T[] {
  return candidates.filter((candidate) => given.includes(candidate));
}

function positiveInteger(given: string | undefined, fallback: number, cap: number): number {
  const parsed = Number.parseInt(given ?? '', 10);
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return Math.min(parsed, cap);
}

/**
 * A page size, which is never zero.
 *
 * `?limit=0` left this side at zero while the server clamped to one, so the
 * pager drew a "Next" link at `offset=0` that never advanced. The two sides
 * now agree on the floor.
 */
function pageSize(given: string | undefined, fallback: number, cap: number): number {
  return Math.max(positiveInteger(given, fallback, cap), 1);
}

export function parseGapQuery(parameters: GapQueryParameters): GapQuery {
  const sortParameter = single(parameters.sort)?.toUpperCase();
  const sectionParameter = single(parameters.section)?.toUpperCase();
  const annotated = single(parameters.annotated);

  return {
    section: (GAP_SECTIONS as readonly string[]).includes(sectionParameter ?? '')
      ? (sectionParameter as GapSection)
      : 'BROKEN',
    searchText: single(parameters.q)?.trim() ?? '',
    applicationSubjectIds: values(parameters.app).filter((value) => value.length > 0),
    categories: only<GapCategory>([...GAP_CATEGORIES], values(parameters.category)),
    classifications: only<GapClassification>(
      [...GAP_CLASSIFICATIONS],
      values(parameters.classification),
    ),
    lifecycles: only<GapLifecycleState>([...GAP_LIFECYCLE_STATES], values(parameters.lifecycle)),
    derivations: only<KnowledgeDerivationState>(
      [...KNOWLEDGE_DERIVATION_STATES],
      values(parameters.derivation),
    ),
    routeText: single(parameters.route)?.trim() ?? '',
    journeyIds: values(parameters.journey).filter((value) => value.length > 0),
    // Three states rather than two. Absent means "do not filter"; `1` and `0`
    // are two halves of a real question, and collapsing the first into the
    // second would make "show me everything" and "show me what nobody has
    // looked at" the same request.
    annotated: annotated === '1' ? true : annotated === '0' ? false : undefined,
    annotationStatuses: only<GapAnnotationStatus>(
      [...GAP_ANNOTATION_STATUSES],
      values(parameters.note),
    ),
    sort: (GAP_SORTS as readonly string[]).includes(sortParameter ?? '')
      ? (sortParameter as GapSort)
      : 'PRIORITY',
    offset: positiveInteger(single(parameters.offset), 0, Number.MAX_SAFE_INTEGER),
    limit: pageSize(single(parameters.limit), DEFAULT_GAPS_PAGE_SIZE, MAX_GAPS_PAGE_SIZE),
    findingFingerprint: single(parameters.finding),
    showEvidence: single(parameters.evidence) === '1',
  };
}

/**
 * The parsed query turned back into the search string the API takes.
 *
 * Built from the parsed values rather than forwarded from the URL, so a
 * parameter the parser rejected cannot reach the server by a side door.
 */
export function toApiSearch(query: GapQuery): string {
  const search = new URLSearchParams();

  if (query.searchText) search.set('q', query.searchText);
  if (query.applicationSubjectIds.length > 0) {
    search.set('app', query.applicationSubjectIds.join(','));
  }
  if (query.categories.length > 0) search.set('category', query.categories.join(','));
  if (query.classifications.length > 0) {
    search.set('classification', query.classifications.join(','));
  }
  if (query.lifecycles.length > 0) search.set('lifecycle', query.lifecycles.join(','));
  if (query.derivations.length > 0) search.set('derivation', query.derivations.join(','));
  if (query.routeText) search.set('route', query.routeText);
  if (query.journeyIds.length > 0) search.set('journey', query.journeyIds.join(','));
  if (query.annotated !== undefined) search.set('annotated', query.annotated ? '1' : '0');
  if (query.annotationStatuses.length > 0) search.set('note', query.annotationStatuses.join(','));
  if (query.sort !== 'PRIORITY') search.set('sort', query.sort);
  if (query.offset > 0) search.set('offset', String(query.offset));
  if (query.limit !== DEFAULT_GAPS_PAGE_SIZE) search.set('limit', String(query.limit));

  search.sort();
  return search.toString();
}

/**
 * A link back to this page with some parameters changed.
 *
 * Built from the parameters already parsed rather than from the request, so a
 * reader's own search text survives a click on a filter unchanged. A change to
 * `undefined` removes the parameter, which is how a control clears itself.
 */
export function gapHref(
  basePath: string,
  parameters: GapQueryParameters,
  changes: Readonly<Record<string, string | undefined>>,
): string {
  const search = new URLSearchParams();

  for (const [key, value] of Object.entries(parameters)) {
    if (key in changes) continue;
    for (const entry of values(value)) search.append(key, entry);
  }

  for (const [key, value] of Object.entries(changes)) {
    if (value !== undefined) search.append(key, value);
  }

  search.sort();
  const serialized = search.toString();
  return serialized ? `${basePath}?${serialized}` : basePath;
}

/**
 * A link that adds or removes one value of a repeatable parameter.
 *
 * Multi-valued because a reader compares two classifications at once, and a
 * URL that could hold only one would clear the previous choice on every click.
 * Paging resets, because the second page of one filter is rarely the page the
 * reader wants of another.
 */
export function toggleGapValue(
  basePath: string,
  parameters: GapQueryParameters,
  key: string,
  value: string,
): string {
  const current = new Set(values(parameters[key]));
  if (current.has(value)) current.delete(value);
  else current.add(value);

  const search = new URLSearchParams();

  for (const [parameter, parameterValue] of Object.entries(parameters)) {
    if (parameter === key || parameter === 'offset') continue;
    for (const entry of values(parameterValue)) search.append(parameter, entry);
  }

  for (const entry of [...current].sort()) search.append(key, entry);

  search.sort();
  const serialized = search.toString();
  return serialized ? `${basePath}?${serialized}` : basePath;
}
