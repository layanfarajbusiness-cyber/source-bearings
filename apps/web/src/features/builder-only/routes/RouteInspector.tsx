import * as React from 'react';
import type {
  ComposedInto,
  InspectorSection,
  RouteInspection,
} from '@procli/analysis/builder-only/routes';
import { ROUTE_KIND_LABELS } from '@procli/analysis/builder-only/routes';

import { DerivationBadge } from '../components/DerivationBadge';
import { GlossaryTerm } from './GlossaryTerm';
import { RouteIcon } from './RouteIcon';
import {
  routePageHref,
  routesHref,
  selectRouteHref,
  type RouteQueryParameters,
  type RouteView,
} from './query';

/** What a reader calls the file a composed route is drawn inside. */
export const COMPOSED_INTO_HEADING: Readonly<Record<string, string>> = {
  LAYOUT: 'Pages using this layout',
  TEMPLATE: 'Pages using this template',
  STATE: 'Pages this state can appear in',
};

export function RouteInspector({
  inspection,
  basePath,
  parameters,
  view,
  heading = 'h2',
  closable = true,
}: {
  inspection: RouteInspection;
  basePath: string;
  parameters: RouteQueryParameters;
  /** The catalogue view this panel sits beside; links keep the reader in it. */
  view?: RouteView;
  heading?: 'h2' | 'h3';
  /** Whether the panel offers to close; the page workspace has nothing to close to. */
  closable?: boolean;
}): React.JSX.Element {
  const Title = heading;
  // One policy decides which routes have a Page View of their own. A layout
  // has none: it is drawn inside the pages that inherit it, so it offers those
  // pages instead of a button that leads to a missing page.
  const standalone = inspection.capability.canOpenStandalonePageView;

  return (
    <aside className="pc-rw-panel pc-route-inspector-panel" aria-label="Selected route">
      <header className="pc-rw-panel__head">
        <div className="pc-rw-panel__titlerow">
          <Title className="pc-rw-panel__title">{inspection.title}</Title>
          <DerivationBadge derivation={inspection.derivation} />
          {closable ? (
            <a
              className="pc-rw-panel__close"
              href={routesHref(basePath, parameters, {
                route: undefined,
                view: view ?? undefined,
              })}
              aria-label="Close the route explanation"
              title="Close"
            >
              <span aria-hidden="true">×</span>
            </a>
          ) : null}
        </div>
        <p className="pc-rw-panel__identity">
          <span className="pc-rw-panel__glyph">
            <RouteIcon glyph={inspection.kind === 'API' ? 'api' : 'file'} />
          </span>
          <span className="pc-rw-panel__identitytext">
            <code className="pc-rw-panel__path">{inspection.urlPath ?? inspection.path}</code>
            <span className="pc-rw-panel__kind">{ROUTE_KIND_LABELS[inspection.kind]}</span>
          </span>
        </p>
        <div className="pc-rw-panel__actions">
          {standalone ? (
            <>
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
            </>
          ) : null}
          {view !== 'map' ? (
            <a
              className="pc-rw-button"
              href={selectRouteHref(basePath, parameters, inspection.subjectId, 'map')}
            >
              Show on map
            </a>
          ) : null}
        </div>
      </header>

      {inspection.composedInto ? (
        <ComposedIntoList
          composedInto={inspection.composedInto}
          heading={COMPOSED_INTO_HEADING[inspection.capability.visualRole] ?? 'Pages using this file'}
          basePath={basePath}
          parameters={parameters}
        />
      ) : null}

      <div className="pc-route-inspector">
        {inspection.sections.map((section) => (
          <Section
            key={section.key}
            section={section}
            basePath={basePath}
            parameters={parameters}
            view={view}
            heading={heading}
          />
        ))}
      </div>
    </aside>
  );
}

