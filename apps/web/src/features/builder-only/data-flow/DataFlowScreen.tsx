import * as React from 'react';
import type { DataFlowDto } from '@procli/contracts';
import { ErrorState } from '@procli/ui';

import { readBuilderOnlyContext } from '../api/project-api';
import { ScreenHeader } from '../components/ScreenHeader';
import { builderOnlyDestination, builderOnlyProjectPath } from '../navigation';
import { readDataFlow, readDataFlowCatalogue, readDataFlowTrace } from './api';
import { DataFlowGlossary } from './DataFlowGlossary';
import { DataFlowOverview } from './DataFlowOverview';
import { FieldMappingTable } from './FieldMappingTable';
import { FlowCatalogue } from './FlowCatalogue';
import { FlowContextBar } from './FlowContextBar';
import { FlowExplorer, FlowToolbar } from './FlowExplorer';
import { StepInspector, StepInspectorIdle } from './StepInspector';
import { dataFlowHref, parseDataFlowQuery, toApiSearch, type DataFlowQueryParameters } from './query';

/**
 * The Data Flow destination.
 *
 * Two arrangements of one page. With nothing open it is a catalogue: what was
 * found, then every traced flow as a row. With a flow open it is a workspace:
 * the flow drawn as a swim-lane in the middle, its field mapping beneath, and
 * the selected step explained in a panel on the right that stays in view while
 * the picture scrolls. The order is the order a reader arrives with the
 * questions — how much of this can I trust, which flow do I want, what does it
 * do, what happened to my field, and why do you believe that.
 *
 * Every state this page can be in is a real state with its own words. The one
 * it must never enter is an empty catalogue over an application nobody traced
 * — an empty list and an application where nothing happens to a value render
 * identically, and only one of them would be true.
 *
 * So the page asks coverage first. An unavailable data-flow domain gets a
 * notice and no catalogue at all, rather than a catalogue with nothing in it.
 * A partial one gets the catalogue with the caveat above it. Everything below
 * that point is bounded and says what bounded it.
 *
 * One flow is fetched at a time, and only when a reader has opened one.
 * Fetching a flow per catalogue row would be one request per starting point in
 * the application to draw a list nobody has opened.
 */
