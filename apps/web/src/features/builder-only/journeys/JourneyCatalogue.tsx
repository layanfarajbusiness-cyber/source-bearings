import * as React from 'react';
import {
  JOURNEY_COMPLETENESS_VALUES,
  JOURNEY_SOURCES,
} from '@procli/analysis/builder-only/journeys';
import type { JourneyRecord, JourneyWindow } from '@procli/analysis/builder-only/journeys';

import { COMPLETENESS_WORDS, CompletenessBadge, SOURCE_WORDS } from './CompletenessBadge';
import { journeyHref, toggleValueHref, type JourneyQueryParameters } from './query';

/**
 * Search and filters over the catalogue, as one toolbar.
 *
 * The same shape as the Routes toolbar: a search box, then one dropdown per
 * filter. Each dropdown is a disclosure and every choice inside it is a link,
 * so no script is needed, every view is a URL, and the back button undoes
 * exactly one thing. A trigger carries the number of values it is narrowed
 * by, because a filtered list that looks unfiltered is how somebody concludes
 * their application has four journeys.
 */
export function JourneyToolbar({
  basePath,
  parameters,
  searchText,
  actors,
  applications,
}: {
  basePath: string;
  parameters: JourneyQueryParameters;
  searchText: string;
  actors: readonly string[];
  applications: readonly { readonly subjectId: string; readonly name: string }[];
}): React.JSX.Element {
  const narrowed = ['q', 'state', 'source', 'app', 'actor'].some(
    (key) => valuesOf(parameters[key]).length > 0,
  );

  return (
    <div className="pc-rw-toolbar pc-jn-toolbar">
      <form className="pc-journey-filters" method="get" action={basePath} role="search">
        {/* Every other parameter rides along as a hidden field, so searching
            inside a filtered view keeps the filters rather than resetting
            them — and so the form needs no JavaScript to do it. */}
        {Object.entries(parameters)
          .filter(([key]) => key !== 'q' && key !== 'offset')
          .flatMap(([key, value]) =>
            valuesOf(value).map((entry, position) => (
              <input key={`${key}-${position}`} type="hidden" name={key} value={entry} />
            )),
          )}

        <label className="pc-journey-filters__label" htmlFor="pc-journey-search">
          Search journeys
        </label>
        <span className="pc-journey-filters__icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
        </span>
        <input
          className="pc-journey-filters__input"
          id="pc-journey-search"
          name="q"
          type="search"
          defaultValue={searchText}
          placeholder="Screen name, route, control label"
        />
        <button className="pc-journey-filters__submit" type="submit">
          Search
        </button>
      </form>

      <FilterMenu
        legend="Completeness"
        basePath={basePath}
        parameters={parameters}
        parameterKey="state"
        options={JOURNEY_COMPLETENESS_VALUES.map((value) => ({
          value,
          label: COMPLETENESS_WORDS[value],
        }))}
      />

      <FilterMenu
        legend="Source"
        basePath={basePath}
        parameters={parameters}
        parameterKey="source"
        options={JOURNEY_SOURCES.map((value) => ({ value, label: SOURCE_WORDS[value] }))}
      />

      {applications.length > 1 ? (
        <FilterMenu
          legend="Application"
          basePath={basePath}
          parameters={parameters}
          parameterKey="app"
          options={applications.map((application) => ({
            value: application.subjectId,
            label: application.name,
          }))}
        />
      ) : null}

      {actors.length > 0 ? (
        <FilterMenu
          legend="Actor"
          basePath={basePath}
          parameters={parameters}
          parameterKey="actor"
          options={actors.map((actor) => ({ value: actor, label: actor }))}
        />
      ) : null}

      {narrowed ? (
        <a
          className="pc-rw-link pc-jn-toolbar__clear"
          href={journeyHref(basePath, parameters, {
            q: undefined,
            state: undefined,
            source: undefined,
            app: undefined,
            actor: undefined,
            offset: undefined,
          })}
        >
          Clear search and filters
        </a>
      ) : null}
    </div>
  );
}

/**
 * Every journey found, filtered and windowed.
 *
 * The rows are a slice rather than the whole set, and the count beside them is
 * the number of matches rather than the number of rows — a catalogue that
 * reported its own page size as the total would understate a large
 * application by an order of magnitude.
 *
 * Each row reads in the order a reader scans: what the path is called, how
 * far its evidence reaches, how long it is, and where it starts and ends. The
 * whole name is the link; opening a journey replaces this list with its
 * storyboard, and the storyboard's back link returns here with the filters
 * intact.
 */
export interface JourneyCatalogueProps {
  readonly basePath: string;
  readonly parameters: JourneyQueryParameters;
  readonly view: JourneyWindow;
  readonly openJourneyId?: string;
  /** Said under the list: whether anything here was declared rather than traced. */
  readonly footnote?: React.ReactNode;
}

