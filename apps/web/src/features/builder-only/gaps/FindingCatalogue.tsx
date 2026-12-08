import * as React from 'react';

import type { GapFindingGroupDto, GapPriorityGroup, GapsFacetsDto } from '@procli/contracts';
import { GAP_PRIORITY_GROUPS } from '@procli/contracts';

import { Chevron, ClassificationIcon } from './icons';
import {
  CATEGORY_LABEL,
  CLASSIFICATION_LABEL,
  LIFECYCLE_LABEL,
  PRIORITY_GROUP_LABEL,
  PRIORITY_GROUP_PURPOSE,
} from './language';
import { gapHref, toggleGapValue, type GapQuery, type GapQueryParameters } from './query';

/**
 * Every root cause, grouped by what a reader should do about it.
 *
 * One row per root cause, never one per symptom. A missing server action that
 * breaks a button, stops a journey and strands a data flow is one row saying
 * so, with the places it lands counted beside it — because the answer to "how
 * many problems do I have?" is one, and a list that said four would send
 * somebody to fix the same thing four times.
 *
 * The five groups are five different actions rather than a severity scale.
 * "Source Bearings needs more evidence" sits among them deliberately: it is where a
 * reader goes to find out what the analysis could not do, and burying it at
 * the bottom of a list of defects would hide the most important caveat on the
 * page inside the least alarming heading.
 *
 * A row is a way into the finding rather than the finding itself: it carries
 * the title, how far the cause reaches and how strongly it is established, and
 * everything else lives in the detail panel beside the list.
 *
 * Nothing is carried by colour. Every classification, lifecycle state and
 * category appears as a word; the data attributes exist so a tone can follow
 * the word, never so the word can be dropped.
 */

/* ------------------------------------------------------------ the toolbar */

function valuesOf(parameters: GapQueryParameters, parameter: string): string[] {
  const value = parameters[parameter];
  return Array.isArray(value) ? value : value ? [value] : [];
}

/**
 * One filter, drawn as a dropdown of links.
 *
 * A disclosure rather than a script: every choice is a URL, so the back button
 * undoes it and a link to a filtered view opens filtered. The choices toggle,
 * because a reader compares two classifications at once, and "All …" clears
 * the parameter outright.
 */
function FacetMenu({
  label,
  legend,
  allLabel,
  parameter,
  values,
  parameters,
  basePath,
  labelOf,
  note,
}: {
  label: string;
  legend: string;
  allLabel: string;
  parameter: string;
  values: readonly { value: string; count?: number }[];
  parameters: GapQueryParameters;
  basePath: string;
  labelOf: (value: string) => string;
  note?: string;
}): React.JSX.Element | null {
  const active = new Set(valuesOf(parameters, parameter));
  // A value in the URL that the facets no longer list is still a filter the
  // reader is under, so it stays visible and can still be taken off.
  const listed = [
    ...values,
    ...[...active]
      .filter((value) => !values.some((entry) => entry.value === value))
      .map((value) => ({ value, count: undefined })),
  ];
  if (listed.length === 0) return null;

  const current =
    active.size === 0
      ? allLabel
      : active.size === 1
        ? labelOf([...active][0] as string)
        : `${String(active.size)} selected`;

  return (
    <details className="pc-rw-menu pc-gaps-menu">
      <summary className="pc-rw-menu__trigger" data-active={active.size > 0 ? 'true' : 'false'}>
        <span className="pc-visually-hidden">{label}: </span>
        {current}
      </summary>
      <div className="pc-rw-menu__panel">
        <fieldset className="pc-gap-facet">
          <legend className="pc-gap-facet__legend">{legend}</legend>
          <ul className="pc-gap-facet__list">
            <li>
              <a
                className="pc-gap-chip"
                data-active={active.size === 0 ? 'true' : 'false'}
                aria-current={active.size === 0 ? 'true' : undefined}
                href={gapHref(basePath, parameters, {
                  [parameter]: undefined,
                  offset: undefined,
                })}
              >
                {allLabel}
              </a>
            </li>
            {listed.map((entry) => (
              <li key={entry.value}>
                <a
                  className="pc-gap-chip"
                  data-active={active.has(entry.value) ? 'true' : 'false'}
                  aria-pressed={active.has(entry.value)}
                  href={toggleGapValue(basePath, parameters, parameter, entry.value)}
                >
                  {labelOf(entry.value)}
                  {entry.count !== undefined ? (
                    <span className="pc-gap-chip__count"> ({String(entry.count)})</span>
                  ) : null}
                </a>
              </li>
            ))}
          </ul>
          {note ? <p className="pc-gaps-menu__note">{note}</p> : null}
        </fieldset>
      </div>
    </details>
  );
}

