import * as React from 'react';
import {
  buildJourneyIndex,
  buildStoryboard,
  discoverJourneys,
  findPaths,
  journeyActors,
  journeyApplications,
  journeyOverview,
  lookupScreen,
  screenStateOptions,
  screenSuggestions,
  selectJourneyWindow,
  toDeclaredJourneyRecords,
} from '@procli/analysis/builder-only/journeys';
import type { JourneyRecord } from '@procli/analysis/builder-only/journeys';
import { ErrorState } from '@procli/ui';

import { readBuilderOnlyContext } from '../api/project-api';
import { readLimitation } from '../inspector';
import { builderOnlyDestination, builderOnlyProjectPath } from '../navigation';
import { ScreenHeader } from '../components/ScreenHeader';
import { readBuilderOnlyExperience, readStepReconstructions } from './api';
import { CompletenessBadge, SOURCE_WORDS } from './CompletenessBadge';
import { JourneyCatalogue, JourneyToolbar } from './JourneyCatalogue';
import { JourneyOverview } from './JourneyOverview';
import { JourneySnapshot } from './JourneySnapshot';
import { JourneyInWords, JourneyStoryboard, StoryboardControls } from './JourneyStoryboard';
import { PathExplorer } from './PathExplorer';
import { SavedPathView } from './SavedPathView';
import { StepInspector, StepInspectorIdle } from './StepInspector';
import { journeyHref, parseJourneyQuery, type JourneyQueryParameters } from './query';

/**
 * The Journeys destination.
 *
 * Every state this page can be in is a real state with its own words. The one
 * it must never enter is an empty catalogue over an application nobody
 * analysed — an empty list and an application with no paths through it render
 * identically, and only one of them would be true.
 *
 * So the page asks coverage first. An unavailable journey domain gets a notice
 * and no catalogue at all, rather than a catalogue with nothing in it. A
 * partial one gets the catalogue with the caveat above it. Everything below
 * that point is bounded and says what bounded it.
 *
 * Page reconstructions are fetched only for the steps of the journey a reader
 * has open. Fetching one per catalogue row would mean a request per screen in
 * the application to draw a list nobody has opened.
 *
 * The page has two arrangements, both in the Routes frame — a plain title,
 * the one-row strip saying what was analysed, then the work with a panel on
 * the right. With nothing open it is the catalogue: the figures as a row of
 * tiles, one toolbar, the list, and the path explorer beside it. With a
 * journey open the catalogue steps aside for its storyboard, the selected
 * step's inspector on the right, and the journey in words beneath; a back
 * link returns to the list with its search and filters as they were.
 */
