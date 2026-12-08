import * as React from 'react';
import { Card, CardBody, CardHeader, CountValue, EmptyState } from '@procli/ui';

/**
 * The states that are not a list of routes.
 *
 * They live together because the failure they guard against is a resemblance:
 * "no routes found" and "routes were not analysed" are one blank space on
 * screen and opposite facts, and so are "your filters match nothing" and "this
 * application has nothing". Keeping the wording side by side is what stops one
 * drifting into the other's territory.
 *
 * Every one of them says what is true, why, and what the reader can do next.
 * None of them renders an empty list or a zero.
 */

/** Route extraction did not run for this commit. */
export function RouteExtractionUnavailable({
  headline,
  limitationCodes,
}: {
  headline: string;
  limitationCodes: readonly string[];
}): React.JSX.Element {
  return (
    <Card>
      <CardHeader
        title="Route extraction is unavailable for this commit"
        description="Nothing on this page describes how many entry points this application has, or which ones exist."
      />
      <CardBody>
        <p className="pc-route-summary">
          Routes found: <CountValue count={null} countState="UNAVAILABLE" />
        </p>
        <p className="pc-route-summary">{headline}</p>
        <p className="pc-route-summary">
          A list is not shown, rather than shown empty. An empty list and an application with no
          entry points are indistinguishable on screen, and only one of them would be true here.
        </p>
        {limitationCodes.length > 0 ? (
          <p className="pc-notice__meta">{limitationCodes.join(' · ')}</p>
        ) : null}
      </CardBody>
    </Card>
  );
}

/**
 * Extraction ran and found nothing.
 *
 * A different sentence from "extraction did not run", and the difference is
 * the whole point of having both. A partial run is a third sentence again: it
 * found nothing *so far*, which is not a finding about the commit.
 */
export function NoRoutesDetected({
  coverageState,
}: {
  coverageState: 'AVAILABLE' | 'PARTIAL';
}): React.JSX.Element {
  const complete = coverageState === 'AVAILABLE';

  return (
    <Card>
      <CardHeader
        title={
          complete
            ? 'This commit has no routes Source Bearings could read'
            : 'No routes read yet, and the reading is incomplete'
        }
        description={
          complete
            ? 'Route extraction ran and found no entry points. That is a statement about this commit, not about Source Bearings.'
            : 'Route extraction covered only part of this commit and has found no entry points in what it read. What is missing is missing, not absent.'
        }
      />
      <CardBody>
        <EmptyState
          title={complete ? 'No routes in this commit' : 'Nothing read yet'}
          description={
            complete
              ? 'Nothing here suggests the application is broken — an application can legitimately have no routes at this commit.'
              : 'The application may well have routes in the part that was not read.'
          }
          caution={
            complete
              ? undefined
              : 'Treat the absence below as unread rather than as zero.'
          }
        />
      </CardBody>
    </Card>
  );
}

/** Nothing matched the filters, which is a fact about the filters. */
export function NoMatches({
  searched,
  clearHref,
}: {
  searched: boolean;
  clearHref: string;
}): React.JSX.Element {
  return (
    <div className="pc-empty pc-empty--inline">
      <p className="pc-empty__title">
        {searched ? 'Nothing matches that search' : 'Nothing matches these filters'}
      </p>
      <p className="pc-empty__description">
        That is a statement about {searched ? 'the words searched for' : 'the filters'}, not about
        the application. Every route Source Bearings read is still there.
      </p>
      <p className="pc-empty__actions">
        <a className="pc-route-filters__link" href={clearHref}>
          Clear all filters
        </a>
      </p>
    </div>
  );
}

/** A selected route that is not in this snapshot. */
export function RouteNotInSnapshot({
  subjectId,
  clearHref,
}: {
  subjectId: string;
  clearHref: string;
}): React.JSX.Element {
  return (
    <Card>
      <CardHeader
        title="That route is not in this snapshot"
        description="The link names a route this analysis does not contain. It may have been removed since, it may belong to another snapshot, or it may name something that is not a route at all."
      />
      <CardBody>
        <p className="pc-route-summary">
          Nothing is drawn for it, rather than an empty panel — an empty panel would read as a
          route that contains nothing.
        </p>
        <p className="pc-notice__meta">{subjectId}</p>
        <p className="pc-empty__actions">
          <a className="pc-route-filters__link" href={clearHref}>
            Back to the routes Source Bearings did read
          </a>
        </p>
      </CardBody>
    </Card>
  );
}

/** The snapshot on screen is older than the repository. */
export function StaleSnapshotNotice({
  latestHref,
}: {
  latestHref: string;
}): React.JSX.Element {
  return (
    <div className="pc-notice pc-notice--warning" role="status">
      <div>
        <p className="pc-notice__title">The repository has changed since this analysis</p>
        <p className="pc-notice__body">
          Everything below describes the analysed commit. Newer code is not represented here, so a
          route added since will be missing and that absence is not a finding.
        </p>
      </div>
      <div className="pc-notice__actions">
        <a className="pc-route-filters__link" href={latestHref}>
          Read the newest analysis
        </a>
      </div>
    </div>
  );
}
