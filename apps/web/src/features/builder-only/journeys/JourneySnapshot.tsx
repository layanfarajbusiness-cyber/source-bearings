import * as React from 'react';
import type { SystemContext } from '@procli/contracts';

import { toBuilderOnlyAnalysisState } from '../api/analysis-state';

/**
 * Which commit these journeys describe, and whether it can be trusted yet.
 *
 * Every path on this page is a path through one commit of one repository at
 * one moment. A reader who does not know which commit cannot tell a journey
 * that is missing from one that was added yesterday, and the difference
 * decides whether they go looking for a bug.
 *
 * Two of the three readings are the ones this destination was missing
 * outright. An analysis that is still running renders as an application with
 * fewer paths than it has; a snapshot the repository has moved past renders as
 * an application that still works the way it did last week. Both look exactly
 * like a finished, current answer, which is why neither may be left to
 * silence.
 *
 * The three readings come from `toBuilderOnlyAnalysisState`, which is the one
 * place the model's eight freshness states are collapsed. A second collapse
 * here would be a second chance to read `BUILDING` as available.
 */
export function JourneySnapshot({
  context,
  refreshHref,
  latestHref,
}: {
  context?: SystemContext;
  /** Read this page again against the same snapshot. */
  refreshHref: string;
  /** Drop the pinned snapshot and read the newest analysis. */
  latestHref?: string;
}): React.JSX.Element {
  // One compact row, the same strip Routes opens with: the facts, a status
  // dot whose reason is spelled out whenever it is anything but "read", and a
  // way to look again.
  if (!context) {
    return (
      <section className="pc-context-bar pc-journey-snapshot" aria-label="What was analysed">
        <div className="pc-context-bar__status pc-notice pc-notice--warning" role="status">
          <span className="pc-notice__title">Snapshot details unavailable</span>{' '}
          <span className="pc-notice__body">
            Source Bearings could not read which commit these journeys describe, so nothing here can be
            pinned to one. The paths below still come from an analysis; which one is not
            established.
          </span>
        </div>
        <p className="pc-context-bar__actions">
          <a className="pc-route-filters__link" href={refreshHref}>
            Check again
          </a>
        </p>
      </section>
    );
  }

  const analysis = toBuilderOnlyAnalysisState(context.modelState);

  return (
    <section className="pc-context-bar pc-journey-snapshot" aria-label="What was analysed">
      <dl className="pc-context-bar__list">
        <Fact label="Repository" value={context.repository ?? context.projectName} />
        <Fact label="Branch" value={context.branch} />
        <Fact label="Commit" value={context.commitSha} mono />
        <Fact label="Snapshot" value={context.snapshotId} mono />
        <Fact label="Analysed at" value={context.lastExtractedAt} />
      </dl>

      <div
        className={[
          'pc-context-bar__status',
          'pc-notice',
          analysis.state === 'UNAVAILABLE' ? 'pc-notice--critical' : '',
          analysis.state === 'BUILDING' ? 'pc-notice--warning' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        data-state={analysis.state}
        role="status"
      >
        <span className="pc-notice__title">
          {analysis.state === 'AVAILABLE'
            ? 'Analysis read'
            : analysis.state === 'BUILDING'
              ? 'Journey analysis is still running'
              : 'No analysis yet'}
        </span>{' '}
        <span className="pc-notice__body">{analysis.reason}</span>
      </div>

      <p className="pc-context-bar__actions">
        <a className="pc-route-filters__link" href={refreshHref}>
          Check again
        </a>
        {context.newerCommitAvailable && latestHref ? (
          <a className="pc-route-filters__link" href={latestHref}>
            The repository has moved on — read the newest analysis
          </a>
        ) : null}
      </p>
    </section>
  );
}

function Fact({
  label,
  value,
  mono,
}: {
  label: string;
  value?: string;
  mono?: boolean;
}): React.JSX.Element {
  return (
    <div className="pc-context-bar__fact">
      <dt className="pc-context-bar__label">{label}</dt>
      <dd
        className={
          mono ? 'pc-context-bar__value pc-context-bar__value--mono' : 'pc-context-bar__value'
        }
      >
        {value ?? <span className="pc-context-bar__missing">Not recorded</span>}
      </dd>
    </div>
  );
}
