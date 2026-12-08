import * as React from 'react';
import type { SystemContext } from '@procli/contracts';

import { toBuilderOnlyAnalysisState } from '../api/analysis-state';
import { GlossaryTerm } from '../routes/GlossaryTerm';

/**
 * What was analysed, before anything is said about it.
 *
 * Every flow on this page describes one commit of one repository. A reader
 * who does not know which commit cannot tell a flow that is missing from a
 * flow added yesterday — so the repository, the branch, the commit, the
 * snapshot and when it was read sit in one quiet row above the work.
 *
 * The same row the Routes screen opens with, drawn from the same context read,
 * minus the framework fact: which routing convention matched is a statement
 * about routes, and on this page it would read as one about data flow.
 *
 * Nothing is filled in when it is unknown. A branch Source Bearings does not have is
 * shown as not recorded rather than as `main`, because a plausible default is
 * indistinguishable from a fact.
 */
export function FlowContextBar({
  context,
  application,
  refreshHref,
  latestHref,
}: {
  context: SystemContext | undefined;
  /** The application the flows on screen belong to, where that is one. */
  application?: string;
  /** Re-read this page against the same snapshot. */
  refreshHref: string;
  /** Drop the pinned snapshot and read the newest analysis. */
  latestHref: string;
}): React.JSX.Element {
  const analysis = context ? toBuilderOnlyAnalysisState(context.modelState) : undefined;

  return (
    <section className="pc-context-bar" aria-label="What was analysed">
      <dl className="pc-context-bar__list">
        <Fact label="Repository" value={context?.repository ?? context?.projectName} />
        {application ? <Fact label="Application" value={application} /> : null}
        <Fact label="Branch" value={context?.branch} />
        <Fact label="Commit" value={context?.commitSha} mono />
        <Fact label="Snapshot" value={context?.snapshotId} mono />
        <Fact label="Analysed at" value={context?.lastExtractedAt} />
      </dl>

      {analysis ? (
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
                ? 'Analysis still running'
                : 'No analysis yet'}
          </span>{' '}
          <span className="pc-notice__body">{analysis.reason}</span>{' '}
          <GlossaryTerm term="SNAPSHOT" />
        </div>
      ) : (
        <div className="pc-context-bar__status pc-notice pc-notice--warning" role="status">
          <span className="pc-notice__title">Snapshot details unavailable</span>{' '}
          <span className="pc-notice__body">
            Source Bearings could not read which commit this analysis describes, so nothing here can be
            pinned to one. What is shown below still comes from an analysis; which one is not
            established.
          </span>
        </div>
      )}

      <p className="pc-context-bar__actions">
        <a className="pc-route-filters__link" href={refreshHref}>
          Check again
        </a>
        {context?.newerCommitAvailable ? (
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
        title={value}
      >
        {value ?? <span className="pc-context-bar__missing">Not recorded</span>}
      </dd>
    </div>
  );
}
