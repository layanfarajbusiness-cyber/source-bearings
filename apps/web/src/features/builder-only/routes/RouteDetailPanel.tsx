import * as React from 'react';
import type { InspectorSection, RouteInspection } from '@procli/analysis/builder-only/routes';
import { ROUTE_KIND_LABELS } from '@procli/analysis/builder-only/routes';

import { DerivationBadge } from '../components/DerivationBadge';
import { Glyph } from '../components/Glyph';
import { COMPOSED_INTO_HEADING, ComposedIntoList, Section } from './RouteInspector';
import { routePageHref, routesHref, selectRouteHref, type RouteQueryParameters } from './query';

/** What the page is, read first. */
const WHAT_IT_IS: readonly InspectorSection['key'][] = ['WHAT_IT_IS'];

/** What the page is connected to, in the order a reader follows connections. */
const CONNECTED_TO: readonly InspectorSection['key'][] = [
  'WHAT_CONTAINS_IT',
  'WHAT_IT_CONTAINS',
  'WHAT_CAN_REACH_IT',
  'WHERE_IT_LEADS',
];

/**
 * The selected route, laid out beneath the map.
 *
 * Three columns, read left to right: which page this is and where it belongs,
 * what it is and what it is connected to, and what it looks like. The source
 * link spans the foot, because it is the one action every kind of route has.
 *
 * The wording is the inspector's own — the sections are rendered by the same
 * component — so the map and the side panel cannot drift into describing the
 * same route two ways. Sections that are not about identity or connection
 * stay one click away under "Everything Source Bearings established", never dropped.
 */
