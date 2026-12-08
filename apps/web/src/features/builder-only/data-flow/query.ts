/**
 * The URL, read into a Data Flow request.
 *
 * Total and closed: a value the catalogue does not recognise is dropped here
 * rather than forwarded. A filter value sent on unchecked reaches a comparison
 * that matches nothing, and the page then shows an empty catalogue for an
 * application full of flows — an honest component rendering a dishonest result
 * because the request was never validated.
 *
 * Parsing is also what makes the surface shareable. The whole view lives in
 * the URL — search, every filter, the open flow, the selected step, the
 * expanded group and the view mode — so a link to a flow with one step open is
 * a link somebody else opens and sees the same thing.
 */
import {
  DATA_FLOW_COMPLETENESS_VALUES,
  DATA_FLOW_OPERATIONS,
  DATA_FLOW_START_KINDS,
  DATA_FLOW_TERMINAL_KINDS,
} from '@procli/contracts';
import type {
  DataFlowCompleteness,
  DataFlowOperation,
  DataFlowStartKind,
  DataFlowTerminalKind,
} from '@procli/contracts';
import {
  DATA_FLOW_SORTS,
  DEFAULT_DATA_FLOW_PAGE_SIZE,
  MAX_DATA_FLOW_PAGE_SIZE,
} from '@procli/analysis/builder-only/data-flow';
import type { DataFlowSort } from '@procli/analysis/builder-only/data-flow';

export type DataFlowQueryParameters = Readonly<Record<string, string | string[] | undefined>>;

/** How the explorer draws a flow. Both always exist; this picks which is first. */
export type DataFlowViewMode = 'DIAGRAM' | 'LIST';

export interface DataFlowQuery {
  readonly searchText: string;
  readonly applicationSubjectIds: readonly string[];
  readonly routeText: string;
  readonly startKinds: readonly DataFlowStartKind[];
  readonly terminalKinds: readonly DataFlowTerminalKind[];
  readonly operations: readonly DataFlowOperation[];
  readonly stores: readonly string[];
  readonly completeness: readonly DataFlowCompleteness[];
  readonly onlyExternal: boolean;
  readonly onlyAsynchronous: boolean;
  readonly onlyUnresolved: boolean;
  readonly sort: DataFlowSort;
  readonly offset: number;
  readonly limit: number;
  /** The flow whose explorer is open, if any. */
  readonly flowId?: string;
  /** The step whose inspector is open, if any. */
  readonly stepId?: string;
  /** The collapsed group a reader expanded. One at a time, by design. */
  readonly groupId?: string;
  readonly view: DataFlowViewMode;
  /**
   * A canonical subject a reader arrived from, and which way they asked.
   *
   * This is how "show where this data goes" and "show where this displayed
   * value comes from" arrive from a page element, a journey step or a graph
   * node. The subject id is canonical — the same id the route catalogue and
   * every journey step use — so the navigation preserves identity rather than
   * re-resolving it from a name.
   */
  readonly subjectId?: string;
  readonly direction: 'UPSTREAM' | 'DOWNSTREAM';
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

export function parseDataFlowQuery(parameters: DataFlowQueryParameters): DataFlowQuery {
  const sortParameter = single(parameters.sort)?.toUpperCase();

  return {
    searchText: single(parameters.q)?.trim() ?? '',
    applicationSubjectIds: values(parameters.app).filter((value) => value.length > 0),
    routeText: single(parameters.route)?.trim() ?? '',
    startKinds: only<DataFlowStartKind>([...DATA_FLOW_START_KINDS], values(parameters.start)),
    terminalKinds: only<DataFlowTerminalKind>(
      [...DATA_FLOW_TERMINAL_KINDS],
      values(parameters.terminal),
    ),
    operations: only<DataFlowOperation>([...DATA_FLOW_OPERATIONS], values(parameters.operation)),
    stores: values(parameters.store).filter((value) => value.length > 0),
    completeness: only<DataFlowCompleteness>(
      [...DATA_FLOW_COMPLETENESS_VALUES],
      values(parameters.state),
    ),
    onlyExternal: single(parameters.external) === '1',
    onlyAsynchronous: single(parameters.async) === '1',
    onlyUnresolved: single(parameters.unresolved) === '1',
    sort: (DATA_FLOW_SORTS as readonly string[]).includes(sortParameter ?? '')
      ? (sortParameter as DataFlowSort)
      : 'COMPLETENESS',
    offset: positiveInteger(single(parameters.offset), 0, Number.MAX_SAFE_INTEGER),
    limit: positiveInteger(
      single(parameters.limit),
      DEFAULT_DATA_FLOW_PAGE_SIZE,
      MAX_DATA_FLOW_PAGE_SIZE,
    ),
    flowId: single(parameters.flow),
    stepId: single(parameters.step),
    groupId: single(parameters.group),
    view: single(parameters.view) === 'list' ? 'LIST' : 'DIAGRAM',
    subjectId: single(parameters.subject),
    direction: single(parameters.direction) === 'UPSTREAM' ? 'UPSTREAM' : 'DOWNSTREAM',
  };
}

/**
 * The parsed query turned back into the search string the API takes.
 *
 * Built from the parsed values rather than forwarded from the URL, so a
 * parameter the parser rejected cannot reach the server by a side door.
 */
export function toApiSearch(query: DataFlowQuery): string {
  const search = new URLSearchParams();

  if (query.searchText) search.set('q', query.searchText);
  if (query.applicationSubjectIds.length > 0) {
    search.set('app', query.applicationSubjectIds.join(','));
  }
  if (query.routeText) search.set('route', query.routeText);
  if (query.startKinds.length > 0) search.set('start', query.startKinds.join(','));
  if (query.terminalKinds.length > 0) search.set('terminal', query.terminalKinds.join(','));
  if (query.operations.length > 0) search.set('operation', query.operations.join(','));
  if (query.stores.length > 0) search.set('store', query.stores.join(','));
  if (query.completeness.length > 0) search.set('state', query.completeness.join(','));
  if (query.onlyExternal) search.set('external', '1');
  if (query.onlyAsynchronous) search.set('async', '1');
  if (query.onlyUnresolved) search.set('unresolved', '1');
  if (query.sort !== 'COMPLETENESS') search.set('sort', query.sort);
  if (query.offset > 0) search.set('offset', String(query.offset));
  if (query.limit !== DEFAULT_DATA_FLOW_PAGE_SIZE) search.set('limit', String(query.limit));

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
export function dataFlowHref(
  basePath: string,
  parameters: DataFlowQueryParameters,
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
 * Multi-valued because a reader compares two completeness classes at once, and
 * a URL that could hold only one would clear the previous choice on every
 * click. Paging resets, because the second page of one filter is rarely the
 * page the reader wants of another.
 */
export function toggleDataFlowValue(
  basePath: string,
  parameters: DataFlowQueryParameters,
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