/**
 * Search and every filter the catalogue understands, in one row.
 *
 * Only filters the URL parser accepts appear here. The journey list is read
 * from the causes on screen, because the facets do not carry one; it says so,
 * rather than passing a partial list off as every journey there is.
 */
export function FindingFilters({
  groups,
  facets,
  query,
  parameters,
  basePath,
}: {
  groups: readonly GapFindingGroupDto[];
  facets: GapsFacetsDto;
  query: GapQuery;
  parameters: GapQueryParameters;
  basePath: string;
}): React.JSX.Element {
  /**
   * Everything in the URL except the search text and the page.
   *
   * Flattened into name/value pairs so a repeated parameter survives as
   * several hidden inputs rather than as one comma-joined string the parser
   * would reject. Paging is deliberately dropped: the fourth page of one
   * search is not the page anybody wants of another.
   */
  const carried: [string, string][] = Object.entries(parameters)
    .filter(([name]) => name !== 'q' && name !== 'offset')
    .flatMap(([name, value]) =>
      (Array.isArray(value) ? value : value === undefined ? [] : [value]).map(
        (entry) => [name, entry] as [string, string],
      ),
    );

  const journeys = new Map<string, string>();
  for (const group of groups) {
    for (const finding of [group.primary, ...group.supporting]) {
      for (const impact of finding.impacts) {
        if (impact.kind === 'JOURNEY' && !journeys.has(impact.id)) {
          journeys.set(impact.id, impact.humanName);
        }
      }
    }
  }

  const more = (
    <>
      <FacetMenu
        label="Kind of finding"
        legend="Kind of finding"
        allLabel="All kinds"
        parameter="category"
        values={facets.categories}
        parameters={parameters}
        basePath={basePath}
        labelOf={(value) => CATEGORY_LABEL[value as keyof typeof CATEGORY_LABEL] ?? value}
      />
      <FacetMenu
        label="Evidence strength"
        legend="Evidence strength"
        allLabel="Any evidence strength"
        parameter="derivation"
        values={facets.derivations}
        parameters={parameters}
        basePath={basePath}
        labelOf={(value) => value}
      />
    </>
  );

  return (
    <div className="pc-rw-toolbar pc-gaps-toolbar">
      <FacetMenu
        label="Application"
        legend="Application"
        allLabel="All applications"
        parameter="app"
        values={facets.applications.map((entry) => ({
          value: entry.subjectId,
          count: entry.count,
        }))}
        parameters={parameters}
        basePath={basePath}
        labelOf={(value) =>
          facets.applications.find((entry) => entry.subjectId === value)?.humanName ??
          'An application not in this analysis'
        }
      />
      <FacetMenu
        label="Classification"
        legend="How strongly established"
        allLabel="All classifications"
        parameter="classification"
        values={facets.classifications}
        parameters={parameters}
        basePath={basePath}
        labelOf={(value) =>
          CLASSIFICATION_LABEL[value as keyof typeof CLASSIFICATION_LABEL] ?? value
        }
      />
      <FacetMenu
        label="Journey"
        legend="Journeys these causes reach"
        allLabel="All journeys"
        parameter="journey"
        values={[...journeys.keys()].map((value) => ({ value }))}
        parameters={parameters}
        basePath={basePath}
        labelOf={(value) => journeys.get(value) ?? 'A journey not in this list'}
        note="Read from the causes listed on this page, so it names only the journeys they reach."
      />
      <FacetMenu
        label="Lifecycle"
        legend="Since the previous commit"
        allLabel="All lifecycles"
        parameter="lifecycle"
        values={facets.lifecycles}
        parameters={parameters}
        basePath={basePath}
        labelOf={(value) => LIFECYCLE_LABEL[value as keyof typeof LIFECYCLE_LABEL] ?? value}
      />
      {more}

      <form className="pc-gap-search pc-gaps-search" method="get" action={basePath} role="search">
        <label className="pc-gap-search__label" htmlFor="pc-gap-q">
          Search findings
        </label>
        <span className="pc-gaps-search__icon" aria-hidden="true">
          <svg
            viewBox="0 0 24 24"
            width="16"
            height="16"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
        </span>
        <input
          className="pc-gap-search__input"
          id="pc-gap-q"
          name="q"
          type="search"
          defaultValue={query.searchText}
          placeholder="Search findings…"
        />
        {/*
          Every other part of the view, carried through the submission.
          A GET form sends only its own fields, so without these, typing a
          word cleared the reader's filters, their open section and the
          commit they had pinned — and the results they got back described a
          different set from the one they were looking at.
        */}
        {carried.map(([name, value]) => (
          <input key={`${name}:${value}`} type="hidden" name={name} value={value} />
        ))}
        <button className="pc-gap-search__submit" type="submit">
          Search
        </button>
      </form>
    </div>
  );
}

