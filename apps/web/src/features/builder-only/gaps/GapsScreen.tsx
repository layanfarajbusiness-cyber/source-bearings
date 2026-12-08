import * as React from 'react';
import { ErrorState } from '@procli/ui';

import { builderOnlyDestination, builderOnlyProjectPath } from '../navigation';
import { ScreenHeader } from '../components/ScreenHeader';
import { readDuplication, readGapFinding, readGapsCatalogue, readReconciliation } from './api';
import { annotateGapFindingAction } from './actions';
import { DuplicationComparison } from './DuplicationComparison';
import { FindingCatalogue, FindingFilters } from './FindingCatalogue';
import { FindingDetail, FindingDetailIdle, FindingMissing } from './FindingDetail';
import { AnalysisStrip, CoverageBanners, GapsSummary, SnapshotComparison } from './GapsSummary';
import { LimitationsPanel } from './LimitationsPanel';
import { ReconciliationTable } from './ReconciliationTable';
import { gapHref, parseGapQuery, toApiSearch, type GapQueryParameters } from './query';

/**
 * The Gaps destination.
 *
 * One arrangement, the same one Routes uses: a plain title with the snapshot
 * comparison beside it, four counts, a one-line account of what was analysed,
 * then the tabs, the filters, and the work — the causes on the left and the
 * open finding on the right. The order is the order a reader arrives with the
 * questions: how much of this can I trust, what is actually broken, do the
 * front and back ends agree, is anything duplicated, and what did you not
 * look at.
 *
 * The section this page must never render is an empty catalogue over a commit
 * nothing analysed. An empty list and an application with nothing wrong with
 * it are identical on screen, and only one of them would be true. So the page
 * asks whether the analysis ran before it shows anything: a commit with no gap
 * analysis gets a notice and no catalogue at all.
 *
 * The sections after the summary are tabs rather than a single scroll,
 * because they answer different questions and a reader arrives with one of
 * them. Each is a link, so the whole view lives in the URL and a link to a
 * finding with its reconciliation table open is a link somebody else opens and
 * sees the same thing.
 */
const DESCRIPTION = 'Evidence-backed problems, possible concerns, and analysis limits.';

/**
 * The tabs, each an address.
 *
 * "Broken experiences" is the catalogue narrowed to that one kind of finding
 * rather than a section of its own: it is the question most readers arrive
 * with, and answering it with the same list and the same detail panel keeps
 * one way of reading a finding rather than two.
 */
const SECTION_TABS = [
  { key: 'OVERVIEW', section: undefined, category: undefined, label: 'Overview' },
  {
    key: 'BROKEN_EXPERIENCE',
    section: undefined,
    category: 'BROKEN_EXPERIENCE',
    label: 'Broken experiences',
  },
  {
    key: 'RECONCILIATION',
    section: 'RECONCILIATION',
    category: undefined,
    label: 'Frontend ↔ Backend',
  },
  { key: 'DUPLICATION', section: 'DUPLICATION', category: undefined, label: 'Duplication' },
  { key: 'LIMITATIONS', section: 'LIMITATIONS', category: undefined, label: 'Analysis limits' },
] as const;

