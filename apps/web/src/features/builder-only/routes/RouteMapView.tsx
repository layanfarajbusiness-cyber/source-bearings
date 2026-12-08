import * as React from 'react';

import { DERIVATION_ORDER, DERIVATION_WORDS, DerivationBadge } from '../components/DerivationBadge';
import { MapViewport } from './MapViewport';
import { RouteIcon, glyphForSubject } from './RouteIcon';
import { selectRouteHref, type RouteQueryParameters } from './query';
import type { MapBranch, MapNode, RouteMap } from './route-map';

/**
 * The selected route, drawn as the chain it sits in.
 *
 * Containment runs down the page into the route, arrivals sit beside it, and
 * what it sets in motion hangs beneath it. Every route on the map is a link
 * that recentres the map on that route, so a reader walks the application one
 * neighbourhood at a time rather than opening all of it at once.
 *
 * Server-rendered boxes and borders rather than a canvas library: the map is
 * bounded, so it never needs panning to be read, and plain markup is what a
 * screen reader, a print stylesheet and a search all understand.
 */
export function RouteMapView({
  map,
  ancestors,
  routeLabel,
  basePath,
  parameters,
  focusActions,
}: {
  map: RouteMap;
  /** The branch labels above this route, outermost first. */
  ancestors: readonly string[];
  routeLabel: string;
  basePath: string;
  parameters: RouteQueryParameters;
  /** Small actions drawn beside the focused route: its source, a pin. */
  focusActions?: React.ReactNode;
}): React.JSX.Element {
  const link = (node: MapNode): string | undefined =>
    node.isRoute && node.subjectId
      ? selectRouteHref(basePath, parameters, node.subjectId, 'map')
      : undefined;

  return (
    <section className="pc-rw-map" aria-labelledby="pc-rw-map-title">
      <header className="pc-rw-map__head">
        <h2 className="pc-rw-map__title" id="pc-rw-map-title">
          Where this route sits
        </h2>
        <nav className="pc-rw-crumbs" aria-label="Position in the hierarchy">
          <ol className="pc-rw-crumbs__list">
            {ancestors.map((label, position) => (
              <li className="pc-rw-crumbs__item" key={`${label}-${position}`}>
                {label}
              </li>
            ))}
            <li className="pc-rw-crumbs__item" aria-current="page">
              {routeLabel}
            </li>
          </ol>
        </nav>
      </header>

      <MapViewport>
        {/* Three rows on one grid, so the containers, the route and what hangs
            beneath it share a centre line however wide the lower tree grows,
            and arrivals sit level with the route they arrive at. */}
        <div className="pc-rw-map__grid">
          <ol className="pc-rw-map__chain" aria-label="What contains this route, outermost first">
            {map.containers.map((node, position) => (
              <li className="pc-rw-map__link" key={`${node.subjectId ?? node.label}-${position}`}>
                <MapCard node={node} href={link(node)} />
                <Edge label="contains" />
              </li>
            ))}
          </ol>

          <div className="pc-rw-map__arrivals">
            <p className="pc-rw-map__lane">Reached from</p>
            {map.inbound.length === 0 ? (
              <p className="pc-rw-map__none">Nothing found leading here in this snapshot.</p>
            ) : (
              <ul className="pc-rw-map__arrivallist">
                {map.inbound.map((branch, position) => (
                  <li
                    className="pc-rw-map__arrival"
                    key={`${branch.node.subjectId ?? branch.node.label}-${position}`}
                  >
                    <MapCard node={branch.node} href={link(branch.node)} compact />
                    <span className="pc-rw-map__across" data-derivation={branch.edgeDerivation}>
                      {branch.edge}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {map.hiddenInbound > 0 ? (
              <p className="pc-rw-map__more">+{map.hiddenInbound.toLocaleString()} more not drawn</p>
            ) : null}
          </div>

          <div className="pc-rw-map__route">
            <MapCard node={map.route} focused />
            {focusActions ? (
              <div className="pc-bo-nodeactions" role="group" aria-label="This route">
                {focusActions}
              </div>
            ) : null}
          </div>

          <div className="pc-rw-map__below">
            {map.outbound.length > 0 ? (
              <Tree branches={map.outbound} hidden={map.hiddenOutbound} link={link} />
            ) : (
              <p className="pc-rw-map__none pc-rw-map__none--below">
                Nothing was found that this route sets in motion. That is a statement about what
                Source Bearings read, not about the application.
              </p>
            )}
          </div>
        </div>
      </MapViewport>

      <footer className="pc-rw-map__legend">
        <ul className="pc-rw-legend" aria-label="What the badges mean">
          {DERIVATION_ORDER.map((derivation) => (
            <li className="pc-rw-legend__item" key={derivation}>
              <span className="pc-rw-legend__swatch" data-derivation={derivation} aria-hidden="true" />
              {DERIVATION_WORDS[derivation]}
            </li>
          ))}
        </ul>
        <p className="pc-rw-map__count" role="status">
          Showing {map.shown.toLocaleString()} of {map.reached.toLocaleString()} subjects reached ·
          Focused view
        </p>
      </footer>
    </section>
  );
}

function Tree({
  branches,
  hidden,
  link,
}: {
  branches: readonly MapBranch[];
  hidden: number;
  link: (node: MapNode) => string | undefined;
}): React.JSX.Element {
  return (
    <ul className="pc-rw-map__tree">
      {branches.map((branch, position) => (
        <li className="pc-rw-map__branch" key={`${branch.node.subjectId ?? branch.node.label}-${position}`}>
          <Edge label={branch.edge} derivation={branch.edgeDerivation} />
          <MapCard node={branch.node} href={link(branch.node)} />
          {branch.children.length > 0 ? (
            <Tree branches={branch.children} hidden={branch.hiddenChildren} link={link} />
          ) : branch.hiddenChildren > 0 ? (
            <p className="pc-rw-map__more">+{branch.hiddenChildren.toLocaleString()} more</p>
          ) : null}
        </li>
      ))}
      {hidden > 0 ? (
        <li className="pc-rw-map__branch pc-rw-map__branch--more">
          <p className="pc-rw-map__more">+{hidden.toLocaleString()} more not drawn</p>
        </li>
      ) : null}
    </ul>
  );
}

function Edge({
  label,
  derivation,
}: {
  label: string;
  derivation?: MapBranch['edgeDerivation'];
}): React.JSX.Element {
  return (
    <span className="pc-rw-map__edge" data-derivation={derivation}>
      <span className="pc-rw-map__edgelabel">{label}</span>
    </span>
  );
}

function MapCard({
  node,
  href,
  focused = false,
  compact = false,
}: {
  node: MapNode;
  href?: string;
  focused?: boolean;
  compact?: boolean;
}): React.JSX.Element {
  const body = (
    <>
      <span className="pc-rw-node__icon">
        <RouteIcon glyph={node.unresolved ? 'unknown' : glyphForSubject(node.type, node.isRoute)} />
      </span>
      <span className="pc-rw-node__text">
        <span className="pc-rw-node__title" title={node.label}>
          {node.label}
        </span>
        <span className="pc-rw-node__meta">{node.typeLabel}</span>
      </span>
      <DerivationBadge derivation={node.derivation} />
    </>
  );

  const className = [
    'pc-rw-node',
    focused ? 'pc-rw-node--focused' : '',
    compact ? 'pc-rw-node--compact' : '',
    node.unresolved ? 'pc-rw-node--unresolved' : '',
  ]
    .filter(Boolean)
    .join(' ');

  if (href && !focused) {
    return (
      <a className={className} href={href} data-derivation={node.derivation}>
        {body}
      </a>
    );
  }

  return (
    <div
      className={className}
      data-derivation={node.derivation}
      aria-current={focused ? 'true' : undefined}
    >
      {body}
    </div>
  );
}