export function JourneyCatalogue({
  basePath,
  parameters,
  view,
  openJourneyId,
  footnote,
}: JourneyCatalogueProps): React.JSX.Element {
  return (
    <section className="pc-rw-panel pc-jn-catalogue" aria-labelledby="pc-journey-catalogue-title">
      <header className="pc-rw-panel__bar">
        <h2 className="pc-rw-panel__bartitle" id="pc-journey-catalogue-title">
          Journey catalogue
        </h2>
        <p className="pc-journey-catalogue__summary">
          Showing {view.rows.length} of {view.matched}{' '}
          {view.matched === 1 ? 'journey' : 'journeys'} that match.
        </p>
      </header>

      <p className="pc-jn-catalogue__intro">
        Paths traced from source, journeys somebody declared, and the path searches you have run.
        Open one to see its storyboard.
      </p>

      {view.rows.length === 0 ? (
        <p className="pc-journey-catalogue__empty">
          No journey matches these filters. That is a statement about the filters, not about the
          application — clear them to see everything that was traced.
        </p>
      ) : (
        <ul className="pc-journey-catalogue__list">
          {view.rows.map((journey) => (
            <JourneyRow
              key={journey.id}
              journey={journey}
              open={journey.id === openJourneyId}
              href={journeyHref(basePath, parameters, {
                journey: journey.id,
                step: undefined,
              })}
            />
          ))}
        </ul>
      )}

      {view.truncated || footnote ? (
        <footer className="pc-jn-catalogue__foot">
          {view.truncated ? (
            <p className="pc-journey-catalogue__more">
              <a
                className="pc-rw-button"
                href={journeyHref(basePath, parameters, {
                  offset: String(view.offset + view.limit),
                })}
              >
                Show the next {view.limit} journeys
              </a>
            </p>
          ) : null}
          {footnote}
        </footer>
      ) : null}
    </section>
  );
}

function JourneyRow({
  journey,
  open,
  href,
}: {
  journey: JourneyRecord;
  open: boolean;
  href: string;
}): React.JSX.Element {
  const ending = journey.endStateName
    ? `${journey.endScreenName ?? 'Not established'} — ${journey.endStateName}`
    : (journey.endScreenName ?? 'Not established');

  return (
    <li
      className="pc-journey-row"
      data-completeness={journey.completeness}
      data-open={open ? 'true' : undefined}
    >
      <a className="pc-journey-row__link" href={href} aria-current={open ? 'true' : undefined}>
        <span className="pc-journey-row__name">{journey.name}</span>
        <span className="pc-journey-row__path">
          <span className="pc-visually-hidden">Starts at </span>
          {journey.startScreenName}
          <span className="pc-journey-row__arrow" aria-hidden="true">
            {' '}
            →{' '}
          </span>
          <span className="pc-visually-hidden">, ends at </span>
          {ending}
        </span>
      </a>
      <CompletenessBadge completeness={journey.completeness} />
      <dl className="pc-journey-row__facts">
        <Fact label="Steps" value={plural(journey.stepCount, 'step')} />
        <Fact label="Branches" value={plural(journey.branchCount, 'branch', 'branches')} />
        {journey.unresolvedCount > 0 ? (
          <Fact label="Unresolved" value={`${journey.unresolvedCount} unresolved`} />
        ) : null}
        <Fact label="Source" value={SOURCE_WORDS[journey.source]} />
        {journey.actor ? <Fact label="Actor" value={journey.actor} /> : null}
        {journey.applicationName ? (
          <Fact label="Application" value={journey.applicationName} />
        ) : null}
      </dl>
    </li>
  );
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

function Fact({ label, value }: { label: string; value: string }): React.JSX.Element {
  return (
    <div className="pc-journey-row__fact">
      <dt className="pc-journey-row__fact-label">{label}</dt>
      <dd className="pc-journey-row__fact-value">{value}</dd>
    </div>
  );
}

/** One filter, as a dropdown of links that each toggle one value. */
function FilterMenu({
  legend,
  basePath,
  parameters,
  parameterKey,
  options,
}: {
  legend: string;
  basePath: string;
  parameters: JourneyQueryParameters;
  parameterKey: string;
  options: readonly { readonly value: string; readonly label: string }[];
}): React.JSX.Element {
  const active = new Set(valuesOf(parameters[parameterKey]));

  return (
    <details className="pc-rw-menu pc-jn-menu">
      <summary className="pc-rw-menu__trigger">
        {legend}
        {active.size > 0 ? <span className="pc-rw-menu__count">{active.size}</span> : null}
      </summary>
      <div className="pc-rw-menu__panel">
        <fieldset className="pc-journey-filter-group">
          <legend className="pc-journey-filter-group__legend">{legend}</legend>
          <ul className="pc-journey-filter-group__list">
            {options.map((option) => (
              <li key={option.value}>
                <a
                  className="pc-journey-filter-group__option"
                  data-active={active.has(option.value) ? 'true' : undefined}
                  href={toggleValueHref(basePath, parameters, parameterKey, option.value)}
                  aria-pressed={active.has(option.value)}
                  role="button"
                >
                  {option.label}
                  {active.has(option.value) ? (
                    <span className="pc-visually-hidden"> (selected — activate to remove)</span>
                  ) : null}
                </a>
              </li>
            ))}
          </ul>
        </fieldset>
      </div>
    </details>
  );
}

function valuesOf(value: string | string[] | undefined): string[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}