/* --------------------------------------------------------------- the list */

function plural(count: number, one: string, many: string): string {
  return `${String(count)} ${count === 1 ? one : many}`;
}

function Row({
  group,
  basePath,
  parameters,
  open,
}: {
  group: GapFindingGroupDto;
  basePath: string;
  parameters: GapQueryParameters;
  open: boolean;
}): React.JSX.Element {
  const finding = group.primary;
  const reach = [
    group.affectedRouteIds.length > 0
      ? plural(group.affectedRouteIds.length, 'route', 'routes')
      : '',
    group.affectedJourneyIds.length > 0
      ? plural(group.affectedJourneyIds.length, 'journey', 'journeys')
      : '',
    group.affectedDataFlowIds.length > 0
      ? plural(group.affectedDataFlowIds.length, 'data flow', 'data flows')
      : '',
  ].filter(Boolean);

  return (
    <li
      className="pc-gap-row pc-gaps-row"
      data-classification={finding.classification}
      data-selected={open ? 'true' : 'false'}
    >
      <article aria-labelledby={`pc-gap-title-${finding.fingerprint}`}>
        <ClassificationIcon classification={finding.classification} />
        <div className="pc-gaps-row__text">
          <h4 className="pc-gap-row__title" id={`pc-gap-title-${finding.fingerprint}`}>
            <a
              href={gapHref(basePath, parameters, {
                finding: open ? undefined : finding.fingerprint,
              })}
              aria-expanded={open}
              aria-current={open ? 'true' : undefined}
            >
              {finding.title}
            </a>
          </h4>
          <p className="pc-gaps-row__meta">
            {reach.length > 0
              ? reach.join(' · ')
              : 'No route, journey or data flow established as affected'}
            {group.supporting.length > 0
              ? ` · ${String(group.supporting.length + 1)} findings, one cause`
              : ''}
            {group.limitationCodes.length > 0
              ? ` · ${plural(group.limitationCodes.length, 'analysis limit', 'analysis limits')}`
              : ''}
            {group.annotation
              ? ` · marked ${group.annotation.status.toLowerCase().replace(/_/g, ' ')}`
              : ''}
          </p>
        </div>
        <p className="pc-gaps-row__pills">
          <span className="pc-gap-badge" data-classification={finding.classification}>
            {CLASSIFICATION_LABEL[finding.classification]}
          </span>
          {finding.lifecycle !== 'CONTINUING' ? (
            <span className="pc-gap-badge" data-lifecycle={finding.lifecycle}>
              {LIFECYCLE_LABEL[finding.lifecycle]}
            </span>
          ) : null}

        </p>
        <Chevron />
      </article>
    </li>
  );
}

/**
 * One priority group, shown whether or not it has anything in it.
 *
 * An empty group renders its heading and says it is empty rather than
 * disappearing. Hiding it would make the page's own structure depend on what
 * happens to be wrong this week — a reader who saw four sections yesterday and
 * three today would have no way to tell whether a section vanished because
 * there is nothing in it or because Source Bearings stopped looking.
 *
 * It matters most for "Source Bearings needs more evidence", which is the section a
 * reader goes to in order to find out what the analysis could not do. An empty
 * one is a real answer, and a missing one is not.
 */
