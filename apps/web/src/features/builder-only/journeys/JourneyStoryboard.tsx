import * as React from 'react';
import type { JourneyRecord, StoryboardModel } from '@procli/analysis/builder-only/journeys';
import type { PageModelView } from '@procli/contracts';
import type { StepPreviewOutcome } from './api';

import { DerivationBadge } from '../components/DerivationBadge';
import {
  STORYBOARD_ZOOM_STEPS,
  journeyHref,
  zoomParameterValue,
  type JourneyQueryParameters,
} from './query';
import type { StoryboardZoom } from './query';
import { StepPreview } from './StepPreview';

/**
 * The journey as a picture, and the same journey as a list.
 *
 * Both are always rendered. The list is not a fallback behind a media query or
 * a screen-reader-only afterthought bolted on at the end — it is the same
 * data, produced by the same function, and a step that exists in one exists in
 * the other by construction. A reader on a phone, a reader at 200% zoom and a
 * reader with a screen reader all get the whole path.
 *
 * The layout is a grid the analysis computed, not a simulation this component
 * runs. Journeys are sequences; a force-directed layout would redraw the same
 * journey differently on every render and take the one property a reader came
 * for. Zoom and orientation are links rather than local state, so the view a
 * reader arranged is the view they can send somebody.
 *
 * The board reads left to right by default: numbered cards in a row, the
 * action that moves a person on written on the arrow between them, and the
 * alternatives the path does not take hanging beneath the card they leave
 * from. Choosing a card or an arrow opens that step in the inspector beside
 * the board. On a narrow screen the row becomes a column.
 *
 * Step cards draw a real reconstruction where there is one. Where there is
 * not, the card says so — an empty frame and a page that genuinely draws
 * nothing look identical, and only one of them would be true.
 */
export interface JourneyStoryboardProps {
  readonly journey: JourneyRecord;
  readonly storyboard: StoryboardModel;
  readonly pages: ReadonlyMap<string, PageModelView>;
  /** Each step's reconstruction outcome, so a missing preview says why. */
  readonly previews?: ReadonlyMap<string, StepPreviewOutcome>;
  readonly basePath: string;
  readonly parameters: JourneyQueryParameters;
  readonly zoom: StoryboardZoom;
  readonly selectedStepOrder?: number;
  /** Where a step card's screen link goes. */
  readonly routeHref: (routeSubjectId: string) => string;
  /**
   * How many evidenced controls each step's screen carries, by step order.
   * A step with none recorded is left out rather than given a zero.
   */
  readonly actionCounts?: ReadonlyMap<number, number>;
}