export function RouteDetailPanel({
  inspection,
  ancestors,
  basePath,
  parameters,
  preview,
  sourceHref,
}: {
  inspection: RouteInspection;
  /** Where the route belongs: application, then its folders, outermost first. */
  ancestors: readonly string[];
  basePath: string;
  parameters: RouteQueryParameters;
  /** The page preview, or the sentence saying why there is none. */
  preview: React.ReactNode;
  /** The route's file at the analysed commit, where it can be linked. */
  sourceHref?: string;
}): React.JSX.Element {
  const standalone = inspection.capability.canOpenStandalonePageView;
  const byKey = new Map(inspection.sections.map((section) => [section.key, section]));
  const pick = (keys: readonly InspectorSection['key'][]): InspectorSection[] =>
    keys.map((key) => byKey.get(key)).filter((section): section is InspectorSection => !!section);
  const rest = inspection.sections.flatMap((section) => {
    if (!WHAT_IT_IS.includes(section.key) && !CONNECTED_TO.includes(section.key)) return [section];
    const lines = section.lines.filter((line) => line.technical);
    if (!lines.length && !section.truncated) return [];
    return [{ ...section, lines, title: `${section.title}: evidence` }];
  });
  const whatItIs = pick(WHAT_IT_IS)[0];
  const connections = pick(CONNECTED_TO);
  const sourcePath = inspection.evidence.find((entry) => entry.path)?.path;

  return (
    <aside className="pc-bo-detail" aria-label="Selected route">
      <div className="pc-bo-detail__grid">
        {/* ------------------------------------------- which page, and where */}
        <div className="pc-bo-detail__col pc-bo-detail__identity">
          <div className="pc-bo-detail__titlerow">
            <h2 className="pc-bo-detail__title">{inspection.title}</h2>
            <DerivationBadge derivation={inspection.derivation} />
            <a
              className="pc-rw-panel__close"
              href={routesHref(basePath, parameters, { route: undefined, view: 'map' })}
              aria-label="Close the route explanation"
              title="Close"
            >
              <span aria-hidden="true">×</span>
            </a>
          </div>
          <p className="pc-bo-detail__path">
            <code>{inspection.urlPath ?? inspection.path}</code>
            <span className="pc-bo-detail__kind">{ROUTE_KIND_LABELS[inspection.kind]}</span>
          </p>

          <p className="pc-bo-detail__label">Where it belongs</p>
          <ol className="pc-bo-detail__belongs" aria-label="Where it belongs">
            {ancestors.map((label, position) => (
              <li key={`${label}-${position}`}>{label}</li>
            ))}
          </ol>

          {standalone ? (
            <div className="pc-bo-detail__actions">
              <a
                className="pc-rw-button pc-rw-button--primary"
                href={routePageHref(basePath, parameters, inspection.subjectId, 'page')}
              >
                Open page view
              </a>
              <a
                className="pc-rw-button"
                href={routePageHref(basePath, parameters, inspection.subjectId, 'xray')}
              >
                X-ray
              </a>
            </div>
          ) : null}

          {inspection.composedInto ? (
            <ComposedIntoList
              composedInto={inspection.composedInto}
              heading={
                COMPOSED_INTO_HEADING[inspection.capability.visualRole] ?? 'Pages using this file'
              }
              basePath={basePath}
              parameters={parameters}
            />
          ) : null}
        </div>

        {/* ------------------------------------------- what it is, what it touches */}
        <div className="pc-bo-detail__col pc-bo-detail__about">
          <p className="pc-bo-detail__label">What is this page</p>
          {whatItIs && whatItIs.lines.some((line) => !line.technical) ? (
            <ul className="pc-bo-detail__lines">
              {whatItIs.lines
                .filter((line) => !line.technical)
                .map((line, position) => (
                  <li key={position}>{line.text}</li>
                ))}
            </ul>
          ) : (
            <p className="pc-bo-detail__none">Nothing was established about what this route is.</p>
          )}

          <p className="pc-bo-detail__label">Connected to</p>
          <ConnectionList
            sections={connections}
            basePath={basePath}
            parameters={parameters}
          />

          {rest.length > 0 ? (
            <div className="pc-bo-detail__more">
              <div className="pc-route-inspector">
                {rest.map((section) => (
                  <Section
                    key={section.key}
                    section={section}
                    basePath={basePath}
                    parameters={parameters}
                    view="map"
                    heading="h2"
                  />
                ))}
              </div>
            </div>
          ) : null}
        </div>

        {/* ------------------------------------------- what it looks like */}
        <div className="pc-bo-detail__col pc-bo-detail__look">
          <p className="pc-bo-detail__label">Preview</p>
          {preview}
        </div>
      </div>

      {sourceHref ? (
        <a
          className="pc-bo-detail__source"
          href={sourceHref}
          target="_blank"
          rel="noreferrer noopener"
        >
          <Glyph name="code" size={17} />
          Open source
          <span className="pc-bo-detail__sourcepath">{sourcePath}</span>
          <Glyph name="external" size={15} />
        </a>
      ) : (
        // Two different gaps, said differently: a file Source Bearings knows but cannot
        // link, and a file it never located.
        <p className="pc-bo-detail__source pc-bo-detail__source--none">
          <Glyph name="code" size={17} />
          {sourcePath ? (
            <>
              <code className="pc-bo-detail__sourcepath">{sourcePath}</code>
              <span>
                Not linked: which repository and commit this analysis read is not recorded.
              </span>
            </>
          ) : (
            'The source location of this route was not recorded, so there is no file to open.'
          )}
        </p>
      )}
    </aside>
  );
}

/**
 * The route's connections, one short line each, grouped by relationship.
 *
 * Bounded like the inspector is: the first few of each, with the count, and
 * the rest behind the full sections below.
 */
function ConnectionList({
  sections,
  basePath,
  parameters,
}: {
  sections: readonly InspectorSection[];
  basePath: string;
  parameters: RouteQueryParameters;
}): React.JSX.Element {
  const groups = sections
    .map((section) => ({ section, lines: section.lines.filter((line) => !line.technical) }))
    .filter((group) => group.lines.length > 0);

  if (groups.length === 0) {
    return (
      <p className="pc-bo-detail__none">
        No connection was established. That is a statement about what Source Bearings read, not about the
        application.
      </p>
    );
  }

  return (
    <dl className="pc-bo-detail__connections">
      {groups.map(({ section, lines }) => (
        <div className="pc-bo-detail__connection" key={section.key}>
          <dt>
            {section.title}
            <span className="pc-bo-detail__count">
              {(section.total ?? lines.length).toLocaleString()}
            </span>
          </dt>
          {lines.slice(0, 3).map((line, position) => (
            <dd key={position}>
              {line.subjectId ? (
                <a href={selectRouteHref(basePath, parameters, line.subjectId, 'map')}>
                  {line.text}
                </a>
              ) : (
                line.text
              )}
            </dd>
          ))}
          {lines.length > 3 ? (
            <dd className="pc-bo-detail__more-count">and {lines.length - 3} more below</dd>
          ) : null}
        </div>
      ))}
    </dl>
  );
}
