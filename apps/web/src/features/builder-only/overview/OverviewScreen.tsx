import * as React from 'react';
import Link from 'next/link';
import { buildRouteIndex, routeCoverageReading } from '@procli/analysis/builder-only/routes';
import type { RouteApplication, RouteCompositionCategory } from '@procli/analysis/builder-only/routes';
import type { ConnectedRepositorySummary } from '@procli/contracts';
import { CountValue, ErrorState } from '@procli/ui';

import { runPresentation } from '../../repository-context/copy/connection-copy';
import { repositoriesPath } from '../../repository-context/navigation';
import { builderOnlyDestination, builderOnlyProjectPath } from '../navigation';
import { readBuilderOnlyContext, readConnectedRepositories } from '../api/project-api';
import { Glyph, type GlyphName } from '../components/Glyph';
import { readableTimestamp } from '../components/format';
import { readBuilderOnlyRouteGraph } from '../routes/api';
import { readPreviousRouteIndex } from './previous-snapshot';
import { GlossaryTerm, RepositoryContext } from '../routes';
import { filtersHref } from '../routes/query';
import { rerunScanAction } from './actions';
import { readOverview, type DomainCoverageReading, type OverviewTreeMode } from './overview-model';
import { PinnedRoutes } from './PinnedRoutes';

/**
 * Orientation, not statistics.
 *
 * The question this screen answers is "what am I looking at", and the reader
 * asking it does not know their own application — that is why they are here.
 *
 * So the page runs in the order a person arrives: which repository was
 * scanned and when, what it contains, how much of it Source Bearings could read, and
 * how it is organised. What to look at next, where to start and what changed
 * follow, for the reader who stays.
 *
 * Every number is licensed by the domain behind it and every number is a link.
 * A count a reader cannot act on is a fact withheld: the question after "38
 * API routes" is always "which ones", and a dashboard that cannot answer it
 * sends them hunting through a list they have no way to filter.
 */

/** The four counts drawn large, in the order a reader asks about them. */
const HEADLINE_COUNTS: readonly { key: RouteCompositionCategory['key']; glyph: GlyphName }[] = [
  { key: 'PAGES', glyph: 'page' },
  { key: 'APIS', glyph: 'code' },
  { key: 'LAYOUTS', glyph: 'layers' },
  { key: 'DYNAMIC', glyph: 'branch' },
];

const COVERAGE_WORD: Readonly<Record<DomainCoverageReading['state'], string>> = {
  AVAILABLE: 'Read',
  PARTIAL: 'Partial',
  UNAVAILABLE: 'Not analysed',
};