export async function DataFlowScreen({
  projectId,
  snapshot,
  query,
}: {
  projectId: string;
  snapshot?: string;
  query?: DataFlowQueryParameters;
}): Promise<React.JSX.Element> {
  const destination = builderOnlyDestination('data-flow');
  const parameters = query ?? {};
  const basePath = builderOnlyProjectPath(projectId, destination.segment);
  const parsed = parseDataFlowQuery(parameters);

  const [catalogue, contextResult] = await Promise.all([
    readDataFlowCatalogue(projectId, {
      snapshot,
      search: toApiSearch(parsed),
    }),
    readBuilderOnlyContext(projectId, { snapshot }),
  ]);

  const context = contextResult.status === 'OK' ? contextResult.data : undefined;
  const pageHeader = <ScreenHeader title={destination.label} description={destination.purpose} />;

  if (catalogue.status !== 'OK' || !catalogue.data) {
    return (
      <div className="pc-page pc-rw pc-df">
        {pageHeader}
        <ErrorState
          code={catalogue.status !== 'OK' ? catalogue.code : 'RESOURCE_NOT_FOUND'}
          message={
            catalogue.status !== 'OK'
              ? catalogue.message
              : 'The data-flow analysis for this project could not be read.'
          }
          correlationId={catalogue.status !== 'OK' ? catalogue.correlationId : undefined}
          actions={
            <a className="pc-rw-button" href={dataFlowHref(basePath, parameters, {})}>
              Try again
            </a>
          }
        />
      </div>
    );
  }

  const model = catalogue.data;
  const coverage = model.coverage[0] ?? {
    domain: 'DATA_FLOW' as const,
    state: 'UNAVAILABLE' as const,
    limitationCodes: [],
  };

  const contextBar = (application?: string): React.JSX.Element => (
    <FlowContextBar
      context={context}
      application={application}
      refreshHref={dataFlowHref(basePath, parameters, {})}
      latestHref={dataFlowHref(basePath, parameters, { snapshot: undefined })}
    />
  );

  if (coverage.state === 'UNAVAILABLE') {
    return (
      <div className="pc-page pc-rw pc-df">
        {pageHeader}
        {contextBar()}
        <DataFlowOverview overview={model.overview} coverage={coverage} />
        <section className="pc-rw-panel pc-df-unavailable" aria-labelledby="pc-df-unavailable-title">
          <header className="pc-rw-panel__head">
            <h2 className="pc-rw-panel__title" id="pc-df-unavailable-title">
              Data flow is not analysed for this commit
            </h2>
            <p className="pc-df-unavailable__lede">
              Nothing on this page describes where a value in this application comes from or goes
              to.
            </p>
          </header>
          <div className="pc-df-unavailable__body">
            <p className="pc-flow-empty">
              A catalogue is not shown, rather than shown empty. An empty catalogue and an
              application where nothing happens to a value are indistinguishable on screen, and
              only one of them would be true here.
            </p>
            <p className="pc-flow-empty">
              {model.snapshotId === undefined
                ? 'No commit has been analysed for this project yet, so there is nothing to follow a value through.'
                : 'This commit was analysed, and data-flow tracing produced nothing for it. The limitation codes above name the reason.'}
            </p>
          </div>
        </section>
        <DataFlowGlossary />
      </div>
    );
  }

  // The way back from a flow keeps everything the catalogue was showing —
  // search, filters, page, the thing the reader arrived from — and drops only
  // what belongs to the open flow.
  const catalogueHref = dataFlowHref(basePath, parameters, {
    flow: undefined,
    step: undefined,
    group: undefined,
    view: undefined,
    zoom: undefined,
  });

  /* -------------------------------------------------------- one flow open */

  if (parsed.flowId !== undefined) {
    const open = await readDataFlow(projectId, parsed.flowId, { snapshot });
    const openFlow = open.status === 'OK' ? open.data : undefined;

    if (!openFlow) {
      return (
        <div className="pc-page pc-rw pc-df">
          <ScreenHeader
            back={{ href: catalogueHref, label: 'All flows' }}
            title={destination.label}
            description={destination.purpose}
          />
          {contextBar()}
          <CoverageBanner coverage={coverage} />
          <section className="pc-rw-panel pc-df-missing" aria-labelledby="pc-df-missing-title">
            <header className="pc-rw-panel__head">
              <h2 className="pc-rw-panel__title" id="pc-df-missing-title">
                That flow is not in this commit
              </h2>
            </header>
            <div className="pc-df-unavailable__body">
              <p className="pc-flow-empty">
                The link names a flow this snapshot does not hold. It may belong to another commit,
                or to a starting point this run did not reach.
              </p>
              <a className="pc-rw-button" href={catalogueHref}>
                Show every flow
              </a>
            </div>
          </section>
        </div>
      );
    }

    const flow = openFlow.flow;

    return (
      <div className="pc-page pc-rw pc-df pc-df--open">
        <ScreenHeader
          back={{ href: catalogueHref, label: 'All flows' }}
          title={
            <>
              <span className="pc-df-title__name">{flow.name}</span>{' '}
              <span className="pc-flow-state pc-df-title__state" data-state={flow.completeness}>
                {flow.completeness === 'COMPLETE' ? <span aria-hidden="true">✓ </span> : null}
                {COMPLETENESS_WORDS[flow.completeness]}
              </span>
            </>
          }
          description={flowSummary(flow)}
        />
        {contextBar(flow.applicationName)}
        <CoverageBanner coverage={coverage} />
        <FlowToolbar flow={flow} query={parsed} parameters={parameters} basePath={basePath} />
        <div className="pc-rw-layout pc-df-layout">
          <div className="pc-rw-stack">
            <FlowExplorer flow={flow} query={parsed} parameters={parameters} basePath={basePath} />
            <FieldMappingTable flow={flow} />
          </div>
          {parsed.stepId ? (
            <StepInspector
              view={openFlow}
              stepId={parsed.stepId}
              parameters={parameters}
              basePath={basePath}
              repository={context?.repository}
              routeHref={(routeSubjectId) =>
                `${builderOnlyProjectPath(projectId, 'routes')}?route=${encodeURIComponent(routeSubjectId)}`
              }
            />
          ) : (
            <StepInspectorIdle stepCount={flow.steps.length} />
          )}
        </div>
        <DataFlowGlossary />
      </div>
    );
  }

  /* ------------------------------------------------------- the catalogue */

  // A reader who arrived from a page element, a journey step or a graph node
  // asked about one subject, not about the whole application. The catalogue
  // narrows to the flows that name it — and says so, because a narrowed list
  // that looked like the full one would read as an application with three
  // flows in it.
  const trace =
    parsed.subjectId === undefined
      ? undefined
      : await readDataFlowTrace(projectId, parsed.subjectId, parsed.direction, { snapshot });

  const tracedRows = trace?.status === 'OK' ? trace.data.rows : undefined;

  return (
    <div className="pc-page pc-rw pc-df">
      {pageHeader}
      {contextBar()}

      <DataFlowOverview overview={model.overview} coverage={coverage} />

      {parsed.subjectId !== undefined ? (
        <section className="pc-rw-panel pc-df-trace" aria-labelledby="pc-df-trace-title">
          <header className="pc-rw-panel__bar">
            <h2 className="pc-rw-panel__bartitle" id="pc-df-trace-title">
              {parsed.direction === 'UPSTREAM'
                ? 'Where this value comes from'
                : 'Where this data goes'}
            </h2>
            <div className="pc-rw-segment" role="group" aria-label="Direction">
              <span className="pc-rw-segment__label">Direction</span>
              <a
                className="pc-rw-segment__option pc-df-segment__word"
                href={dataFlowHref(basePath, parameters, { direction: undefined })}
                aria-current={parsed.direction === 'DOWNSTREAM' ? 'true' : undefined}
              >
                Downstream
              </a>
              <a
                className="pc-rw-segment__option pc-df-segment__word"
                href={dataFlowHref(basePath, parameters, { direction: 'UPSTREAM' })}
                aria-current={parsed.direction === 'UPSTREAM' ? 'true' : undefined}
              >
                Upstream
              </a>
            </div>
          </header>
          <div className="pc-df-trace__body">
            <p className="pc-df-trace__lede">
              Narrowed to the flows that name the thing you came from. The counts above still
              describe the whole application.
            </p>
            {tracedRows === undefined ? (
              <p className="pc-flow-empty">
                The flows for that item could not be read for this commit.
              </p>
            ) : tracedRows.length === 0 ? (
              <p className="pc-flow-empty">
                No traced flow names this. That is a statement about what was traced, not a
                statement that nothing in the application uses it.
              </p>
            ) : (
              <ul className="pc-flow-traced">
                {tracedRows.map((row) => (
                  <li key={row.flowId}>
                    <a href={dataFlowHref(basePath, parameters, { flow: row.flowId })}>
                      {row.name}
                    </a>
                    <span className="pc-flow-traced__meta">
                      {' '}
                      — {row.startLabel} → {row.terminalLabel}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <a
              className="pc-rw-link"
              href={dataFlowHref(basePath, parameters, { subject: undefined, direction: undefined })}
            >
              Show every flow in this application
            </a>
          </div>
        </section>
      ) : null}

      <FlowCatalogue
        rows={model.rows}
        facets={model.facets}
        total={model.total}
        query={parsed}
        parameters={parameters}
        basePath={basePath}
      />

      <DataFlowGlossary />
    </div>
  );
}

/** The completeness of one open flow, said as a verdict on the trace. */
const COMPLETENESS_WORDS: Readonly<Record<string, string>> = {
  COMPLETE: 'Complete trace',
  PARTIAL: 'Partial trace',
  UNRESOLVED: 'No end point',
};

/**
 * The one line under an open flow's name.
 *
 * Counts read off the flow that was served, so each is a fact about this
 * trace. The evidence count is left out when nothing was recorded or shown,
 * rather than printed as a zero a reader would take as "no proof".
 */
function flowSummary(flow: DataFlowDto): string {
  const evidence = flow.steps.reduce((total, step) => total + step.evidence.length, 0);
  const fields = flow.values.filter((value) => value.kind === 'FIELD').length;

  return [
    `${String(flow.steps.length)} ${flow.steps.length === 1 ? 'step' : 'steps'}`,
    `${String(fields)} ${fields === 1 ? 'field' : 'fields'} tracked`,
    evidence > 0 ? `${String(evidence)} evidence ${evidence === 1 ? 'link' : 'links'}` : undefined,
    flow.routePattern,
  ]
    .filter(Boolean)
    .join(' · ');
}

/**
 * The coverage caveat, where there is one.
 *
 * The catalogue carries the full reading with its figures. An open flow needs
 * only the warning, and only when tracing was partial — complete coverage is
 * the ordinary case and stays quiet.
 */
function CoverageBanner({
  coverage,
}: {
  coverage: { state: string; limitationCodes: readonly string[] };
}): React.JSX.Element | null {
  if (coverage.state === 'AVAILABLE') return null;

  return (
    <div className="pc-notice pc-notice--warning" role="status">
      <div>
        <p className="pc-notice__title">Data flow was traced in part for this commit</p>
        <p className="pc-notice__body">
          Some starting points were not reached. What is missing is missing, not absent.
        </p>
        {coverage.limitationCodes.length > 0 ? (
          <p className="pc-notice__meta">{coverage.limitationCodes.join(' · ')}</p>
        ) : null}
      </div>
    </div>
  );
}