export async function GapsScreen({
  projectId,
  snapshot,
  query,
  canAnnotate = true,
}: {
  projectId: string;
  snapshot?: string;
  query?: GapQueryParameters;
  /**
   * Whether to offer the note form.
   *
   * A courtesy rather than a control: the server refuses an annotation from a
   * reader who may not write one whatever this says. Hiding a form somebody
   * cannot send is kinder than letting them fill it in and be refused.
   */
  canAnnotate?: boolean;
}): Promise<React.JSX.Element> {
  const destination = builderOnlyDestination('gaps');
  const parameters = query ?? {};
  const basePath = builderOnlyProjectPath(projectId, destination.segment);
  const parsed = parseGapQuery(parameters);

  const catalogue = await readGapsCatalogue(projectId, {
    snapshot,
    search: toApiSearch(parsed),
  });

  if (catalogue.status !== 'OK' || !catalogue.data) {
    return (
      <div className="pc-page pc-rw pc-gaps">
        <ScreenHeader title={destination.label} description={DESCRIPTION} />
        <ErrorState
          code={catalogue.status !== 'OK' ? catalogue.code : 'RESOURCE_NOT_FOUND'}
          message={
            catalogue.status !== 'OK'
              ? catalogue.message
              : 'The diagnostic analysis for this project could not be read.'
          }
          correlationId={catalogue.status !== 'OK' ? catalogue.correlationId : undefined}
          actions={
            <a className="pc-rw-button" href={gapHref(basePath, parameters, {})}>
              Try again
            </a>
          }
        />
      </div>
    );
  }

  const model = catalogue.data;
  const analysed = model.snapshotId !== undefined && model.total >= 0 && model.coverage.length > 0;

  const notRun = model.limitationCodes.includes('GAP_ANALYSIS_NOT_RUN_FOR_THIS_SNAPSHOT');

  if (!analysed || notRun) {
    return (
      <div className="pc-page pc-rw pc-gaps">
        <ScreenHeader title={destination.label} description={DESCRIPTION} />
        <section className="pc-rw-panel pc-gaps-section" aria-labelledby="pc-gaps-not-run">
          <div className="pc-rw-panel__bar">
            <h2 className="pc-rw-panel__bartitle" id="pc-gaps-not-run">
              This commit has not been analysed for gaps
            </h2>
            <p className="pc-gaps-section__description">
              Nothing on this page describes what is broken, mismatched or duplicated in this
              application.
            </p>
          </div>
          <div className="pc-gaps-section__body">
            <p className="pc-gap-empty">
              A catalogue is not shown, rather than shown empty. An empty catalogue and an
              application with nothing wrong with it are indistinguishable on screen, and only one
              of them would be true here.
            </p>
            <p className="pc-gap-empty">
              {model.snapshotId === undefined
                ? 'No commit has been analysed for this project yet.'
                : 'This commit was analysed, and the diagnostic pass produced nothing for it.'}
            </p>
          </div>
        </section>
      </div>
    );
  }

  const open =
    parsed.findingFingerprint === undefined
      ? undefined
      : await readGapFinding(projectId, parsed.findingFingerprint, { snapshot });

  const openFinding = open?.status === 'OK' ? open.data : undefined;

  // The window travels with these reads. Without it the server's default cut
  // in at twenty-five and there was no way to ask for the rest — a bounded
  // list with no pager is a list that ends where the bound is, and says so
  // nowhere.
  const window = new URLSearchParams();
  if (parsed.offset > 0) window.set('offset', String(parsed.offset));
  if (parsed.limit !== 25) window.set('limit', String(parsed.limit));
  const windowSearch = window.toString();

  const reconciliation =
    parsed.section === 'RECONCILIATION'
      ? await readReconciliation(projectId, { snapshot, search: windowSearch })
      : undefined;

  const duplication =
    parsed.section === 'DUPLICATION'
      ? await readDuplication(projectId, { snapshot, search: windowSearch })
      : undefined;

  const routeHref = (routeSubjectId: string): string =>
    `${builderOnlyProjectPath(projectId, 'routes')}?route=${encodeURIComponent(routeSubjectId)}`;

  /**
   * What a route is called, from the impacts the catalogue already carries.
   *
   * A subject id is an identity, not a name, and a link labelled `sub_922b54f3`
   * tells a reader nothing about where it goes. The catalogue's own impacts
   * carry the human name for every route a finding reaches, so this reads it
   * from there rather than fetching the route list a second time.
   */
  const routeNames = new Map(
    model.groups
      .flatMap((group) => [group.primary, ...group.supporting])
      .flatMap((finding) => finding.impacts)
      .filter((impact) => impact.kind === 'ROUTE')
      .map((impact) => [impact.id, impact.humanName]),
  );
  // The duplication response carries the names of the routes on it, because
  // reuse is shown and never filed and so reaches no finding's impact list.
  for (const [routeSubjectId, humanName] of Object.entries(
    duplication?.status === 'OK' ? (duplication.data.routeNames ?? {}) : {},
  )) {
    if (!routeNames.has(routeSubjectId)) routeNames.set(routeSubjectId, humanName);
  }

  // Never the id. A subject id printed where a name belongs reads to somebody
  // looking at their own application as a page they have never heard of.
  const routeNameOf = (routeSubjectId: string): string =>
    routeNames.get(routeSubjectId) ?? 'a route in this comparison';
  const journeyHref = (journeyId: string): string =>
    `${builderOnlyProjectPath(projectId, 'journeys')}?path=${encodeURIComponent(journeyId)}`;
  const flowHref = (flowId: string): string =>
    `${builderOnlyProjectPath(projectId, 'data-flow')}?flow=${encodeURIComponent(flowId)}`;
  const pageHref = (routeSubjectId: string, nodeId?: string): string =>
    `${builderOnlyProjectPath(projectId, 'routes')}?route=${encodeURIComponent(routeSubjectId)}${
      nodeId ? `&node=${encodeURIComponent(nodeId)}` : ''
    }`;
  const dataFlowHref = (flowId: string, stepId?: string): string =>
    `${flowHref(flowId)}${stepId ? `&step=${encodeURIComponent(stepId)}` : ''}`;

  const onlyBrokenExperiences =
    parsed.categories.length === 1 && parsed.categories[0] === 'BROKEN_EXPERIENCE';
  const activeTab =
    parsed.section !== 'BROKEN'
      ? parsed.section
      : onlyBrokenExperiences
        ? 'BROKEN_EXPERIENCE'
        : 'OVERVIEW';

  const tabs = (
    <nav className="pc-view-tabs pc-gap-tabs" aria-label="Sections of this page">
      <ul className="pc-view-tabs__list">
        {SECTION_TABS.map((tab) => (
          <li key={tab.key}>
            <a
              className={[
                'pc-view-tabs__tab',
                activeTab === tab.key ? 'pc-view-tabs__tab--active' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              data-active={activeTab === tab.key ? 'true' : 'false'}
              aria-current={activeTab === tab.key ? 'page' : undefined}
              href={gapHref(basePath, parameters, {
                section: tab.section,
                // Only the two catalogue tabs touch the kind filter; the others
                // leave it as the reader set it for when they come back.
                ...(tab.key === 'OVERVIEW' && onlyBrokenExperiences
                  ? { category: undefined }
                  : tab.key === 'BROKEN_EXPERIENCE'
                    ? { category: tab.category }
                    : {}),
                // The open finding belongs to the catalogue. Carrying it into
                // the duplication tab would open a detail panel for something
                // the reader is no longer looking at.
                finding: undefined,
                offset: undefined,
              })}
            >
              {tab.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );

  let work: React.ReactNode;

  if (parsed.section === 'BROKEN') {
    const closeHref = gapHref(basePath, parameters, { finding: undefined });
    const detail = openFinding ? (
      <FindingDetail
        projectId={projectId}
        snapshot={snapshot}
        view={openFinding}
        links={{ routeHref, journeyHref, flowHref, pageHref }}
        canAnnotate={canAnnotate}
        annotateAction={annotateGapFindingAction}
        dataFlowHref={dataFlowHref}
        routesHref={routeHref}
        closeHref={closeHref}
      />
    ) : parsed.findingFingerprint !== undefined ? (
      <FindingMissing clearHref={closeHref} />
    ) : (
      <FindingDetailIdle total={model.total} />
    );

    work = (
      <>
        <FindingFilters
          groups={model.groups}
          facets={model.facets}
          query={parsed}
          parameters={parameters}
          basePath={basePath}
        />
        <div
          className="pc-gaps-layout"
          data-selected={parsed.findingFingerprint !== undefined ? 'true' : 'false'}
        >
          <FindingCatalogue
            groups={model.groups}
            total={model.total}
            query={parsed}
            parameters={parameters}
            basePath={basePath}
          />
          {detail}
        </div>
      </>
    );
  } else if (parsed.section === 'RECONCILIATION') {
    work =
      reconciliation?.status === 'OK' && reconciliation.data ? (
        <ReconciliationTable
          records={reconciliation.data.records}
          total={reconciliation.data.total}
          offset={reconciliation.data.offset}
          limit={reconciliation.data.limit}
          pageHref={(offset) => gapHref(basePath, parameters, { offset: String(offset) })}
          dataFlowHref={dataFlowHref}
        />
      ) : (
        <Unreadable
          title="The reconciliation could not be read for this commit"
          body="Nothing is shown rather than an empty table, because an empty table and an application whose halves agree perfectly look the same."
        />
      );
  } else if (parsed.section === 'DUPLICATION') {
    work =
      duplication?.status === 'OK' && duplication.data ? (
        <DuplicationComparison
          candidates={duplication.data.candidates}
          total={duplication.data.total}
          offset={duplication.data.offset}
          limit={duplication.data.limit}
          pageHref={(offset) => gapHref(basePath, parameters, { offset: String(offset) })}
          routesHref={routeHref}
          routeNameOf={routeNameOf}
        />
      ) : (
        <Unreadable
          title="The duplication comparison could not be read for this commit"
          body="Nothing is shown rather than an empty list, because an empty list and an application with nothing duplicated look the same."
        />
      );
  } else {
    work = <LimitationsPanel response={model} />;
  }

  return (
    <div className="pc-page pc-rw pc-gaps">
      <ScreenHeader
        title={destination.label}
        description={DESCRIPTION}
        aside={
          <SnapshotComparison summary={model.summary} parameters={parameters} basePath={basePath} />
        }
      />
      <GapsSummary
        summary={model.summary}
        query={parsed}
        parameters={parameters}
        basePath={basePath}
      />
      <AnalysisStrip
        summary={model.summary}
        coverage={model.coverage}
        commitSha={model.commitSha}
        truncated={model.truncated}
        limitsHref={gapHref(basePath, parameters, {
          section: 'LIMITATIONS',
          finding: undefined,
          offset: undefined,
        })}
      />
      <CoverageBanners coverage={model.coverage} truncated={model.truncated} />
      {tabs}
      {work}
    </div>
  );
}

/** A section whose read failed, said plainly instead of drawn empty. */
function Unreadable({ title, body }: { title: string; body: string }): React.JSX.Element {
  return (
    <section className="pc-rw-panel pc-gaps-section" aria-labelledby="pc-gaps-unreadable">
      <div className="pc-rw-panel__bar">
        <h2 className="pc-rw-panel__bartitle" id="pc-gaps-unreadable">
          {title}
        </h2>
      </div>
      <div className="pc-gaps-section__body">
        <p className="pc-gap-empty">{body}</p>
      </div>
    </section>
  );
}