export async function OverviewScreen({
  projectId,
  snapshot,
  application,
  tree,
  scan,
  scanError,
}: {
  projectId: string;
  snapshot?: string;
  /** The selected application, carried in the URL so a link reopens it. */
  application?: string;
  /** How much of the organisation to open. */
  tree?: OverviewTreeMode;
  /** Set after a rerun was accepted. */
  scan?: string;
  /** The server's code when a rerun was refused. */
  scanError?: string;
}): Promise<React.JSX.Element> {
  const destination = builderOnlyDestination('overview');
  const [graphResult, contextResult, connections] = await Promise.all([
    readBuilderOnlyRouteGraph(projectId, { snapshot }),
    readBuilderOnlyContext(projectId, { snapshot }),
    readConnectedRepositories(),
  ]);

  if (graphResult.status !== 'OK') {
    return (
      <div className="pc-page pc-bo-page">
        <header className="pc-bo-card pc-bo-intro">
          <div className="pc-bo-intro__main">
            <h1 className="pc-bo-intro__title">{destination.label}</h1>
            <p className="pc-bo-intro__lead">{destination.purpose}</p>
          </div>
        </header>
        <ErrorState
          code={graphResult.code}
          message={graphResult.message}
          correlationId={graphResult.correlationId}
        />
      </div>
    );
  }

  const graph = graphResult.data;
  const context = contextResult.status === 'OK' ? contextResult.data : undefined;
  const index = buildRouteIndex(graph);
  const coverage = routeCoverageReading(graph);
  const treeMode: OverviewTreeMode = tree === 'structure' ? 'structure' : 'skeleton';

  const previous = await readPreviousRouteIndex(projectId, context?.snapshotId);

  const reading = readOverview(graph, index, {
    applicationKey: application,
    previous: previous.index,
    previousSnapshotId: previous.snapshotId,
    previousUnreadable: previous.unreadable,
    treeMode,
  });

  // The repository behind this project, where the connections could be read.
  // Without it a rerun has nothing to run, and the button says where to go.
  const connected: readonly ConnectedRepositorySummary[] =
    connections.status === 'OK' ? connections.data : [];
  const repository = connected.find((entry) => entry.projectId === projectId);
  // A second run while one is in flight would produce two snapshots of the
  // same commit and no extra information.
  const runInFlight = repository
    ? runPresentation(repository.latestRun?.state ?? 'NEVER_RUN').inProgress
    : false;

  const overviewPath = builderOnlyProjectPath(projectId);
  const routesPath = builderOnlyProjectPath(projectId, 'routes');
  const applicationKey = reading.selected
    ? (reading.selected.subjectId ?? reading.selected.name)
    : undefined;

  const routesLink = (
    filters: Parameters<typeof filtersHref>[1],
    view?: 'hierarchy' | 'table',
  ): string => filtersHref(routesPath, filters, { view, applicationKey, snapshot });

  const headline = HEADLINE_COUNTS.map((entry) => ({
    ...entry,
    category: reading.composition.find((category) => category.key === entry.key),
  })).filter(
    (entry): entry is typeof entry & { category: RouteCompositionCategory } =>
      entry.category !== undefined,
  );
  const otherKinds = reading.composition.filter(
    (category) => !HEADLINE_COUNTS.some((entry) => entry.key === category.key),
  );

  const fullyRead = reading.coverage.filter((domain) => domain.state === 'AVAILABLE').length;
  const repositoryName =
    context?.repository ?? repository?.fullName ?? context?.projectName ?? projectId;

  return (
    <div className="pc-page pc-bo-page pc-bo-overview">
      {scan === 'started' ? (
        <div className="pc-notice pc-notice--action" role="status">
          <div>
            <p className="pc-notice__title">A new scan has started</p>
            <p className="pc-notice__body">
              This page still shows the previous analysis. It will describe the new commit once the
              scan finishes.
            </p>
          </div>
        </div>
      ) : null}
      {scanError ? (
        <div className="pc-notice pc-notice--critical" role="alert">
          <div>
            <p className="pc-notice__title">The scan could not be started</p>
            <p className="pc-notice__body">
              Source Bearings refused the request. The repository page has the details and can retry it.
            </p>
            <p className="pc-notice__meta">{scanError}</p>
          </div>
        </div>
      ) : null}

      {/* ------------------------------------------------ what was scanned */}
      <section className="pc-bo-card pc-bo-scan" aria-labelledby="pc-bo-scan-title">
        <div className="pc-bo-scan__top">
          <div className="pc-bo-scan__identity">
            <span className="pc-bo-scan__folder">
              <Glyph name="folder" size={34} />
            </span>
            <div className="pc-bo-scan__names">
              <h1 className="pc-bo-scan__title" id="pc-bo-scan-title">
                {repositoryName}
              </h1>
              <p className="pc-bo-scan__when">
                {context?.lastExtractedAt ? (
                  <>
                    Scanned at{' '}
                    <time dateTime={context.lastExtractedAt}>
                      {readableTimestamp(context.lastExtractedAt)}
                    </time>
                  </>
                ) : (
                  'Scan time not recorded'
                )}
              </p>
            </div>
          </div>

          <div className="pc-bo-scan__actions">
            {repository ? (
              <form action={rerunScanAction}>
                <input type="hidden" name="projectId" value={projectId} />
                <input type="hidden" name="repositoryId" value={repository.repositoryId} />
                <input
                  type="hidden"
                  name="branch"
                  value={context?.branch ?? repository.defaultBranch ?? ''}
                />
                <button
                  type="submit"
                  className="pc-bo-action pc-bo-action--yellow"
                  disabled={runInFlight}
                  title={runInFlight ? 'A scan is already running.' : undefined}
                >
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M20 12a8 8 0 1 1-2.3-5.6" />
                    <path d="M20 4.5V9h-4.5" />
                  </svg>
                  {runInFlight ? 'Scan running…' : 'Rerun the scan'}
                </button>
              </form>
            ) : (
              <Link className="pc-bo-action pc-bo-action--yellow" href={repositoriesPath()}>
                Rerun the scan
              </Link>
            )}
            <Link className="pc-bo-action pc-bo-action--violet" href={repositoriesPath()}>
              Change the repo
            </Link>
          </div>
        </div>

        <RepositoryContext
          context={context}
          applications={reading.applications}
          selected={reading.selected}
          refreshHref={overviewHref(overviewPath, { application, snapshot, tree })}
          latestHref={overviewHref(overviewPath, { application, tree })}
        />

        <div className="pc-bo-scan__summary" aria-label="What Source Bearings read">
          {reading.summary.sentences.map((sentence, position) => (
            <p className="pc-summary__sentence" key={position}>
              {sentence.text}
            </p>
          ))}
          {reading.summary.limitations.length > 0 ? (
            <ul className="pc-summary__limitations" aria-label="What could not be established">
              {reading.summary.limitations.map((limitation) => (
                <li key={limitation}>{limitation}</li>
              ))}
            </ul>
          ) : null}
        </div>
      </section>

      {/* ------------------------------------------------ what it contains */}
      <section className="pc-bo-contains" aria-labelledby="pc-bo-contains-title">
        <h2 className="pc-visually-hidden" id="pc-bo-contains-title">
          What this application contains
        </h2>
        <ul className="pc-bo-stats" aria-label="What this application contains">
          {headline.map((entry) => (
            <StatTile
              key={entry.key}
              category={entry.category}
              glyph={entry.glyph}
              href={routesLink(
                entry.category.filters,
                entry.category.preferredView === 'HIERARCHY' ? 'hierarchy' : 'table',
              )}
            />
          ))}
        </ul>
        <ul className="pc-bo-kinds" aria-label="Other kinds of route">
          {otherKinds.map((category) => (
            <KindChip
              key={category.key}
              category={category}
              href={routesLink(
                category.filters,
                category.preferredView === 'HIERARCHY' ? 'hierarchy' : 'table',
              )}
            />
          ))}
        </ul>
      </section>

      <PinnedRoutes projectId={projectId} routesPath={routesPath} />

      {/* ------------------------------------------------ analysed coverage */}
      <section className="pc-bo-card pc-bo-coverage" aria-labelledby="pc-bo-coverage-title">
        <header className="pc-bo-card__head">
          <h2 className="pc-bo-card__title" id="pc-bo-coverage-title">
            Analyzed coverage
          </h2>
          <span className="pc-bo-card__meta">
            {fullyRead} of {reading.coverage.length} areas read in full · <GlossaryTerm term="COVERAGE" />
          </span>
        </header>

        <div className="pc-bo-coverage__body">
          <CoverageChart coverage={reading.coverage} />

          <ul className="pc-bo-coverage__list" aria-label="Analysis coverage">
            {reading.coverage.map((domain) => (
              <li className="pc-bo-coverage__row" key={domain.domain} data-state={domain.state}>
                <span className="pc-bo-coverage__label">{domain.label}</span>
                <span
                  className={[
                    'pc-coverage',
                    domain.state === 'AVAILABLE' ? 'pc-coverage--available' : '',
                    domain.state === 'PARTIAL' ? 'pc-coverage--partial' : '',
                    domain.state === 'UNAVAILABLE' ? 'pc-coverage--unavailable' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  {/* The word, not only the treatment. */}
                  {COVERAGE_WORD[domain.state]}
                </span>
                <span className="pc-bo-coverage__meaning">
                  {domain.meaning}
                  {domain.limitationCodes.length > 0 ? (
                    <span className="pc-bo-coverage__codes">
                      {' '}
                      {domain.limitationCodes.join(' · ')}
                    </span>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ------------------------------------------------ how it is organised */}
      <section className="pc-bo-card pc-bo-structure" aria-labelledby="pc-bo-structure-title">
        <header className="pc-bo-card__head">
          <h2 className="pc-bo-card__title" id="pc-bo-structure-title">
            How this application is organised
          </h2>
          <nav className="pc-bo-segment" aria-label="How much of the structure to show">
            <Link
              className="pc-bo-segment__option"
              href={overviewHref(overviewPath, { application, snapshot })}
              aria-current={treeMode === 'skeleton' ? 'true' : undefined}
            >
              Show skeleton
            </Link>
            <Link
              className="pc-bo-segment__option"
              href={overviewHref(overviewPath, { application, snapshot, tree: 'structure' })}
              aria-current={treeMode === 'structure' ? 'true' : undefined}
            >
              Show structure
            </Link>
          </nav>
        </header>

        {reading.preview.rows.length === 0 ? (
          <p className="pc-route-summary">
            {reading.routesLicensed
              ? 'Source Bearings read no routes for this commit, so there is no structure to preview.'
              : 'Route extraction did not cover this commit, so nothing here describes how this application is organised.'}
          </p>
        ) : (
          <ul className="pc-bo-tree" aria-label="The routing structure">
            {reading.preview.rows.map((row) => (
              <li
                className="pc-bo-tree__row"
                key={row.id}
                style={{ '--depth': Math.min(row.depth, 6) } as React.CSSProperties}
                data-kind={row.kind}
                data-depth={Math.min(row.depth, 6)}
              >
                <span className="pc-bo-tree__glyph">
                  <Glyph name={row.kind === 'ROUTE' ? 'page' : 'folder'} size={16} />
                </span>
                {row.kind === 'ROUTE' && row.subjectId ? (
                  <a
                    className="pc-bo-tree__label"
                    href={`${routesPath}?${new URLSearchParams({
                      route: row.subjectId,
                      ...(snapshot ? { snapshot } : {}),
                    }).toString()}`}
                  >
                    {row.label}
                  </a>
                ) : (
                  <span className="pc-bo-tree__label">{row.label}</span>
                )}
                {row.kind === 'ROUTE_GROUP' ? (
                  <GlossaryTerm term="ROUTE_GROUP">Route group · not in the URL</GlossaryTerm>
                ) : null}
                <span className="pc-bo-tree__rule" aria-hidden="true" />
                {row.kind === 'ROUTE' ? (
                  <code className="pc-bo-tree__path">{row.urlPath ?? row.path}</code>
                ) : (
                  <span className="pc-bo-tree__count">
                    {(row.routeCount ?? 0).toLocaleString()} routes beneath
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        <p className="pc-bo-card__foot">
          <span>
            {reading.routesLicensed
              ? reading.preview.truncated
                ? 'This is the top of the structure, not all of it.'
                : 'This is the top of the structure.'
              : ''}
          </span>
          <Link className="pc-bo-link" href={routesLink({}, 'hierarchy')}>
            Explore all routes →
          </Link>
        </p>
      </section>

      {/* ------------------------------------------------ for the reader who stays */}
      <div className="pc-bo-duo">
        <section className="pc-bo-card" aria-labelledby="pc-bo-next-title">
          <header className="pc-bo-card__head">
            <h2 className="pc-bo-card__title" id="pc-bo-next-title">
              What to look at next
            </h2>
          </header>
          {reading.nextSteps.length === 0 ? (
            <p className="pc-route-summary">
              Nothing here stands out as needing attention. Routes read from this commit:{' '}
              <CountValue count={coverage.count} countState={coverage.countState} unit="routes" />.
            </p>
          ) : (
            <ul className="pc-bo-list" aria-label="What to look at next">
              {reading.nextSteps.map((step) => (
                <li className="pc-bo-list__item" key={step.label}>
                  {step.categoryKey ? (
                    <Link
                      className="pc-bo-list__title"
                      href={routesLink(
                        reading.composition.find(
                          (category) => category.key === step.categoryKey,
                        )?.filters ?? {},
                        'table',
                      )}
                    >
                      {step.label}
                    </Link>
                  ) : (
                    <span className="pc-bo-list__title">{step.label}</span>
                  )}
                  <span className="pc-bo-list__why">{step.reason}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="pc-bo-card" aria-labelledby="pc-bo-start-title">
          <header className="pc-bo-card__head">
            <h2 className="pc-bo-card__title" id="pc-bo-start-title">
              Where to start
            </h2>
          </header>
          {reading.startingPoints.length === 0 ? (
            <p className="pc-route-summary">
              Source Bearings cannot suggest a starting point for this commit, because it could not read
              this application’s routes. That is a statement about the analysis, not about the
              application.
            </p>
          ) : (
            reading.startingPoints.map((group) => (
              <div className="pc-bo-start" key={group.category}>
                <h3 className="pc-bo-start__title">{group.label}</h3>
                <p className="pc-bo-start__explanation">{group.explanation}</p>
                <ul className="pc-bo-list" aria-label={group.label}>
                  {group.points.map((point) => (
                    <li className="pc-bo-list__item" key={point.subjectId}>
                      <span className="pc-bo-list__row">
                        <Link
                          className="pc-bo-list__title"
                          href={`${routesPath}?${new URLSearchParams({
                            route: point.subjectId,
                            ...(snapshot ? { snapshot } : {}),
                          }).toString()}`}
                        >
                          {point.label}
                        </Link>
                        <code className="pc-bo-list__path">{point.urlPath ?? point.path}</code>
                      </span>
                      <span className="pc-bo-list__why">{point.reason}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))
          )}
        </section>
      </div>

      <div className="pc-bo-duo">
        <section className="pc-bo-card" aria-labelledby="pc-bo-change-title">
          <header className="pc-bo-card__head">
            <h2 className="pc-bo-card__title" id="pc-bo-change-title">
              What changed since the last analysis
            </h2>
            {reading.change.previousSnapshotId ? (
              <span className="pc-bo-card__meta">
                Compared against {reading.change.previousSnapshotId}
              </span>
            ) : null}
          </header>
          {reading.change.comparable ? (
            <ul className="pc-bo-changes" aria-label="Changes since the previous snapshot">
              <ChangeFigure label="Routes added" value={reading.change.added} />
              <ChangeFigure label="Routes removed" value={reading.change.removed} />
              <ChangeFigure label="Routes whose file or place moved" value={reading.change.moved} />
              <ChangeFigure label="Layouts added" value={reading.change.layoutsAdded} />
              <ChangeFigure label="Layouts removed" value={reading.change.layoutsRemoved} />
              <ChangeFigure
                label="Change in unresolved destinations"
                value={reading.change.unresolvedDelta}
                signed
              />
            </ul>
          ) : (
            <p className="pc-route-summary">{reading.change.reason}</p>
          )}
        </section>

        {reading.applications.length > 1 ? (
          <section className="pc-bo-card" aria-labelledby="pc-bo-apps-title">
            <header className="pc-bo-card__head">
              <h2 className="pc-bo-card__title" id="pc-bo-apps-title">
                Applications in this repository
              </h2>
              <span className="pc-bo-card__meta">Each keeps its own route tree</span>
            </header>
            <ul className="pc-bo-list" aria-label="Applications">
              <li className="pc-bo-list__item">
                <Link
                  className="pc-bo-list__title"
                  href={overviewHref(overviewPath, { snapshot, tree })}
                  aria-current={applicationKey === undefined ? 'true' : undefined}
                >
                  All applications
                </Link>
                <span className="pc-bo-list__why">A repository summary. Route trees stay separate.</span>
              </li>
              {reading.applications.map((entry) => (
                <ApplicationRow
                  key={entry.subjectId ?? entry.name}
                  application={entry}
                  href={overviewHref(overviewPath, {
                    application: entry.subjectId ?? entry.name,
                    snapshot,
                    tree,
                  })}
                  selected={(entry.subjectId ?? entry.name) === applicationKey}
                />
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </div>
  );
}

function ApplicationRow({
  application,
  href,
  selected,
}: {
  application: RouteApplication;
  href: string;
  selected: boolean;
}): React.JSX.Element {
  return (
    <li className="pc-bo-list__item">
      <Link
        className="pc-bo-list__title"
        href={href}
        aria-current={selected ? 'true' : undefined}
      >
        {application.name}
        {selected ? <span className="pc-visually-hidden"> (selected)</span> : null}
      </Link>
      <span className="pc-bo-list__why">
        {application.framework ?? 'Framework not established'}
        {application.root ? ` · ${application.root}` : ' · root directory not recorded'} ·{' '}
        {application.routeCount.toLocaleString()} routes read
      </span>
    </li>
  );
}

/**
 * One headline count, with the reason it cannot be shown where that is the
 * answer. The link is on the number, because the number is what the reader
 * is looking at when the next question forms.
 */
function StatTile({
  category,
  glyph,
  href,
}: {
  category: RouteCompositionCategory;
  glyph: GlyphName;
  href: string;
}): React.JSX.Element {
  return (
    <li className="pc-bo-stat" data-known={category.count === null ? 'false' : 'true'}>
      <span className="pc-bo-stat__glyph">
        <Glyph name={glyph} size={26} />
      </span>
      <span className="pc-bo-stat__body">
        {category.count === null ? (
          <span className="pc-bo-stat__count">
            <CountValue count={null} countState={category.countState} />
          </span>
        ) : (
          <Link className="pc-bo-stat__count" href={href}>
            <CountValue count={category.count} countState={category.countState} />
            <span className="pc-visually-hidden"> — show these routes</span>
          </Link>
        )}
        <span className="pc-bo-stat__label">
          {category.term ? (
            <GlossaryTerm term={category.term}>{category.label}</GlossaryTerm>
          ) : (
            category.label
          )}
        </span>
        {category.countState !== 'KNOWN' && category.limitationCodes.length > 0 ? (
          <span className="pc-bo-stat__why">{category.limitationCodes.join(' · ')}</span>
        ) : null}
      </span>
    </li>
  );
}

/** A secondary count: the same honesty as a tile, in a quarter of the space. */
function KindChip({
  category,
  href,
}: {
  category: RouteCompositionCategory;
  href: string;
}): React.JSX.Element {
  return (
    <li className="pc-bo-kind" title={category.explanation}>
      <span className="pc-bo-kind__label">{category.label}</span>
      {category.count === null ? (
        <span className="pc-bo-kind__count">
          <CountValue count={null} countState={category.countState} />
        </span>
      ) : (
        <Link className="pc-bo-kind__count" href={href}>
          <CountValue count={category.count} countState={category.countState} />
          <span className="pc-visually-hidden"> — show these routes</span>
        </Link>
      )}
      {category.countState !== 'KNOWN' && category.limitationCodes.length > 0 ? (
        <span className="pc-bo-kind__why">{category.limitationCodes.join(' · ')}</span>
      ) : null}
    </li>
  );
}

/**
 * The nine areas as bars on an ordinal scale.
 *
 * The heights are three steps — read, partial, not analysed — not a
 * percentage, and the axis says so. The coverage record carries a state per
 * area and no fraction; a bar at 63% would be a number Source Bearings never measured.
 * The list beside it is the same information in words, and is what assistive
 * technology reads.
 */
function CoverageChart({
  coverage,
}: {
  coverage: readonly DomainCoverageReading[];
}): React.JSX.Element {
  return (
    <div className="pc-bo-chart" aria-hidden="true">
      <div className="pc-bo-chart__axis">
        <span>Read</span>
        <span>Partial</span>
        <span>None</span>
      </div>
      <div className="pc-bo-chart__plot">
        {coverage.map((domain) => (
          <div className="pc-bo-chart__col" key={domain.domain} title={`${domain.label}: ${COVERAGE_WORD[domain.state]}`}>
            <span className="pc-bo-chart__bar" data-state={domain.state} />
            <span className="pc-bo-chart__tick">{domain.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function ChangeFigure({
  label,
  value,
  signed = false,
}: {
  label: string;
  value: number;
  signed?: boolean;
}): React.JSX.Element {
  return (
    <li className="pc-bo-change">
      <span className="pc-count">
        {signed && value > 0 ? '+' : ''}
        {value.toLocaleString()}
      </span>
      <span className="pc-bo-change__label">{label}</span>
    </li>
  );
}

function overviewHref(
  basePath: string,
  parameters: { application?: string; snapshot?: string; tree?: string },
): string {
  const search = new URLSearchParams();
  if (parameters.application) search.append('app', parameters.application);
  if (parameters.snapshot) search.append('snapshot', parameters.snapshot);
  if (parameters.tree === 'structure') search.append('tree', 'structure');
  search.sort();
  const serialized = search.toString();
  return serialized ? `${basePath}?${serialized}` : basePath;
}