function Group({
  priority,
  groups,
  basePath,
  parameters,
  openFingerprint,
}: {
  priority: GapPriorityGroup;
  groups: readonly GapFindingGroupDto[];
  basePath: string;
  parameters: GapQueryParameters;
  openFingerprint?: string;
}): React.JSX.Element {
  return (
    <section
      className="pc-gap-group"
      aria-labelledby={`pc-gap-group-${priority}`}
      data-empty={groups.length === 0 ? 'true' : 'false'}
    >
      <div className="pc-gaps-group__head">
        <h3 className="pc-gap-group__heading" id={`pc-gap-group-${priority}`}>
          {PRIORITY_GROUP_LABEL[priority]}{' '}
          <span className="pc-gap-group__count">({String(groups.length)})</span>
        </h3>
        <p className="pc-gap-group__purpose">{PRIORITY_GROUP_PURPOSE[priority]}</p>
      </div>
      {groups.length === 0 ? (
        <p className="pc-gap-empty">Nothing in this group for the commit on screen.</p>
      ) : (
        <ul className="pc-gap-list">
          {groups.map((group) => (
            <Row
              key={group.rootCauseFingerprint}
              group={group}
              basePath={basePath}
              parameters={parameters}
              open={group.primary.fingerprint === openFingerprint}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

export function FindingCatalogue({
  groups,
  total,
  query,
  parameters,
  basePath,
}: {
  groups: readonly GapFindingGroupDto[];
  total: number;
  query: GapQuery;
  parameters: GapQueryParameters;
  basePath: string;
}): React.JSX.Element {
  const shown = groups.length;

  // Every filter, not most of them. An application filter that matched nothing
  // used to render "this analysis produced no findings for this commit" — a
  // clean bill of health — with no way back, because the two filters missing
  // from this list were the two most likely to narrow a set to zero.
  const hasFilters =
    query.searchText.length > 0 ||
    query.categories.length > 0 ||
    query.classifications.length > 0 ||
    query.lifecycles.length > 0 ||
    query.derivations.length > 0 ||
    query.routeText.length > 0 ||
    query.applicationSubjectIds.length > 0 ||
    query.journeyIds.length > 0 ||
    query.annotated !== undefined ||
    query.annotationStatuses.length > 0;

  return (
    <section className="pc-rw-panel pc-gaps-list" aria-labelledby="pc-gaps-list-title">
      <div className="pc-rw-panel__bar">
        <h2 className="pc-rw-panel__bartitle" id="pc-gaps-list-title">
          Findings by what to do next
        </h2>
        {/*
          Announced rather than merely rendered. A reader using a screen reader
          applies a filter and the only thing that changes is a list further
          down the page; without this they are told nothing at all.
        */}
        <p className="pc-gap-count-line" role="status" aria-live="polite">
          Showing {String(shown)} of {String(total)} cause
          {total === 1 ? '' : 's'}
          {hasFilters ? ' matching your filters' : ''}.
          {hasFilters ? (
            <>
              {' '}
              <a className="pc-rw-link" href={basePath}>
                Clear all filters
              </a>
            </>
          ) : null}
        </p>
      </div>

      <div className="pc-gaps-list__body">
        {total === 0 ? (
          <p className="pc-gap-empty">
            {hasFilters
              ? 'No cause matches these filters. Clearing them will show everything this analysis found.'
              : 'This analysis produced no findings for this commit. That is a statement about what was analysed — read the coverage above before reading it as a clean bill of health.'}
          </p>
        ) : (
          GAP_PRIORITY_GROUPS.map((priority) => (
            <Group
              key={priority}
              priority={priority}
              groups={groups.filter((group) => group.priorityGroup === priority)}
              basePath={basePath}
              parameters={parameters}
              openFingerprint={query.findingFingerprint}
            />
          ))
        )}
      </div>

      {total > shown ? (
        <nav className="pc-gap-pager" aria-label="More causes">
          {query.offset > 0 ? (
            <a
              className="pc-rw-button"
              href={gapHref(basePath, parameters, {
                offset: String(Math.max(query.offset - query.limit, 0)),
              })}
            >
              Previous
            </a>
          ) : null}
          {query.offset + query.limit < total ? (
            <a
              className="pc-rw-button"
              href={gapHref(basePath, parameters, {
                offset: String(query.offset + query.limit),
              })}
            >
              Next
            </a>
          ) : null}
        </nav>
      ) : null}
    </section>
  );
}