export function JourneyStoryboard(props: JourneyStoryboardProps): React.JSX.Element {
  const { journey, storyboard, pages, basePath, parameters, zoom, selectedStepOrder } = props;
  const horizontal = storyboard.orientation === 'HORIZONTAL';

  const edgesFrom = new Map<string, typeof storyboard.edges>();
  for (const edge of storyboard.edges) {
    const existing = edgesFrom.get(edge.fromNodeId);
    if (existing) edgesFrom.set(edge.fromNodeId, [...existing, edge]);
    else edgesFrom.set(edge.fromNodeId, [edge]);
  }

  const nodesById = new Map(storyboard.nodes.map((node) => [node.id, node]));
  const mainNodes = storyboard.nodes.filter((node) => node.column === 0);
  const stepHref = (order: number): string =>
    journeyHref(basePath, parameters, { step: String(order) });

  return (
    <section className="pc-rw-panel pc-jn-board" aria-labelledby="pc-jn-board-title">
      <header className="pc-rw-panel__bar">
        <h2 className="pc-rw-panel__bartitle" id="pc-jn-board-title">
          Storyboard
        </h2>
        <ul className="pc-rw-legend pc-jn-board__legend" aria-label="How the arrows are drawn">
          <li className="pc-rw-legend__item">
            <span className="pc-jn-legend__line" aria-hidden="true" /> Evidenced move
          </li>
          <li className="pc-rw-legend__item">
            <span className="pc-jn-legend__line pc-jn-legend__line--dashed" aria-hidden="true" />{' '}
            Needs a running application
          </li>
          <li className="pc-rw-legend__item">
            <span className="pc-jn-legend__line pc-jn-legend__line--branch" aria-hidden="true" />{' '}
            Alternative not taken
          </li>
        </ul>
      </header>

      <div className="pc-jn-board__canvas" data-orientation={storyboard.orientation}>
        <ol
          className="pc-storyboard"
          data-orientation={storyboard.orientation}
          data-zoom={zoom}
          aria-label={`Storyboard for ${journey.name}`}
        >
          {mainNodes.map((node) => {
            const step = journey.steps.find((entry) => entry.order === node.order)!;
            const page = step.routeSubjectId ? pages.get(step.routeSubjectId) : undefined;
            const outgoing = edgesFrom.get(node.id) ?? [];
            const branches = outgoing.filter((edge) => edge.branch);
            const forward = outgoing.find((edge) => !edge.branch);
            const arriving = storyboard.edges.find(
              (edge) => edge.toNodeId === node.id && !edge.branch,
            );
            const selected = selectedStepOrder === node.order;
            const actions = props.actionCounts?.get(node.order);

            return (
              <li className="pc-storyboard__step" key={node.id}>
                {arriving ? (
                  <p
                    className="pc-storyboard__connector"
                    data-runtime={arriving.runtimeRequired ? 'true' : undefined}
                    data-async={arriving.asynchronous ? 'true' : undefined}
                    data-selected={selected ? 'true' : undefined}
                  >
                    <a className="pc-storyboard__connector-label" href={stepHref(node.order)}>
                      {arriving.label}
                    </a>
                    <span className="pc-storyboard__connector-arrow" aria-hidden="true">
                      {horizontal ? '→' : '↓'}
                    </span>
                    {arriving.asynchronous ? (
                      <span className="pc-storyboard__badge" data-kind="async">
                        Hands off to background work
                      </span>
                    ) : null}
                    {arriving.runtimeRequired ? (
                      <span className="pc-storyboard__badge">Needs a running application</span>
                    ) : null}
                    {step.loopsToStepId ? (
                      <span className="pc-storyboard__badge" data-kind="loop">
                        Returns to a step this path has already visited. The loop is shown once
                        rather than repeated.
                      </span>
                    ) : null}
                  </p>
                ) : node.order > 1 ? (
                  // A declared order: somebody wrote the steps down and nothing
                  // in the source establishes the move. Drawn as a gap with
                  // words, never as an arrow the analysis did not find.
                  <p className="pc-storyboard__connector" data-declared="true">
                    <a className="pc-storyboard__connector-label" href={stepHref(node.order)}>
                      Next in the declaration
                    </a>
                    <span className="pc-storyboard__connector-arrow" aria-hidden="true">
                      {horizontal ? '→' : '↓'}
                    </span>
                    <span className="pc-storyboard__badge">No move evidenced in source</span>
                  </p>
                ) : null}

                <div className="pc-storyboard__column">
                  <article
                    className="pc-storyboard__card"
                    data-selected={selected ? 'true' : undefined}
                    data-derivation={node.derivation}
                    aria-labelledby={`${node.id}-title`}
                  >
                    <header className="pc-storyboard__card-header">
                      <span className="pc-storyboard__card-order">
                        <span className="pc-visually-hidden">Step </span>
                        {node.order}
                      </span>
                      <h3 className="pc-storyboard__card-title" id={`${node.id}-title`}>
                        {step.routeSubjectId ? (
                          <a href={props.routeHref(step.routeSubjectId)}>{node.title}</a>
                        ) : (
                          node.title
                        )}
                      </h3>
                    </header>

                    <div
                      className="pc-storyboard__preview"
                      data-zoom={zoom}
                      data-preview={previewState(step.routeSubjectId, page, props.previews)}
                    >
                      {page ? (
                        <>
                          <StepPreview model={page.model} />
                          {previewState(step.routeSubjectId, page, props.previews) === 'PARTIAL' ? (
                            <span className="pc-storyboard__preview-badge">Partial preview</span>
                          ) : null}
                        </>
                      ) : (
                        <p className="pc-storyboard__preview-absent">
                          {absentPreviewWords(step.routeSubjectId, props.previews)}
                        </p>
                      )}
                    </div>

                    <div className="pc-storyboard__card-body">
                      {node.subtitle ? (
                        <p className="pc-storyboard__card-route">
                          <code>{node.subtitle}</code>
                        </p>
                      ) : null}
                      {node.stateName ? (
                        <p className="pc-storyboard__card-state">State: {node.stateName}</p>
                      ) : null}
                    </div>

                    <footer className="pc-storyboard__card-footer">
                      <DerivationBadge derivation={node.derivation} />
                      {actions ? (
                        <span className="pc-storyboard__card-actions">
                          {actions} {actions === 1 ? 'action' : 'actions'}
                        </span>
                      ) : null}
                      <a
                        className="pc-storyboard__card-evidence"
                        href={stepHref(node.order)}
                        aria-current={selected ? 'step' : undefined}
                      >
                        Show the evidence
                        <span className="pc-visually-hidden"> for step {node.order}</span>
                      </a>
                    </footer>
                  </article>

                  {branches.length > 0 ? (
                    <ul
                      className="pc-storyboard__branches"
                      aria-label={`Alternatives at step ${node.order}`}
                    >
                      {branches.map((edge) => {
                        const target = edge.toNodeId ? nodesById.get(edge.toNodeId) : undefined;
                        return (
                          <li
                            className="pc-storyboard__branch"
                            key={edge.id}
                            data-outcome={edge.outcome}
                            data-runtime={edge.runtimeRequired ? 'true' : undefined}
                          >
                            <span className="pc-storyboard__branch-arrow" aria-hidden="true">
                              ↳
                            </span>
                            <a className="pc-storyboard__branch-label" href={stepHref(node.order)}>
                              {edge.label}
                            </a>
                            {target && !edge.label.includes(target.title) ? (
                              <span className="pc-storyboard__branch-target">{target.title}</span>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}

                  {!forward && node.order === mainNodes.length ? (
                    <p className="pc-storyboard__ending" data-ending={journey.ending}>
                      {journey.endingSummary}
                    </p>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}

/**
 * Layout and preview size, as two segmented controls.
 *
 * Links rather than buttons: each choice is a URL, so the arrangement a reader
 * made is one they can send, and the back button undoes it.
 */
export function StoryboardControls({
  basePath,
  parameters,
  orientation,
  zoom,
}: {
  basePath: string;
  parameters: JourneyQueryParameters;
  orientation: StoryboardModel['orientation'];
  zoom: StoryboardZoom;
}): React.JSX.Element {
  const option = (active: boolean) => ({
    className: 'pc-rw-segment__option',
    'data-active': active ? 'true' : undefined,
    'aria-current': active ? ('true' as const) : undefined,
  });

  return (
    <div className="pc-storyboard-controls">
      <div className="pc-rw-segment" role="group" aria-label="Layout">
        <span className="pc-rw-segment__label">Layout</span>
        <a
          {...option(orientation === 'HORIZONTAL')}
          href={journeyHref(basePath, parameters, { layout: undefined })}
        >
          Left to right
        </a>
        <a
          {...option(orientation === 'VERTICAL')}
          href={journeyHref(basePath, parameters, { layout: 'vertical' })}
        >
          Top to bottom
        </a>
      </div>

      <div
        className="pc-rw-segment"
        role="group"
        aria-label="Preview size"
      >
        <span className="pc-rw-segment__label">Zoom</span>
        {STORYBOARD_ZOOM_STEPS.map((step) => (
          <a
            {...option(zoom === step)}
            href={journeyHref(basePath, parameters, { zoom: zoomParameterValue(step) })}
            key={step}
          >
            {step}%
            <span className="pc-visually-hidden"> preview size</span>
          </a>
        ))}
        <a
          {...option(zoom === 'FIT')}
          href={journeyHref(basePath, parameters, { zoom: zoomParameterValue('FIT') })}
        >
          Fit to view
          <span className="pc-visually-hidden">
            {' '}
            — size each step card to the height of the window
          </span>
        </a>
      </div>
    </div>
  );
}

/**
 * The whole journey in words.
 *
 * The steps first, laid out inline as the sentence a reader would say, then
 * every line of the text alternative behind "View as list" — the same lines
 * the analysis wrote for the picture, including each branch, boundary and
 * recorded limitation, never a summary of them.
 */
export function JourneyInWords({
  journey,
  storyboard,
}: {
  journey: JourneyRecord;
  storyboard: StoryboardModel;
}): React.JSX.Element {
  return (
    <section className="pc-rw-panel pc-jn-words" aria-labelledby="pc-jn-words-title">
      <header className="pc-rw-panel__bar">
        <h2 className="pc-rw-panel__bartitle" id="pc-jn-words-title">
          Journey in plain English
        </h2>
      </header>
      <div className="pc-jn-words__body">
        <ol className="pc-jn-words__steps">
          {journey.steps.map((step) => (
            <li className="pc-jn-words__step" key={step.id}>
              <span className="pc-jn-words__order" aria-hidden="true">
                {step.order}
              </span>
              <span className="pc-jn-words__text">
                {step.arrivedBy ? (
                  <>
                    {step.arrivedBy.label}
                    <span aria-hidden="true"> → </span>
                    <span className="pc-visually-hidden">, arriving at </span>
                  </>
                ) : step.order === 1 ? (
                  <span className="pc-jn-words__start">Begins at </span>
                ) : (
                  // Declared order, no evidenced move between the two.
                  <span className="pc-jn-words__start">Then </span>
                )}
                <strong>{step.screenName}</strong>
              </span>
            </li>
          ))}
        </ol>

        <details className="pc-storyboard__text">
          <summary className="pc-storyboard__text-summary">
            View as list ({storyboard.textAlternative.length} lines)
          </summary>
          <ol className="pc-storyboard__text-list">
            {storyboard.textAlternative.map((line, position) => (
              <li className="pc-storyboard__text-line" key={`${position}-${line.slice(0, 24)}`}>
                {line}
              </li>
            ))}
          </ol>
        </details>
      </div>
    </section>
  );
}

type PreviewState = 'AVAILABLE' | 'PARTIAL' | 'PENDING' | 'NOT_RECONSTRUCTABLE' | 'FAILED' | 'UNKNOWN';

function previewState(
  routeSubjectId: string | undefined,
  page: PageModelView | undefined,
  previews: ReadonlyMap<string, StepPreviewOutcome> | undefined,
): PreviewState {
  const outcome = routeSubjectId ? previews?.get(routeSubjectId) : undefined;
  if (page) return outcome?.kind === 'OUTCOME' && outcome.result.status === 'PARTIAL' ? 'PARTIAL' : 'AVAILABLE';
  if (!outcome) return 'UNKNOWN';
  if (outcome.kind === 'REQUEST_FAILED') return 'FAILED';
  switch (outcome.result.reason) {
    case 'EXTRACTION_DEFERRED':
    case 'NOT_ATTEMPTED':
    case 'SNAPSHOT_MISSING':
      return 'PENDING';
    case 'EXTRACTION_FAILED':
      return 'FAILED';
    default:
      return 'NOT_RECONSTRUCTABLE';
  }
}

/**
 * A thumbnail's words for a missing preview: short, because the inspector
 * holds the reason in full.
 */
function absentPreviewWords(
  routeSubjectId: string | undefined,
  previews: ReadonlyMap<string, StepPreviewOutcome> | undefined,
): string {
  switch (previewState(routeSubjectId, undefined, previews)) {
    case 'PENDING':
      return 'Preview pending — a further pass over this commit builds it.';
    case 'FAILED':
      return 'Preview unavailable — it could not be built or loaded.';
    case 'NOT_RECONSTRUCTABLE':
      return 'Preview unavailable for this screen.';
    default:
      return 'No page was reconstructed for this screen, so no preview is drawn. This is not a screen that draws nothing.';
  }
}
