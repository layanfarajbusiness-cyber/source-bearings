import * as React from 'react';
import {
  ROUTE_DERIVATION_LABELS,
  ROUTE_KIND_LABELS,
  ROUTE_SEARCH_FIELD_LABELS,
} from '@procli/analysis/builder-only/routes';
import type { RouteTableRow, RouteTableView as RouteTable } from '@procli/analysis/builder-only/routes';
import { DerivationBadge } from '../components/DerivationBadge';
import { routesHref, selectRouteHref, type RouteQueryParameters } from './query';

/**
 * The route inventory as a table a reader can sort, scan and check.
 *
 * One markup for both shapes. The wide table and the phone-sized cards are the
 * same `<table>` re-laid-out by CSS, because two markups mean two
 * accessibility stories and the narrow one is always the one that rots. The
 * cells carry their column name in a data attribute so the card form can label
 * each value without the header row.
 *
 * A searched row says where the term was found. A route matched on its
 * handler's name and one matched on its URL look identical in a list, and the
 * person who typed the term is exactly the one who cannot tell them apart —
 * they searched because they did not know where the thing was.
 */
export function RouteTableView({
  basePath,
  parameters,
  view,
  selectedRouteId,
  emptyReason,
}: {
  basePath: string;
  parameters: RouteQueryParameters;
  view: RouteTable;
  selectedRouteId?: string;
  emptyReason?: React.ReactNode;
}): React.JSX.Element {
  const shown = view.rows.length;
  const first = shown > 0 ? view.offset + 1 : 0;

  return (
    <section className="pc-rw-panel pc-rw-table" aria-labelledby="pc-rw-table-title">
      <header className="pc-rw-panel__bar">
        <h2 className="pc-rw-panel__bartitle" id="pc-rw-table-title">
          Every route, as a list
        </h2>
      </header>
      <div className="pc-rw-table__body">
        <p className="pc-route-summary" role="status" aria-live="polite">
          {view.matchedRoutes.toLocaleString()} routes match. Showing{' '}
          {first.toLocaleString()}–{(view.offset + shown).toLocaleString()}.
        </p>

        {shown === 0 ? (
          emptyReason ?? (
            <p className="pc-route-summary">
              Nothing matches this search and filter combination. That is a statement about the
              filters, not about the application.
            </p>
          )
        ) : (
          <div className="pc-table-scroll">
            <table className="pc-route-table">
              <caption className="pc-visually-hidden">
                Routes in this application, with their type, where they sit, and what is
                established about them.
              </caption>
              <thead>
                <tr>
                  <th scope="col">
                    <SortLink basePath={basePath} parameters={parameters} sort="hierarchy">
                      Route
                    </SortLink>
                  </th>
                  <th scope="col">
                    <SortLink basePath={basePath} parameters={parameters} sort="path">
                      Path
                    </SortLink>
                  </th>
                  <th scope="col">Type</th>
                  <th scope="col">Application</th>
                  <th scope="col">Inside</th>
                  <th scope="col">Authentication</th>
                  <th scope="col">Reachability</th>
                  <th scope="col">
                    <SortLink basePath={basePath} parameters={parameters} sort="incompleteness">
                      Evidence
                    </SortLink>
                  </th>
                  <th scope="col">Source file</th>
                </tr>
              </thead>
              <tbody>
                {view.rows.map((row) => (
                  <Row
                    key={row.subjectId}
                    row={row}
                    basePath={basePath}
                    parameters={parameters}
                    selected={row.subjectId === selectedRouteId}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}

        <Paging basePath={basePath} parameters={parameters} view={view} />
      </div>
    </section>
  );
}

function Row({
  row,
  basePath,
  parameters,
  selected,
}: {
  row: RouteTableRow;
  basePath: string;
  parameters: RouteQueryParameters;
  selected: boolean;
}): React.JSX.Element {
  return (
    <tr className={selected ? 'pc-route-table__row--selected' : undefined}>
      <th scope="row" data-column="Route">
        <a
          className="pc-route-cell__link"
          href={selectRouteHref(basePath, parameters, row.subjectId, 'table')}
          aria-current={selected ? 'true' : undefined}
        >
          {row.name}
        </a>
        {row.matchedFields.length > 0 ? (
          <span className="pc-route-cell__why">
            Matched on{' '}
            {row.matchedFields.map((field) => ROUTE_SEARCH_FIELD_LABELS[field.field]).join(', ')}
          </span>
        ) : null}
      </th>
      <td data-column="Path">
        <code className="pc-route-cell__path">{row.urlPath ?? row.path}</code>
        {row.pathConflict ? (
          <span className="pc-route-cell__why">
            The extracted pattern says {row.pathConflict}. Both are shown; nothing here settles
            which is right.
          </span>
        ) : null}
      </td>
      <td data-column="Type">{ROUTE_KIND_LABELS[row.kind]}</td>
      <td data-column="Application">{row.applicationName}</td>
      <td data-column="Inside">{row.containerLabel}</td>
      <td data-column="Authentication">
        {row.authentication === 'REQUIRED' ? 'Gate found' : 'No gate found'}
      </td>
      <td data-column="Reachability">
        {row.reachability === 'INBOUND_EVIDENCED'
          ? 'Something leads here'
          : 'No inbound path found'}
      </td>
      <td data-column="Evidence">
        <DerivationBadge derivation={row.derivation} />
        <span className="pc-visually-hidden"> {ROUTE_DERIVATION_LABELS[row.derivation]}</span>
        {row.unresolvedOutbound > 0 ? (
          <span className="pc-route-cell__why">
            {row.unresolvedOutbound} unresolved destination
            {row.unresolvedOutbound === 1 ? '' : 's'}
          </span>
        ) : null}
      </td>
      <td data-column="Source file">
        {row.filePath ? (
          <code className="pc-route-cell__file" title={row.filePath}>
            {row.filePath}
          </code>
        ) : (
          <span className="pc-route-cell__why">Not recorded for this reader</span>
        )}
      </td>
    </tr>
  );
}

function SortLink({
  basePath,
  parameters,
  sort,
  children,
}: {
  basePath: string;
  parameters: RouteQueryParameters;
  sort: string;
  children: React.ReactNode;
}): React.JSX.Element {
  const current = Array.isArray(parameters.sort) ? parameters.sort[0] : parameters.sort;
  const active = (current ?? 'hierarchy') === sort;

  return (
    <a
      className={['pc-sort-link', active ? 'pc-sort-link--active' : ''].filter(Boolean).join(' ')}
      href={routesHref(basePath, parameters, { sort })}
      aria-current={active ? 'true' : undefined}
    >
      {children}
      {active ? <span className="pc-visually-hidden"> (sorted by this)</span> : null}
    </a>
  );
}

function Paging({
  basePath,
  parameters,
  view,
}: {
  basePath: string;
  parameters: RouteQueryParameters;
  view: RouteTable;
}): React.JSX.Element | null {
  const previous = view.offset > 0 ? Math.max(0, view.offset - view.limit) : undefined;
  const next = view.truncated ? view.offset + view.limit : undefined;

  if (previous === undefined && next === undefined) return null;

  return (
    <nav className="pc-route-paging" aria-label="More routes">
      {previous !== undefined ? (
        <a
          className="pc-route-paging__link"
          href={routesHref(basePath, parameters, { offset: String(previous) }, { resetOffset: false })}
        >
          Previous routes
        </a>
      ) : null}
      {next !== undefined ? (
        <a
          className="pc-route-paging__link"
          href={routesHref(basePath, parameters, { offset: String(next) }, { resetOffset: false })}
        >
          More routes
        </a>
      ) : null}
    </nav>
  );
}