/** One inspector section; shared with the map's detail panel so the wording has one home. */
export function Section({
  section,
  basePath,
  parameters,
  view,
  heading,
}: {
  section: InspectorSection;
  basePath: string;
  parameters: RouteQueryParameters;
  view?: RouteView;
  heading: 'h2' | 'h3';
}): React.JSX.Element {
  const Heading = heading === 'h2' ? 'h3' : 'h4';
  const plain = section.lines.filter((line) => !line.technical);
  const technical = section.lines.filter((line) => line.technical);
  const empty = plain.length === 0 && technical.length === 0;

  return (
    <section className="pc-route-inspector__section" data-section={section.key}>
      <header className="pc-route-inspector__summary">
        <Heading className="pc-route-inspector__title">{section.title}</Heading>
        {!empty ? (
          <span className="pc-route-inspector__count">
            {(section.total ?? plain.length).toLocaleString()}
          </span>
        ) : null}
      </header>

      <div className="pc-route-inspector__body">
        {empty ? (
          <p className="pc-route-inspector__line">Nothing was established for this section.</p>
        ) : null}

        {plain.length > 0 ? (
          <ul className="pc-route-inspector__lines">
            {plain.map((line, position) => (
              <li className="pc-route-inspector__line" key={`${section.key}-${position}`}>
                {line.subjectId ? (
                  <a
                    className="pc-route-cell__link"
                    href={selectRouteHref(basePath, parameters, line.subjectId, view ?? 'hierarchy')}
                  >
                    {line.text}
                  </a>
                ) : (
                  <span>{line.text}</span>
                )}
                {line.term ? <GlossaryTerm term={line.term} /> : null}
              </li>
            ))}
          </ul>
        ) : null}

        {technical.length > 0 ? (
          <div className="pc-route-inspector__technical">
            <p>Technical detail</p>
            <ul className="pc-route-inspector__lines">
              {technical.map((line, position) => (
                <li className="pc-route-inspector__line" key={`${section.key}-tech-${position}`}>
                  <code>{line.text}</code>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {section.truncated ? (
          <p className="pc-route-inspector__truncated">
            Showing part of {(section.total ?? 0).toLocaleString()}. The rest are not drawn, not
            absent.
          </p>
        ) : null}
      </div>
    </section>
  );
}

/**
 * What the inspector column shows before a route is chosen.
 *
 * A column that vanished until something was selected would move the whole
 * layout on the first click; a column that says what it is for keeps the
 * layout still and tells the reader what to do.
 */
export function RouteInspectorIdle({
  routeCount,
}: {
  routeCount?: string;
}): React.JSX.Element {
  return (
    <aside className="pc-rw-panel pc-rw-panel--idle" aria-label="Selected route">
      <div className="pc-rw-panel__idle">
        <span className="pc-rw-panel__idleglyph">
          <RouteIcon glyph="file" />
        </span>
        <p className="pc-rw-panel__idletitle">No route selected</p>
        <p className="pc-rw-panel__idlebody">
          Choose a route{routeCount ? ` from the ${routeCount}` : ''} to see what it is, where it
          belongs, what reaches it and where it leads — then open its page or its map.
        </p>
      </div>
    </aside>
  );
}

/**
 * The pages a layout, template or state file is drawn inside.
 *
 * Each opens in Page View, where this file appears in its real composition
 * around the page rather than on its own.
 */
export function ComposedIntoList({
  composedInto,
  heading,
  basePath,
  parameters,
}: {
  composedInto: ComposedInto;
  heading: string;
  basePath: string;
  parameters: RouteQueryParameters;
}): React.JSX.Element {
  const { pages, total } = composedInto;
  const more = total - pages.length;

  return (
    <section className="pc-rw-panel__composed" aria-label={heading}>
      <p className="pc-rw-panel__composed-title">
        {heading}
        <span className="pc-rw-panel__composed-count">
          {total === 1 ? '1 page' : `${total} pages`}
        </span>
      </p>
      {total === 0 ? (
        <p className="pc-rw-panel__composed-empty">
          No page drawn inside this file was established.
        </p>
      ) : (
        <ul className="pc-rw-panel__composed-list">
          {pages.map((page) => (
            <li key={page.subjectId}>
              <a href={routePageHref(basePath, parameters, page.subjectId, 'page')}>
                <code>{page.urlPath ?? page.path}</code>
              </a>
            </li>
          ))}
          {more > 0 ? <li className="pc-rw-panel__composed-more">and {more} more</li> : null}
        </ul>
      )}
    </section>
  );
}
