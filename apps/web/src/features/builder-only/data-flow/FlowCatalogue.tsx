import * as React from 'react';
import type {
  DataFlowCatalogueRowDto,
  DataFlowFacetsDto,
} from '@procli/contracts';

import { OPERATION_LABELS, TERMINAL_LABELS } from '@procli/analysis/builder-only/data-flow';

import {
  dataFlowHref,
  toggleDataFlowValue,
  type DataFlowQuery,
  type DataFlowQueryParameters,
} from './query';

/**
 * Every traced flow, as rows, with the filters that narrow them.
 *
 * A table rather than cards, because the questions a reader brings are
 * comparative — which flows write to this entity, which end nowhere, which
 * leave the application — and comparison needs columns. The columns are the
 * ones a reader scans for; the rest of what a row knows (application, route,
 * branches, unresolved steps) sits beneath the flow's name rather than in a
 * column of its own.
 *
 * Bounded, and it says so. The window is the server's, the total is the
 * server's, and the status line states both; a catalogue that silently showed
 * the first twenty-five of a thousand would read as an application with
 * twenty-five flows.
 *
 * Every control is a link or a plain form, gathered into one toolbar of
 * dropdowns that need no script — so the whole view stays in the URL.
 *
 * Completeness is never colour alone. Each row carries the word as text, so a
 * reader who cannot distinguish the tones reads the same table.
 */
