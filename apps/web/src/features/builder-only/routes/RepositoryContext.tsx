import * as React from 'react';
import type { SystemContext } from '@procli/contracts';
import type { RouteApplication } from '@procli/analysis/builder-only/routes';

import { toBuilderOnlyAnalysisState } from '../api/analysis-state';
import { readableTimestamp } from '../components/format';
import { GlossaryTerm } from './GlossaryTerm';

/**
 * What was analysed, before anything is said about it.
 *
 * Everything on these screens describes one commit of one repository at one
 * moment. A reader who does not know which commit cannot tell a missing route
 * from a route added yesterday, and the difference decides whether they go
 * looking for a bug.
 *
 * Nothing is filled in when it is unknown. A branch name Source Bearings does not have
 * is shown as not recorded rather than as `main`, because a plausible default
 * is indistinguishable from a fact and this is the bar every claim below it
 * rests on.
 */
export function RepositoryContext({
  context,
  applications,
  selected,
  refreshHref,
  latestHref,
}: {
  context: SystemContext | undefined;
  applications: readonly RouteApplication[];
  selected?: RouteApplication;
  /** Re-read this page against the same snapshot. */
  refreshHref: string;
  /** Drop the pinned snapshot and read the newest analysis. */
  latestHref?: string;
}): React.JSX.Element {
  const analysis = context ? toBuilderOnlyAnalysisState(context.modelState) : undefined;

  // With no application selected this is a statement about the repository, so
  // it may only be made where every application agrees. Showing the first
  // one's framework would report a mixed repository as though it were uniform.
  const frameworks = [
    ...new Set(
      applications
        .map((application) => application.framework)
        .filter((entry): entry is string => entry !== undefined),
    ),
  ].sort();

  const everyApplicationHasOne =
    applications.length > 0 && applications.every((application) => application.framework);

  // A selected application answers for itself. Falling through to the
  // repository aggregate would label an application that matched no
  // convention with a framework another application uses.
  const framework = selected
    ? selected.framework
    : (frameworks.length === 0
      ? undefined
      : everyApplicationHasOne
        ? frameworks.join(' · ')
          : // Some applications matched a convention and some did not. Naming
            // only the ones that did would report the repository as uniform.
            `${frameworks.join(' · ')} — not established for every application`);

  return (
    <section className="pc-context-bar" aria-label="What was analysed">
      <dl className="pc-context-bar__list">
        <Fact label="Repository" value={context?.repository ?? context?.projectName} />
        <Fact
          label="Application"
          value={
            selected
              ? `${selected.name}${selected.root ? ` · ${selected.root}` : ''}`
              : applications.length > 1
                ? `All ${applications.length} applications`
                : applications[0]?.name
          }
        />
        <Fact label="Branch" value={context?.branch} />
        <Fact label="Commit" value={context?.commitSha} mono />
        <Fact label="Snapshot" value={context?.snapshotId} mono />
        <Fact
          label="Analysed at"
          value={context?.lastExtractedAt ? readableTimestamp(context.lastExtractedAt) : undefined}
        />
        <Fact
          label="Framework"
          value={framework}
          missing="No routing convention Source Bearings reads was found"
        />
      </dl>

      {analysis ? (
        // A container rather than a paragraph: the glossary disclosure inside
        // it is block content, and a paragraph cannot hold it.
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
        {context?.newerCommitAvailable && latestHref ? (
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
  missing = 'Not recorded',
}: {
  label: string;
  value?: string;
  mono?: boolean;
  missing?: string;
}): React.JSX.Element {
  return (
    <div className="pc-context-bar__fact">
      <dt className="pc-context-bar__label">{label}</dt>
      <dd className={mono ? 'pc-context-bar__value pc-context-bar__value--mono' : 'pc-context-bar__value'}>
        {value ?? <span className="pc-context-bar__missing">{missing}</span>}
      </dd>
    </div>
  );
}