export async function JourneysScreen({
  projectId,
  snapshot,
  query,
}: {
  projectId: string;
  snapshot?: string;
  query?: JourneyQueryParameters;
}): Promise<React.JSX.Element> {
  const destination = builderOnlyDestination('journeys');
  const parameters = query ?? {};
  const basePath = builderOnlyProjectPath(projectId, destination.segment);
  const parsed = parseJourneyQuery(parameters);

  // Read beside the model rather than after it. Which commit these journeys
  // describe, and whether its analysis has finished, is the caveat every
  // claim below rests on — including the claim that there is nothing to
  // show, which is the one a reader is most likely to take for an answer.
  const [experienceResult, contextResult] = await Promise.all([
    readBuilderOnlyExperience(projectId, { snapshot }),
    readBuilderOnlyContext(projectId, { snapshot }),
  ]);

  const commit = contextResult.status === 'OK' ? contextResult.data : undefined;
  const snapshotBand = (
    <JourneySnapshot
      context={commit}
      refreshHref={journeyHref(basePath, parameters, {})}
      latestHref={snapshot ? basePath : undefined}
    />
  );

  if (experienceResult.status !== 'OK' || !experienceResult.data) {
    return (
      <div className="pc-page pc-rw pc-jn">
        <ScreenHeader title={destination.label} description={destination.purpose} />
        {snapshotBand}
        <ErrorState
          code={experienceResult.status !== 'OK' ? experienceResult.code : 'RESOURCE_NOT_FOUND'}
          message={
            experienceResult.status !== 'OK'
              ? experienceResult.message
              : 'The journey analysis for this project could not be read.'
          }
          correlationId={
            experienceResult.status !== 'OK' ? experienceResult.correlationId : undefined
          }
        />
      </div>
    );
  }

  const model = experienceResult.data;
  const index = buildJourneyIndex(model);
  const discovery = discoverJourneys(index);
  const declared = toDeclaredJourneyRecords(index);

  // What the reader typed, turned into screens. Resolved here rather than in
  // the component so the same answer decides both what the search runs
  // against and what the form says it used: a search reported against a
  // screen the reader did not choose is a true sentence about the wrong pair.
  const from = lookupScreen(index, parsed.explorer.from);
  const to = lookupScreen(index, parsed.explorer.to);

  const explorer =
    from.screenId && to.screenId
      ? findPaths(index, {
          fromScreenId: from.screenId,
          fromStateId: parsed.explorer.fromStateId,
          toScreenId: to.screenId,
          toStateId: parsed.explorer.toStateId,
        })
      : undefined;

  const journeys: JourneyRecord[] = [
    ...(explorer?.paths ?? []),
    ...declared,
    ...discovery.journeys,
  ];

  const overview = journeyOverview(model, discovery.journeys, discovery.truncated);

  if (overview.state === 'UNAVAILABLE') {
    return (
      <div className="pc-page pc-rw pc-jn">
        <ScreenHeader title={destination.label} description={destination.purpose} />
        {snapshotBand}
        <JourneyOverview overview={overview} />
        <section className="pc-rw-panel pc-jn-unavailable" aria-labelledby="pc-jn-unavailable">
          <header className="pc-rw-panel__bar">
            <h2 className="pc-rw-panel__bartitle" id="pc-jn-unavailable">
              Journey analysis is unavailable for this commit
            </h2>
          </header>
          <div className="pc-jn-unavailable__body">
            <p className="pc-journey-unavailable">
              Nothing on this page describes how a person moves through this application, or how
              many paths it has.
            </p>
            <p className="pc-journey-unavailable">
              A catalogue is not shown, rather than shown empty. An empty catalogue and an
              application with no paths through it are indistinguishable on screen, and only one of
              them would be true here.
            </p>
            <p className="pc-journey-unavailable">
              {model.screens.length === 0
                ? 'No screens were extracted for this commit, so there is nothing for a path to run between.'
                : model.interactions.length === 0
                  ? 'Screens were extracted and no interaction on any of them was evidenced, so no movement between them could be traced.'
                  : 'The domains journeys rest on are not complete for this commit.'}
            </p>
          </div>
        </section>
      </div>
    );
  }

  const view = selectJourneyWindow(journeys, parsed.request);
  const openJourney = parsed.journeyId
    ? journeys.find((journey) => journey.id === parsed.journeyId)
    : undefined;

  const { pages, outcomes: previewOutcomes } = openJourney
    ? await readStepReconstructions(
        projectId,
        openJourney.steps
          .map((step) => step.routeSubjectId)
          .filter((routeSubjectId): routeSubjectId is string => routeSubjectId !== undefined),
        { snapshot },
      )
    : { pages: new Map(), outcomes: new Map() };

  const selectedStep = openJourney
    ? openJourney.steps.find((step) => step.order === parsed.stepOrder)
    : undefined;

  const declaredNote =
    declared.length === 0 ? (
      <p className="pc-journey-note">
        No journey has been declared for this project. Every path in this catalogue was traced
        from source, and nothing here states what any of them was meant to achieve.
      </p>
    ) : null;

  /* ------------------------------------------------------ one journey open */

  if (openJourney) {
    const storyboard = buildStoryboard(openJourney, {
      orientation: parsed.orientation,
      // The text alternative is the whole journey for a reader who cannot
      // see the diagram, so it is the last place a limitation should arrive
      // as a code. The sentences live beside the inspector; the analysis is
      // handed the reading, not the table.
      phraseLimitation: (code) => readLimitation(code).sentence,
    });

    // Every move the storyboard draws — the ones the path takes and the
    // alternatives it declines — each one read from source.
    const actionsTraced =
      openJourney.steps.filter((step) => step.arrivedBy).length +
      openJourney.steps.reduce((total, step) => total + step.branches.length, 0);

    return (
      <div className="pc-page pc-rw pc-jn pc-jn--open">
        <ScreenHeader
          back={{
            href: journeyHref(basePath, parameters, { journey: undefined, step: undefined }),
            label: 'Back to journeys',
          }}
          title={
            <>
              {openJourney.name}{' '}
              <CompletenessBadge completeness={openJourney.completeness} />
            </>
          }
          description={[
            plural(openJourney.stepCount, 'screen'),
            plural(openJourney.branchCount, 'branch', 'branches'),
            // A declared journey has no traced moves by construction; its
            // source word below says so, where "0 actions" would read as
            // an analysis that found nothing.
            actionsTraced > 0 ? `${plural(actionsTraced, 'action')} traced` : undefined,
            SOURCE_WORDS[openJourney.source],
          ]
            .filter(Boolean)
            .join(' · ')}
          aside={
            <StoryboardControls
              basePath={basePath}
              parameters={parameters}
              orientation={storyboard.orientation}
              zoom={parsed.zoom}
            />
          }
        />

        {snapshotBand}

        {overview.state === 'PARTIAL' ? <JourneyOverview overview={overview} /> : null}

        {parsed.stepOrder && !selectedStep ? (
          <div className="pc-notice pc-notice--warning" role="status">
            <div>
              <p className="pc-notice__title">That step is not in this journey any more</p>
              <p className="pc-notice__body">
                The link names a step number this path does not reach in the analysed commit. The
                storyboard below is the path as it stands now.
              </p>
            </div>
          </div>
        ) : null}

        <div className="pc-rw-layout pc-jn-layout" data-view="storyboard">
          <JourneyStoryboard
            journey={openJourney}
            storyboard={storyboard}
            pages={pages}
            previews={previewOutcomes}
            basePath={basePath}
            parameters={parameters}
            zoom={parsed.zoom}
            selectedStepOrder={parsed.stepOrder}
            actionCounts={actionCounts(model, openJourney)}
            routeHref={(routeSubjectId) =>
              `${builderOnlyProjectPath(projectId, 'routes')}?route=${encodeURIComponent(routeSubjectId)}`
            }
          />
          {selectedStep ? (
            <StepInspector
              journey={openJourney}
              step={selectedStep}
              model={model}
              page={
                selectedStep.routeSubjectId ? pages.get(selectedStep.routeSubjectId) : undefined
              }
              repository={commit?.repository}
              commitSha={commit?.commitSha}
              closeHref={journeyHref(basePath, parameters, { step: undefined })}
            />
          ) : (
            <StepInspectorIdle stepCount={openJourney.stepCount} />
          )}
        </div>

        <JourneyInWords journey={openJourney} storyboard={storyboard} />

        <SavedPathView
          basePath={basePath}
          parameters={parameters}
          saved={parsed.saved}
          tracedName={openJourney.name}
        />
      </div>
    );
  }

  /* ------------------------------------------------------- the catalogue */

  return (
    <div className="pc-page pc-rw pc-jn">
      <ScreenHeader title={destination.label} description={destination.purpose} />

      {snapshotBand}

      <JourneyOverview overview={overview} />

      {parsed.journeyId ? (
        <div className="pc-notice pc-notice--warning" role="status">
          <div>
            <p className="pc-notice__title">That journey is not in this snapshot</p>
            <p className="pc-notice__body">
              The link you followed names a journey this commit does not contain. It may have been
              traced from an earlier analysis, or the screens it ran between have changed. The
              catalogue below is what this commit has.
            </p>
          </div>
        </div>
      ) : null}

      <JourneyToolbar
        basePath={basePath}
        parameters={parameters}
        searchText={parsed.searchText}
        actors={journeyActors(journeys)}
        applications={journeyApplications(index)}
      />

      <div className="pc-rw-layout pc-jn-layout" data-view="catalogue">
        <JourneyCatalogue
          basePath={basePath}
          parameters={parameters}
          view={view}
          footnote={declaredNote}
        />

        <div className="pc-rw-stack pc-jn-side">
          <PathExplorer
            basePath={basePath}
            parameters={parameters}
            suggestions={screenSuggestions(index)}
            from={from}
            to={to}
            fromStates={screenStateOptions(index, from.screenId)}
            toStates={screenStateOptions(index, to.screenId)}
            selection={{
              fromStateId: parsed.explorer.fromStateId,
              toStateId: parsed.explorer.toStateId,
            }}
            result={explorer}
            suggestedEntryScreenIds={model.entryPoints.map((entry) => entry.screenId)}
          />

          {explorer ? (
            <SavedPathView basePath={basePath} parameters={parameters} saved={parsed.saved} />
          ) : null}
        </div>
      </div>
    </div>
  );
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

/**
 * How many evidenced controls each step's screen carries, in the state the
 * step shows it in.
 *
 * Read from the interactions the model already holds rather than guessed from
 * the page. A step with none recorded is left out of the map, so a card says
 * nothing rather than "0 actions" — which would read as a screen with nothing
 * on it, when it may only be a screen nothing was read from.
 */
function actionCounts(
  model: { interactions: readonly { screenId: string; requiredStateId?: string }[] },
  journey: JourneyRecord,
): Map<number, number> {
  const counts = new Map<number, number>();
  for (const step of journey.steps) {
    if (!step.screenId) continue;
    const count = model.interactions.filter(
      (interaction) =>
        interaction.screenId === step.screenId &&
        (!interaction.requiredStateId || interaction.requiredStateId === step.stateId),
    ).length;
    if (count > 0) counts.set(step.order, count);
  }
  return counts;
}
