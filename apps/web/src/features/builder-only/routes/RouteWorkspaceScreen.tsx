import * as React from 'react';
import {
  ancestorBranchIds,
  buildRouteIndex,
  expandOneLevel,
  projectRouteInspection,
  routeCoverageReading,
  selectRouteTable,
  selectRouteTree,
} from '@procli/analysis/builder-only/routes';
import type { RouteInspection } from '@procli/analysis/builder-only/routes';
import { ROUTE_KIND_LABELS } from '@procli/analysis/builder-only/routes';
import type { SystemContext } from '@procli/contracts';
import { githubBlobUrl } from '@procli/domain/application-knowledge/page';
import { CountValue, ErrorState } from '@procli/ui';

import { ReconstructionNotice, reconstructionStatus } from '../page-view';
import { Glyph } from '../components/Glyph';
import { PinRouteButton } from '../components/pins';
import { RouteDetailPanel } from './RouteDetailPanel';
import { RoutePreview } from './RoutePreview';

import { sourceIsVisible } from '../inspector';
import { builderOnlyDestination, builderOnlyProjectPath } from '../navigation';
import { readBuilderOnlyContext } from '../api/project-api';
import { ScreenHeader } from '../components/ScreenHeader';
import { readBuilderOnlyPageReconstruction, readBuilderOnlyRouteGraph } from './api';
import { buildComponentUsageIndex } from './component-usage';
import { RepositoryContext } from './RepositoryContext';
import { RouteFilters } from './RouteFilters';
import { RouteHierarchyView } from './RouteHierarchyView';
import { RouteInspector, RouteInspectorIdle } from './RouteInspector';
import { RouteMapView } from './RouteMapView';
import { buildRouteMap } from './route-map';
import { RouteTableView } from './RouteTableView';
import { RouteWorkspaceClient } from './RouteWorkspaceClient';
import {
  NoMatches,
  NoRoutesDetected,
  RouteExtractionUnavailable,
  RouteNotInSnapshot,
  StaleSnapshotNotice,
} from './states';
import {
  DEFAULT_MAP_DEPTH,
  MAP_DEPTHS,
  ROUTE_VIEWS,
  ROUTE_VIEW_LABELS,
  clearFiltersHref,
  parseRouteCatalogueQuery,
  routePageHref,
  routesHref,
  selectRouteHref,
  type MapDepth,
  type RouteQueryParameters,
  type RouteView,
} from './query';

/**
 * Routes: three coordinated views of one set of routes.
 *
 * The hierarchy answers "how is this organised", the table answers "which ones
 * are there", and the local context answers "where does this one sit". They
 * are views rather than pages because they share a route's canonical identity:
 * selecting a route in one selects it in the others, and the selection travels
 * in the URL so it survives a filter, a search, a reload and the back button.
 *
 * Three rules shape what this screen will not do.
 *
 * It renders only what the analysis layer bounded. Every list here maps over a
 * window, never over the index — a component that mapped over the index would
 * be correct on a fixture and would render two thousand rows on a real
 * application.
 *
 * It never shows an empty result where analysis is what is missing. Route
 * extraction that did not run produces a named unavailability, not a catalogue
 * with nothing in it.
 *
 * It never draws a page replica for a route Source Bearings did not reconstruct. An
 * empty replica is the most convincing lie this product can tell, because it
 * is indistinguishable from a page that genuinely contains nothing.
 */