export function FlowCatalogue({
  rows,
  facets,
  total,
  query,
  parameters,
  basePath,
}: {
  rows: readonly DataFlowCatalogueRowDto[];
  facets: DataFlowFacetsDto;
  total: number;
  query: DataFlowQuery;
  parameters: DataFlowQueryParameters;
  basePath: string;
}): React.JSX.Element {
  const showing =
    total === 0
      ? 'No flows match these filters.'
      : `Showing ${String(query.offset + 1)}–${String(
          Math.min(query.offset + rows.length, total),
        )} of ${String(total)} traced flows.`;

  // Filters inside the "Filters" menu, which has no other way to say it is doing something.
  const narrowing =
    query.startKinds.length +
    query.terminalKinds.length +
    query.operations.length +
    query.stores.length +
    (query.onlyExternal ? 1 : 0) +
    (query.onlyAsynchronous ? 1 : 0) +
    (query.onlyUnresolved ? 1 : 0);

  const filtered =
    narrowing > 0 ||
    query.searchText.length > 0 ||
    query.routeText.length > 0 ||
    query.completeness.length > 0 ||
    query.applicationSubjectIds.length > 0;

  const selectedApplications = facets.applications.filter((application) =>
    query.applicationSubjectIds.includes(application.id),
  );

  return (
    <section className="pc-df-catalogue" aria-labelledby="pc-df-catalogue-title">
      <h2 className="pc-visually-hidden" id="pc-df-catalogue-title">
        Flow catalogue
      </h2>

      <div className="pc-rw-toolbar pc-df-toolbar" role="search">
        <form className="pc-flow-filters pc-df-search" method="get" action={basePath}>
          <label className="pc-df-search__field pc-df-search__field--main">
            <span className="pc-visually-hidden">Search flows</span>
            <span className="pc-df-search__icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-3.5-3.5" />
              </svg>
            </span>
            <input
              type="search"
              name="q"
              defaultValue={query.searchText}
              placeholder="Search flows by name, route or entity"
            />
          </label>
          <label className="pc-df-search__field">
            <span className="pc-visually-hidden">Route contains</span>
            <input
              type="text"
              name="route"
              defaultValue={query.routeText}
              placeholder="Route contains, e.g. /checkout"
            />
          </label>
          {/* No explicit type: a button inside a form already sends it. */}
          <button className="pc-df-search__go">Apply</button>
          {/* Everything else in the URL survives a text search, because a
              search that silently cleared the filters would show a reader more
              rows than they asked for with the menus still lit. */}
          {hiddenFields(parameters, ['q', 'route', 'offset'])}
        </form>

        <details className="pc-rw-menu">
          <summary className="pc-rw-menu__trigger">
            <span className="pc-rw-menu__label">Completeness:</span>{' '}
            {query.completeness.length === 0
              ? 'Any'
              : query.completeness.map((value) => COMPLETENESS_LABELS[value]).join(', ')}
          </summary>
          <div className="pc-rw-menu__panel">
            <FilterGroup
              legend="Completeness"
              parameter="state"
              values={['COMPLETE', 'PARTIAL', 'UNRESOLVED']}
              labels={COMPLETENESS_LABELS}
              selected={query.completeness}
              parameters={parameters}
              basePath={basePath}
            />
          </div>
        </details>

        {facets.applications.length > 1 ? (
          <details className="pc-rw-menu">
            <summary className="pc-rw-menu__trigger">
              <span className="pc-rw-menu__label">Application:</span>{' '}
              {selectedApplications.length === 0
                ? 'All applications'
                : selectedApplications.map((application) => application.name).join(', ')}
            </summary>
            <div className="pc-rw-menu__panel">
              <FilterGroup
                legend="Application"
                parameter="app"
                values={facets.applications.map((application) => application.id)}
                labels={Object.fromEntries(
                  facets.applications.map((application) => [application.id, application.name]),
                )}
                selected={query.applicationSubjectIds}
                parameters={parameters}
                basePath={basePath}
              />
            </div>
          </details>
        ) : null}

        <details className="pc-rw-menu">
          <summary className="pc-rw-menu__trigger">
            Filters
            {narrowing > 0 ? <span className="pc-rw-menu__count">{narrowing}</span> : null}
          </summary>
          <div className="pc-rw-menu__panel pc-rw-menu__panel--wide">
            <FilterGroup
              legend="Starts from"
              parameter="start"
              values={facets.startKinds}
              labels={START_LABELS}
              selected={query.startKinds}
              parameters={parameters}
              basePath={basePath}
            />

            <FilterGroup
              legend="Ends at"
              parameter="terminal"
              values={facets.terminalKinds}
              labels={TERMINAL_LABELS}
              selected={query.terminalKinds}
              parameters={parameters}
              basePath={basePath}
            />

            <FilterGroup
              legend="Includes operation"
              parameter="operation"
              values={facets.operations}
              labels={OPERATION_LABELS}
              selected={query.operations}
              parameters={parameters}
              basePath={basePath}
            />

            {facets.stores.length > 0 ? (
              <FilterGroup
                legend="Touches"
                parameter="store"
                values={facets.stores.map((store) => store.name)}
                labels={Object.fromEntries(facets.stores.map((store) => [store.name, store.name]))}
                selected={query.stores}
                parameters={parameters}
                basePath={basePath}
              />
            ) : null}

            <fieldset className="pc-flow-filters__group">
              <legend className="pc-flow-filters__legend">Only show</legend>
              <ToggleLink
                label="Leaves the application"
                active={query.onlyExternal}
                href={dataFlowHref(basePath, parameters, {
                  external: query.onlyExternal ? undefined : '1',
                  offset: undefined,
                })}
              />
              <ToggleLink
                label="Continues in the background"
                active={query.onlyAsynchronous}
                href={dataFlowHref(basePath, parameters, {
                  async: query.onlyAsynchronous ? undefined : '1',
                  offset: undefined,
                })}
              />
              <ToggleLink
                label="Has an unresolved step"
                active={query.onlyUnresolved}
                href={dataFlowHref(basePath, parameters, {
                  unresolved: query.onlyUnresolved ? undefined : '1',
                  offset: undefined,
                })}
              />
            </fieldset>
          </div>
        </details>

        <div className="pc-rw-toolbar__actions">
          <details className="pc-rw-menu pc-df-menu--end">
            <summary className="pc-rw-menu__trigger">
              <span className="pc-rw-menu__label">Sort:</span> {SORT_LABELS[query.sort]}
            </summary>
            <div className="pc-rw-menu__panel" role="group" aria-label="Sort flows">
              {SORT_ORDER.map((sort) => (
                <a
                  key={sort}
                  className="pc-df-menu__option"
                  href={dataFlowHref(basePath, parameters, {
                    sort: sort === 'COMPLETENESS' ? undefined : sort.toLowerCase(),
                    offset: undefined,
                  })}
                  aria-current={query.sort === sort ? 'true' : undefined}
                >
                  {SORT_LABELS[sort]}
                </a>
              ))}
            </div>
          </details>
        </div>
      </div>

      <div className="pc-df-status">
        <p className="pc-flow-catalogue__count" role="status">
          {showing}
        </p>
        {filtered ? (
          <a className="pc-rw-link" href={clearHref(basePath, parameters)}>
            Clear search and filters
          </a>
        ) : null}
      </div>

      <div className="pc-rw-panel pc-df-table">
        <table className="pc-flow-table">
          <caption className="pc-visually-hidden">
            Traced data flows. Each row names where the data starts, where it ends, how many steps
            and fields it covers, and how complete the trace is.
          </caption>
          <thead>
            <tr>
              <th scope="col">Flow</th>
              <th scope="col">From → to</th>
              <th scope="col">Steps</th>
              <th scope="col">Fields</th>
              <th scope="col">Completeness</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.flowId}>
                <th scope="row">
                  <a
                    className="pc-flow-table__link"
                    href={dataFlowHref(basePath, parameters, {
                      flow: row.flowId,
                      step: undefined,
                      group: undefined,
                    })}
                  >
                    {row.name}
                  </a>
                  <span className="pc-flow-table__meta">
                    {[
                      row.applicationName,
                      row.routePattern,
                      `${String(row.branchCount)} ${row.branchCount === 1 ? 'branch' : 'branches'}`,
                      `${String(row.unresolvedCount)} unresolved`,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </th>
                <td className="pc-df-table__path">
                  <span>{row.startLabel}</span>
                  <span className="pc-df-table__arrow" aria-hidden="true">
                    →
                  </span>
                  <span className="pc-visually-hidden"> to </span>
                  <span>{row.terminalLabel}</span>
                </td>
                <td className="pc-df-table__num">
                  {row.stepCount}
                  <span className="pc-visually-hidden pc-df-table__unit">
                    {row.stepCount === 1 ? ' step' : ' steps'}
                  </span>
                </td>
                <td className="pc-df-table__num">
                  {row.fieldCount}
                  <span className="pc-visually-hidden pc-df-table__unit">
                    {row.fieldCount === 1 ? ' field' : ' fields'}
                  </span>
                </td>
                <td>
                  <span className="pc-flow-state" data-state={row.completeness}>
                    {COMPLETENESS_LABELS[row.completeness]}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {total > rows.length ? (
          <nav className="pc-flow-pager" aria-label="Flow catalogue pages">
            {query.offset > 0 ? (
              <a
                className="pc-rw-button"
                href={dataFlowHref(basePath, parameters, {
                  offset: String(Math.max(0, query.offset - query.limit)),
                })}
              >
                Previous
              </a>
            ) : null}
            {query.offset + rows.length < total ? (
              <a
                className="pc-rw-button"
                href={dataFlowHref(basePath, parameters, {
                  offset: String(query.offset + query.limit),
                })}
              >
                Next
              </a>
            ) : null}
          </nav>
        ) : null}
      </div>
    </section>
  );
}

export const COMPLETENESS_LABELS: Readonly<Record<string, string>> = {
  COMPLETE: 'Complete',
  PARTIAL: 'Partial',
  UNRESOLVED: 'No end point',
};

const START_LABELS: Readonly<Record<string, string>> = {
  FORM: 'A form',
  PAGE_FIELD: 'A field on a page',
  SERVER_ACTION: 'A server function',
  ROUTE_HANDLER: 'A request handler',
  PAGE_LOAD: 'A page loading',
  SERVICE: 'A service',
  BACKGROUND_JOB: 'Background work',
};

const SORT_ORDER = ['COMPLETENESS', 'NAME', 'STEPS', 'FIELDS', 'UNRESOLVED'] as const;

const SORT_LABELS: Readonly<Record<string, string>> = {
  COMPLETENESS: 'Completeness',
  NAME: 'Name',
  STEPS: 'Most steps',
  FIELDS: 'Most fields',
  UNRESOLVED: 'Most unresolved',
};

/** The catalogue with every search and filter dropped; the snapshot and the arrival stay. */
function clearHref(basePath: string, parameters: DataFlowQueryParameters): string {
  return dataFlowHref(basePath, parameters, {
    q: undefined,
    route: undefined,
    state: undefined,
    app: undefined,
    start: undefined,
    terminal: undefined,
    operation: undefined,
    store: undefined,
    external: undefined,
    async: undefined,
    unresolved: undefined,
    offset: undefined,
  });
}

function FilterGroup({
  legend,
  parameter,
  values,
  labels,
  selected,
  parameters,
  basePath,
}: {
  legend: string;
  parameter: string;
  values: readonly string[];
  labels: Readonly<Record<string, string>>;
  selected: readonly string[];
  parameters: DataFlowQueryParameters;
  basePath: string;
}): React.JSX.Element | null {
  if (values.length === 0) return null;

  return (
    <fieldset className="pc-flow-filters__group">
      <legend className="pc-flow-filters__legend">{legend}</legend>
      {values.map((value) => (
        <ToggleLink
          key={value}
          label={labels[value] ?? value}
          active={selected.includes(value)}
          href={toggleDataFlowValue(basePath, parameters, parameter, value)}
        />
      ))}
    </fieldset>
  );
}

/**
 * One filter value, as a link.
 *
 * A link rather than a checkbox so the whole view stays in the URL and stays
 * shareable without any client-side state. `aria-pressed` carries the on/off
 * state for a screen reader, because the chip's tone must never be the only
 * signal that a filter is applied.
 */
function ToggleLink({
  label,
  active,
  href,
}: {
  label: string;
  active: boolean;
  href: string;
}): React.JSX.Element {
  return (
    <a
      className="pc-flow-filters__option"
      data-active={active ? 'true' : undefined}
      aria-pressed={active}
      role="button"
      href={href}
    >
      {label}
      {active ? <span className="pc-visually-hidden"> (applied)</span> : null}
    </a>
  );
}

/** Everything else in the URL, carried through a GET form that sends only its own fields. */
function hiddenFields(
  parameters: DataFlowQueryParameters,
  omit: readonly string[],
): React.JSX.Element[] {
  const fields: React.JSX.Element[] = [];

  for (const [key, value] of Object.entries(parameters)) {
    if (omit.includes(key)) continue;
    for (const [position, entry] of (Array.isArray(value) ? value : [value]).entries()) {
      if (entry === undefined) continue;
      fields.push(<input key={`${key}-${String(position)}`} type="hidden" name={key} value={entry} />);
    }
  }

  return fields;
}
