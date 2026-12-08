import * as React from 'react';
import {
  ROUTE_DERIVATION_LABELS,
  ROUTE_FAMILIES,
  ROUTE_FAMILY_LABELS,
  ROUTE_KINDS,
  ROUTE_KIND_LABELS,
  ROUTE_SEGMENT_KINDS,
  ROUTE_SEGMENT_KIND_LABELS,
} from '@procli/analysis/builder-only/routes';
import type { RouteApplication } from '@procli/analysis/builder-only/routes';

import {
  clearFiltersHref,
  dropFilterHref,
  routesHref,
  toggleSingleValueHref,
  toggleValueHref,
  type ActiveFilter,
  type RouteQueryParameters,
} from './query';

/**
 * Search, filters, and what they are currently doing.
 *
 * Every control is a link or a plain form, so the whole surface is addressable
 * and the browser's back button undoes exactly one thing. No client state,
 * which also means the filter bar cannot fall out of step with the results
 * beside it — they are both rendered from the same parsed URL.
 *
 * The active-filter summary is not decoration. A filtered view that looks like
 * an unfiltered one is how somebody concludes their application has four
 * routes, and the reader least able to notice is the one who arrived on a link
 * somebody else built.
 */
export function RouteFilters({
  basePath,
  parameters,
  searchText,
  activeFilters,
  applications,
  applicationKey,
  actions,
}: {
  basePath: string;
  parameters: RouteQueryParameters;
  searchText: string;
  activeFilters: readonly ActiveFilter[];
  applications: readonly RouteApplication[];
  applicationKey?: string;
  /** View-specific controls, drawn at the end of the bar. */
  actions?: React.ReactNode;
}): React.JSX.Element {
  const selectedApplication = applications.find(
    (application) => (application.subjectId ?? application.name) === applicationKey,
  );
  // Filters beyond the search and the application, which have their own controls.
  const narrowing = activeFilters.filter(
    (filter) => filter.parameter !== 'q' && filter.parameter !== 'app',
  ).length;

  return (
    <div className="pc-route-controls">
      <div className="pc-rw-toolbar" role="search">
        <form className="pc-route-search" method="get" action={basePath}>
          <label className="pc-visually-hidden" htmlFor="route-search">
            Search routes
          </label>
          <span className="pc-route-search__icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
          </span>
          <input
            id="route-search"
            className="pc-route-search__input"
            type="search"
            name="q"
            defaultValue={searchText}
            placeholder="Find a route, file, layout or component…"
            aria-describedby="route-search-help"
          />
          {/* Everything else in the URL has to survive a search, and a GET form
              sends only its own fields. */}
          {hiddenFields(parameters, ['q', 'offset'])}
          {/* No explicit type: a button inside a form already sends it, and
              the word itself belongs to the other product's vocabulary. */}
          <button className="pc-route-search__go">Search</button>
          <p className="pc-visually-hidden" id="route-search-help">
            Every word must match. Results say where the match was found.
          </p>
        </form>

        {applications.length > 1 ? (
          <details className="pc-rw-menu">
            <summary className="pc-rw-menu__trigger">
              <span className="pc-rw-menu__label">Application:</span>{' '}
              {selectedApplication?.name ?? 'All applications'}
            </summary>
            <div className="pc-rw-menu__panel" role="group" aria-label="Application">
              <a
                className={filterClass(applicationKey === undefined)}
                href={routesHref(basePath, parameters, { app: undefined })}
                aria-current={applicationKey === undefined ? 'true' : undefined}
              >
                All applications
              </a>
              {applications.map((application) => {
                const key = application.subjectId ?? application.name;
                return (
                  <a
                    key={key}
                    className={filterClass(applicationKey === key)}
                    href={routesHref(basePath, parameters, { app: key })}
                    aria-current={applicationKey === key ? 'true' : undefined}
                  >
                    {application.name}
                    <span className="pc-route-filters__meta">
                      {application.framework ?? 'framework not established'}
                      {application.root ? ` · ${application.root}` : ''}
                    </span>
                  </a>
                );
              })}
            </div>
          </details>
        ) : null}

        <details className="pc-rw-menu pc-route-filters-disclosure">
          <summary className="pc-rw-menu__trigger">
            Filters
            {narrowing > 0 ? <span className="pc-rw-menu__count">{narrowing}</span> : null}
          </summary>

          <div className="pc-rw-menu__panel pc-rw-menu__panel--wide">
            <fieldset className="pc-route-filters">
              <legend className="pc-route-filters__label">Route type</legend>
              {ROUTE_KINDS.map((kind) => (
                <a
                  key={kind}
                  className={filterClass(has(parameters.kind, kind))}
                  href={toggleValueHref(basePath, parameters, 'kind', kind)}
                  aria-pressed={has(parameters.kind, kind)}
                >
                  {ROUTE_KIND_LABELS[kind]}
                </a>
              ))}
            </fieldset>

            <fieldset className="pc-route-filters">
              <legend className="pc-route-filters__label">Family</legend>
              {ROUTE_FAMILIES.map((family) => (
                <a
                  key={family}
                  className={filterClass(has(parameters.family, family))}
                  href={toggleValueHref(basePath, parameters, 'family', family)}
                  aria-pressed={has(parameters.family, family)}
                >
                  {ROUTE_FAMILY_LABELS[family]}
                </a>
              ))}
            </fieldset>

            <fieldset className="pc-route-filters">
              <legend className="pc-route-filters__label">Segments</legend>
              {ROUTE_SEGMENT_KINDS.map((kind) => (
                <a
                  key={kind}
                  className={filterClass(has(parameters.segment, kind))}
                  href={toggleValueHref(basePath, parameters, 'segment', kind)}
                  aria-pressed={has(parameters.segment, kind)}
                >
                  {ROUTE_SEGMENT_KIND_LABELS[kind]}
                </a>
              ))}
            </fieldset>

            <fieldset className="pc-route-filters">
              <legend className="pc-route-filters__label">What is established</legend>
              <a
                className={filterClass(has(parameters.auth, 'REQUIRED'))}
                href={toggleSingleValueHref(basePath, parameters, 'auth', 'REQUIRED')}
              >
                Authentication gate found
              </a>
              <a
                className={filterClass(has(parameters.auth, 'NOT_ESTABLISHED'))}
                href={toggleSingleValueHref(basePath, parameters, 'auth', 'NOT_ESTABLISHED')}
              >
                No gate found
              </a>
              <a
                className={filterClass(has(parameters.reach, 'INBOUND_EVIDENCED'))}
                href={toggleSingleValueHref(basePath, parameters, 'reach', 'INBOUND_EVIDENCED')}
              >
                Something leads here
              </a>
              <a
                className={filterClass(has(parameters.reach, 'NO_INBOUND_EVIDENCE'))}
                href={toggleSingleValueHref(basePath, parameters, 'reach', 'NO_INBOUND_EVIDENCE')}
              >
                No inbound path found
              </a>
              <a
                className={filterClass(has(parameters.unresolved, '1'))}
                href={toggleSingleValueHref(basePath, parameters, 'unresolved', '1')}
              >
                Unresolved or broken
              </a>
            </fieldset>

            <fieldset className="pc-route-filters">
              <legend className="pc-route-filters__label">Evidence</legend>
              {(['PROVEN', 'RESOLVED', 'INFERRED', 'UNKNOWN', 'BROKEN'] as const).map((derivation) => (
                <a
                  key={derivation}
                  className={filterClass(has(parameters.derivation, derivation))}
                  href={toggleValueHref(basePath, parameters, 'derivation', derivation)}
                >
                  {ROUTE_DERIVATION_LABELS[derivation]}
                </a>
              ))}
            </fieldset>
          </div>
        </details>

        {actions ? <div className="pc-rw-toolbar__actions">{actions}</div> : null}
      </div>

      <div className="pc-active-filters" role="status" aria-live="polite">
        {activeFilters.length === 0 ? (
          <span className="pc-active-filters__none">
            No filters. Every route Source Bearings read is included.
          </span>
        ) : (
          <>
            <span className="pc-active-filters__label">Narrowed by:</span>
            <ul className="pc-active-filters__list">
              {activeFilters.map((filter) => (
                <li key={`${filter.parameter}-${filter.value ?? ''}`}>
                  <a
                    className="pc-active-filters__chip"
                    href={dropFilterHref(basePath, parameters, filter)}
                  >
                    {filter.label}
                    <span aria-hidden="true"> ×</span>
                    <span className="pc-visually-hidden"> — remove this filter</span>
                  </a>
                </li>
              ))}
            </ul>
            <a className="pc-active-filters__clear" href={clearFiltersHref(basePath, parameters)}>
              Clear all filters
            </a>
          </>
        )}
      </div>
    </div>
  );
}

function filterClass(active: boolean): string {
  return ['pc-route-filters__link', active ? 'pc-route-filters__link--active' : '']
    .filter(Boolean)
    .join(' ');
}

function has(parameter: string | string[] | undefined, value: string): boolean {
  if (parameter === undefined) return false;
  return Array.isArray(parameter) ? parameter.includes(value) : parameter === value;
}

function hiddenFields(
  parameters: RouteQueryParameters,
  omit: readonly string[],
): React.JSX.Element[] {
  const fields: React.JSX.Element[] = [];

  for (const [key, value] of Object.entries(parameters)) {
    if (omit.includes(key)) continue;
    for (const [position, entry] of (Array.isArray(value) ? value : [value]).entries()) {
      if (entry === undefined) continue;
      fields.push(<input key={`${key}-${position}`} type="hidden" name={key} value={entry} />);
    }
  }

  return fields;
}