export async function RouteWorkspaceScreen({
  projectId,
  snapshot,
  query,
}: {
  projectId: string;
  snapshot?: string;
  query?: RouteQueryParameters;
}): Promise<React.JSX.Element> {
  const destination = builderOnlyDestination('routes');
  const parameters = query ?? {};
  const basePath = builderOnlyProjectPath(projectId, destination.segment);
  const {
    request,
    view,
    applicationKey,
    focusRouteId,
    pageOpen,
    mapDepth,
    searchText,
    activeFilters,
  } = parseRouteCatalogueQuery(parameters);

  const [graphResult, contextResult] = await Promise.all([
    readBuilderOnlyRouteGraph(projectId, { snapshot }),
    readBuilderOnlyContext(projectId, { snapshot }),
  ]);

  const pageHeader = (
    <ScreenHeader title={destination.label} description={destination.purpose} />
  );

  if (graphResult.status !== 'OK') {
    return (
      <div className="pc-page pc-rw">
        {pageHeader}
        <ErrorState
          code={graphResult.code}
          message={graphResult.message}
          correlationId={graphResult.correlationId}
          actions={
            <a className="pc-rw-button" href={routesHref(basePath, parameters, {})}>
              Try again
            </a>
          }
        />
      </div>
    );
  }

  const graph = graphResult.data;
  const context = contextResult.status === 'OK' ? contextResult.data : undefined;
  const coverage = routeCoverageReading(graph);
  const index = buildRouteIndex(graph);
  const selectedApplication = applicationKey
    ? index.applications.find(
        (application) => (application.subjectId ?? application.name) === applicationKey,
      )
    : undefined;

  const contextBar = (
    <RepositoryContext
      context={context}
      applications={index.applications}
      selected={selectedApplication}
      refreshHref={routesHref(basePath, parameters, {})}
      latestHref={routesHref(basePath, parameters, { snapshot: undefined })}
    />
  );

  const routeTotal = (
    <p className="pc-route-total" title={coverage.headline}>
      Routes read from this commit:{' '}
      <CountValue count={coverage.count} countState={coverage.countState} unit="routes" />
    </p>
  );

  if (coverage.state === 'UNAVAILABLE') {
    return (
      <div className="pc-page pc-rw">
        {pageHeader}
        {contextBar}
        <CoverageNotice coverage={coverage} />
        <RouteExtractionUnavailable
          headline={coverage.headline}
          limitationCodes={coverage.limitationCodes}
        />
      </div>
    );
  }

  // Route extraction ran — the unavailable branch above returned already — so
  // an empty result is a fact about this commit rather than about Source Bearings.
  if (index.routes.length === 0) {
    return (
      <div className="pc-page pc-rw">
        {pageHeader}
        {contextBar}
        <CoverageNotice coverage={coverage} />
        <NoRoutesDetected coverageState={coverage.state === 'PARTIAL' ? 'PARTIAL' : 'AVAILABLE'} />
      </div>
    );
  }

  // Routes exist but none of their files matched a convention Source Bearings reads.
  // The routes are real; the structure around them was not read, and a
  // hierarchy drawn from route patterns alone would look like the same screen.
  const structureUnread = index.routes.every((route) => !route.source.recognised);

  const tree = selectRouteTree(index, request);
  const selectedRoute = focusRouteId ? index.bySubjectId.get(focusRouteId) : undefined;
  const inspection =
    focusRouteId && selectedRoute ? projectRouteInspection(index, focusRouteId) : undefined;

  const empty = (
    <NoMatches
      searched={searchText.length > 0}
      clearHref={clearFiltersHref(basePath, parameters)}
    />
  );

  const notices = (
    <>
      {context?.newerCommitAvailable ? (
        <StaleSnapshotNotice
          latestHref={routesHref(basePath, parameters, { snapshot: undefined })}
        />
      ) : null}
      <CoverageNotice coverage={coverage} />
      {structureUnread ? (
        <div className="pc-notice pc-notice--warning" role="status">
          <div>
            <p className="pc-notice__title">
              No routing convention Source Bearings reads was found in these files
            </p>
            <p className="pc-notice__body">
              The routes below were read from the extracted model, but none of their files matched
              the Next.js App Router convention. Route groups, layouts, parallel slots and the
              folder structure are therefore not established — their absence below is a limit of
              the analysis, not a statement about the application.
            </p>
          </div>
        </div>
      ) : null}
    </>
  );

  const navigator = (selectionView: RouteView | 'page', compact: boolean): React.JSX.Element => (
    <RouteHierarchyView
      basePath={basePath}
      parameters={parameters}
      view={tree}
      selectionView={selectionView}
      compact={compact}
      expandMoreHref={expandMoreHref(basePath, parameters, index, request)}
      emptyReason={empty}
    />
  );

  const routeCountLabel = `${index.routes.length.toLocaleString()} routes`;

  /* ------------------------------------------------ the catalogue views */

  if (!pageOpen) {
    const inspector =
      inspection && selectedRoute ? (
        <RouteInspector
          inspection={inspection}
          basePath={basePath}
          parameters={parameters}
          view={view}
        />
      ) : (
        <RouteInspectorIdle routeCount={routeCountLabel} />
      );

    let main: React.ReactNode;
    if (view === 'table') {
      main = (
        <RouteTableView
          basePath={basePath}
          parameters={parameters}
          view={selectRouteTable(index, request)}
          selectedRouteId={focusRouteId}
          emptyReason={empty}
        />
      );
    } else if (view === 'map') {
      const map = selectedRoute ? buildRouteMap(index, selectedRoute.subjectId, mapDepth) : undefined;
      const sourceHref = inspection ? sourceHrefOf(inspection, context) : undefined;
      main = (
        <>
          {navigator('map', true)}
          {map && selectedRoute ? (
            <RouteMapView
              map={map}
              ancestors={ancestorsOf(selectedRoute)}
              routeLabel={selectedRoute.urlPath ?? selectedRoute.path}
              basePath={basePath}
              parameters={parameters}
              focusActions={
                <>
                  {sourceHref ? (
                    <a
                      className="pc-bo-nodeaction"
                      href={sourceHref}
                      target="_blank"
                      rel="noreferrer noopener"
                      title="See its original code"
                    >
                      <Glyph name="code" size={15} label="See its original code" />
                    </a>
                  ) : null}
                  <PinRouteButton
                    projectId={projectId}
                    route={{
                      subjectId: selectedRoute.subjectId,
                      label: selectedRoute.urlPath ?? selectedRoute.path,
                      kind: ROUTE_KIND_LABELS[selectedRoute.kind],
                    }}
                  />
                </>
              }
            />
          ) : (
            <section className="pc-rw-map pc-rw-map--idle" aria-label="Route map">
              <p className="pc-rw-map__idletitle">Pick a route to map it</p>
              <p className="pc-rw-map__idlebody">
                The map shows one route at a time: what contains it, what leads to it, and what it
                sets in motion, a few steps outwards. Choose a route in the navigator.
              </p>
            </section>
          )}
        </>
      );
    } else {
      main = navigator('hierarchy', false);
    }

    // On the map the selected route opens beneath the drawing rather than
    // beside it: the map needs the width, and the detail reads as a row of
    // three — which page, what it is, what it looks like.
    const detail =
      view === 'map' && inspection && selectedRoute ? (
        <RouteDetailPanel
          inspection={inspection}
          ancestors={ancestorsOf(selectedRoute)}
          basePath={basePath}
          parameters={parameters}
          sourceHref={sourceHrefOf(inspection, context)}
          preview={await routePreview(projectId, inspection, {
            snapshot,
            href: routePageHref(basePath, parameters, inspection.subjectId, 'page'),
          })}
        />
      ) : undefined;

    return (
      <div className="pc-page pc-rw pc-bo-page">
        <header className="pc-bo-card pc-bo-intro">
          <div className="pc-bo-intro__main">
            <h1 className="pc-bo-intro__title">Application map</h1>
            <p className="pc-bo-intro__lead">
              Every page, API and entry point, in the structure the framework declares.
            </p>
            {routeTotal}
            {contextBar}
          </div>
          <ViewTabs basePath={basePath} parameters={parameters} view={view} />
        </header>
        {notices}
        <RouteFilters
          basePath={basePath}
          parameters={parameters}
          searchText={searchText}
          activeFilters={activeFilters}
          applications={index.applications}
          applicationKey={applicationKey}
          actions={
            view === 'map' ? (
              <MapControls basePath={basePath} parameters={parameters} depth={mapDepth} />
            ) : undefined
          }
        />
        {focusRouteId && !selectedRoute ? (
          <RouteNotInSnapshot
            subjectId={focusRouteId}
            clearHref={routesHref(basePath, parameters, { route: undefined })}
          />
        ) : null}
        <div
          className="pc-rw-layout"
          data-view={view}
          // A table is wide; it gives its column back until a route is chosen.
          // The map gives it back always: its detail sits beneath it instead.
          data-inspector={view === 'map' || (view === 'table' && !inspection) ? 'none' : 'shown'}
        >
          {main}
          {view === 'map' || (view === 'table' && !inspection) ? null : inspector}
        </div>
        {detail}
      </div>
    );
  }

  /* --------------------------------------------- one route's page view */

  const backHref = routesHref(basePath, parameters, {
    view: 'hierarchy',
    node: undefined,
    state: undefined,
    evidence: undefined,
    overlay: undefined,
  });

  if (!selectedRoute || !inspection || !focusRouteId) {
    return (
      <div className="pc-page pc-rw">
        {pageHeader}
        {contextBar}
        {notices}
        <RouteNotInSnapshot
          subjectId={focusRouteId ?? ''}
          clearHref={routesHref(basePath, parameters, { route: undefined })}
        />
        <div className="pc-rw-layout" data-view="hierarchy">
          {navigator('hierarchy', false)}
          <RouteInspectorIdle routeCount={routeCountLabel} />
        </div>
      </div>
    );
  }

  // The framework's own path, never the subject id. A workspace headed by an
  // opaque identifier tells the reader nothing about where they are.
  const routeLabel = selectedRoute.urlPath ?? selectedRoute.path;

  const routeHeader = (
    <ScreenHeader
      back={{ href: backHref, label: 'All routes' }}
      title={
        <>
          {inspection.title}
          <span className="pc-rw-header__sep" aria-hidden="true">
            {' '}
            ·{' '}
          </span>
          <code className="pc-rw-header__path">{routeLabel}</code>
        </>
      }
      description="See this route as a page, x-ray how it is built, and follow any element to the code behind it."
      aside={
        <a
          className="pc-rw-button"
          href={selectRouteHref(basePath, parameters, focusRouteId, 'map')}
        >
          Show on map
        </a>
      }
    />
  );

  // Read together: the page and the snapshot identity its evidence is pinned
  // to. A "view in GitHub" link built from anything but the analysed commit
  // would highlight different lines as the branch moves, and the evidence
  // would stop matching the claim it was cited for.
  const reconstructionResult = await readBuilderOnlyPageReconstruction(projectId, focusRouteId, {
    snapshot,
  });
  const outcome = reconstructionResult.status === 'OK' ? reconstructionResult.data : undefined;
  const page = outcome?.page ?? undefined;

  // A payload that arrived without a model is treated as no reconstruction
  // rather than rendered. Degrading to the honest state beats throwing: a
  // crashed route workspace tells the reader nothing at all, and a malformed
  // response is exactly the case where the honest state is most accurate.
  //
  // Which honest state matters. "Not permitted", "the source is gone", "the
  // request failed" and "this route has no page file" are four different
  // things for a reader to do something about, and they are one blank
  // rectangle apart on screen.
  if (reconstructionResult.status !== 'OK' || !page?.model) {
    const status = reconstructionStatus({
      failure:
        reconstructionResult.status === 'OK' ? undefined : failureKind(reconstructionResult.code),
      outcome,
      extractionPending: coverage.state === 'PARTIAL',
    });

    return (
      <div className="pc-page pc-rw">
        {routeHeader}
        {contextBar}
        {notices}
        <div className="pc-rw-layout" data-view="page-missing">
          {navigator('page', true)}
          <div className="pc-rw-stack">
            <ReconstructionNotice status={status} />
            {reconstructionResult.status !== 'OK' ? (
              <ErrorState
                code={reconstructionResult.code}
                message={reconstructionResult.message}
                correlationId={reconstructionResult.correlationId}
              />
            ) : null}
          </div>
          <RouteInspector
            inspection={inspection}
            basePath={basePath}
            parameters={parameters}
            closable={false}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="pc-page pc-rw pc-rw--page">
      {routeHeader}
      {notices}
      <RouteWorkspaceClient
        model={page.model}
        routeLabel={routeLabel}
        hierarchy={navigator('page', true)}
        routeNames={routeNames(index)}
        excerpts={page.excerpts}
        repository={context?.repository}
        commitSha={context?.commitSha}
        reconstruction={{ outcome, extractionPending: coverage.state === 'PARTIAL' }}
        // Where else each component is used, read from the canonical graph
        // this screen already holds. Computed here rather than in the client
        // so the join happens once, on the server, over the graph the
        // hierarchy beside it is already built from.
        componentUsage={buildComponentUsageIndex(graph)}
        // Read from the payload: redaction strips every location before the
        // page is served, so a model with references and no paths is one
        // served to a reader who may not see source. The inspector then says
        // "not shown" rather than "no code recorded".
        sourceVisible={sourceIsVisible(page.model)}
        basePath={basePath}
        parameters={parameters}
      />
    </div>
  );
}

/**
 * The selected route's file at the analysed commit.
 *
 * Built from the route's own evidence and the snapshot's commit, never from a
 * branch: a link to `main` highlights different lines as the branch moves,
 * and the evidence would stop matching the claim it was cited for. Absent
 * where the evidence carries no path — which is also what redaction leaves.
 */
function sourceHrefOf(
  inspection: RouteInspection,
  context: SystemContext | undefined,
): string | undefined {
  const evidence = inspection.evidence.find((entry) => entry.path);
  if (!evidence?.path) return undefined;
  const startLine = evidence.startLine ?? 1;

  return githubBlobUrl({
    repository: context?.repository,
    commitSha: evidence.commitSha ?? context?.commitSha,
    path: evidence.path,
    startLine,
    endLine: evidence.endLine ?? startLine,
  });
}

/**
 * A small picture of the selected route's page, or the reason there is none.
 *
 * Read only for routes that have a page of their own. A layout is drawn
 * inside the pages that use it, and a reconstruction that did not happen is
 * said in words — an empty frame would look like a page with nothing on it.
 */
async function routePreview(
  projectId: string,
  inspection: RouteInspection,
  options: { snapshot?: string; href: string },
): Promise<React.ReactNode> {
  if (!inspection.capability.canOpenStandalonePageView) {
    return (
      <p className="pc-bo-detail__none">
        This route has no page of its own to picture. It is drawn inside the pages that use it.
      </p>
    );
  }

  const result = await readBuilderOnlyPageReconstruction(projectId, inspection.subjectId, {
    snapshot: options.snapshot,
  });
  const model = result.status === 'OK' ? result.data.page?.model : undefined;

  if (!model) {
    return (
      <p className="pc-bo-detail__none">
        Source Bearings has no reconstruction of this page to preview. Open the page view to see why.
      </p>
    );
  }

  return <RoutePreview model={model} href={options.href} />;
}

/** The branch labels above a route, outermost first. */
function ancestorsOf(route: {
  applicationName: string;
  branchKeys: readonly string[];
}): string[] {
  return [
    route.applicationName,
    ...ancestorBranchIds(route as Parameters<typeof ancestorBranchIds>[0])
      .slice(1)
      .map((branchId) => branchId.split('/').pop() ?? branchId),
  ];
}

/**
 * How far the map reaches, and a way back to the default.
 *
 * Links rather than a select: every depth is a URL, so the back button undoes
 * a depth change like any other.
 */
function MapControls({
  basePath,
  parameters,
  depth,
}: {
  basePath: string;
  parameters: RouteQueryParameters;
  depth: MapDepth;
}): React.JSX.Element {
  return (
    <>
      <details className="pc-rw-menu pc-bo-depth">
        <summary className="pc-rw-menu__trigger">
          <span className="pc-rw-menu__label">Depth</span> {depth}
        </summary>
        <div className="pc-rw-menu__panel" role="group" aria-label="Map depth">
          {MAP_DEPTHS.map((candidate) => (
            <a
              key={candidate}
              className={[
                'pc-route-filters__link',
                candidate === depth ? 'pc-route-filters__link--active' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              href={routesHref(basePath, parameters, {
                depth: candidate === DEFAULT_MAP_DEPTH ? undefined : String(candidate),
              })}
              aria-current={candidate === depth ? 'true' : undefined}
            >
              {candidate === 1 ? '1 step outwards' : `${candidate} steps outwards`}
            </a>
          ))}
        </div>
      </details>
      {depth < MAP_DEPTHS[MAP_DEPTHS.length - 1]! ? (
        <a
          className="pc-rw-button"
          href={routesHref(basePath, parameters, { depth: String(depth + 1) })}
        >
          Expand one level
        </a>
      ) : null}
      <a className="pc-rw-button" href={routesHref(basePath, parameters, { depth: undefined })}>
        Reset
      </a>
    </>
  );
}

/**
 * A link to the next level of the tree, where there is one.
 *
 * Absent rather than inert when there is nothing more to open — everything is
 * already expanded, or the expansion cap is reached. A control that silently
 * does nothing is worse than no control: the reader clicks it, the page
 * reloads unchanged, and they conclude the tree has no more levels.
 */
function expandMoreHref(
  basePath: string,
  parameters: RouteQueryParameters,
  index: Parameters<typeof expandOneLevel>[0],
  request: Parameters<typeof expandOneLevel>[1],
): string | undefined {
  const open = request.expandedGroupIds ?? [];
  if (open.includes('*')) return undefined;

  const next = expandOneLevel(index, request);
  if (next.length <= open.length) return undefined;

  return routesHref(basePath, parameters, { open: next, expand: undefined });
}

/**
 * Three views, one selection.
 *
 * Switching view keeps the selected route: the hierarchy, the table and the
 * map are three ways of looking at the same thing, and a reader comparing them
 * should not have to find their route again in each.
 */
function ViewTabs({
  basePath,
  parameters,
  view,
}: {
  basePath: string;
  parameters: RouteQueryParameters;
  view: RouteView;
}): React.JSX.Element {
  return (
    <nav className="pc-view-tabs" aria-label="How to look at these routes">
      <ul className="pc-view-tabs__list">
        {ROUTE_VIEWS.map((candidate) => (
          <li key={candidate}>
            <a
              className={[
                'pc-view-tabs__tab',
                candidate === view ? 'pc-view-tabs__tab--active' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              href={routesHref(basePath, parameters, { view: candidate })}
              aria-current={candidate === view ? 'page' : undefined}
            >
              {ROUTE_VIEW_LABELS[candidate]}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
 * An API failure code read as a reason a reader can act on.
 *
 * Anything unrecognised is a failed request rather than a guess at a cause:
 * inventing "you are not permitted" for a code this screen has never seen
 * would be worse than saying the fetch did not work.
 */
function failureKind(
  code: string,
): 'UNAUTHORIZED' | 'SOURCE_UNAVAILABLE' | 'NOT_FOUND' | 'REQUEST_FAILED' {
  if (/FORBIDDEN|UNAUTHORI[SZ]ED|PERMISSION/i.test(code)) return 'UNAUTHORIZED';
  if (/SNAPSHOT_NOT_FOUND|SOURCE_UNAVAILABLE|GONE/i.test(code)) return 'SOURCE_UNAVAILABLE';
  // A 404 on this endpoint is not a broken request. It is the endpoint saying
  // there is no reconstruction of this route, which is a different sentence
  // for the reader and a different thing for them to do about it.
  if (/NOT_FOUND/i.test(code)) return 'NOT_FOUND';
  return 'REQUEST_FAILED';
}

/**
 * Route subject ids mapped to the paths a reader recognises.
 *
 * The element inspector resolves an action's destination through this. Without
 * it a button that navigates somewhere would report an opaque subject id,
 * which tells a reader nothing about where the button goes — and the whole
 * point of the section is that it does.
 */
function routeNames(index: {
  bySubjectId: ReadonlyMap<string, { path: string; urlPath?: string }>;
}): Record<string, string> {
  return Object.fromEntries(
    [...index.bySubjectId.entries()].map(([subjectId, route]) => [
      subjectId,
      route.urlPath ?? route.path,
    ]),
  );
}

/**
 * What the route domain's coverage permits this page to claim.
 *
 * The limitation codes are shown verbatim rather than translated. They are the
 * named reasons a domain was degraded, they are what a support conversation
 * needs, and inventing friendly copy for each one would mean inventing copy
 * for codes this workstream has never seen.
 */
function CoverageNotice({
  coverage,
}: {
  coverage: { state: string; headline: string; limitationCodes: readonly string[] };
}): React.JSX.Element | null {
  // Complete coverage is the ordinary case and says so quietly, beside the
  // count. Only a degraded domain earns a banner above the work.
  if (coverage.state === 'AVAILABLE') return null;

  return (
    <div
      className={[
        'pc-notice',
        coverage.state === 'UNAVAILABLE' ? 'pc-notice--critical' : '',
        coverage.state === 'PARTIAL' ? 'pc-notice--warning' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      role="status"
    >
      <div>
        <p className="pc-notice__title">Route coverage</p>
        <p className="pc-notice__body">{coverage.headline}</p>
        {coverage.limitationCodes.length > 0 ? (
          <p className="pc-notice__meta">{coverage.limitationCodes.join(' · ')}</p>
        ) : null}
      </div>
    </div>
  );
}
