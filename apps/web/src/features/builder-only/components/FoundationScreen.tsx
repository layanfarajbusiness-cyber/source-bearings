import * as React from 'react';
import type { ModelState } from '@procli/contracts';
import { Card, CardBody, CardHeader, ErrorState, HeroHeader } from '@procli/ui';

import { readBuilderOnlyContext } from '../api/project-api';
import { toBuilderOnlyAnalysisState } from '../api/analysis-state';
import { builderOnlyDestination, type BuilderOnlyDestinationKey } from '../navigation';

/**
 * What a Builder Only destination shows before its workstream lands.
 *
 * The tempting thing to put here is an empty version of the real page — an
 * empty route table, an empty journey list — on the grounds that it will fill
 * in later. That is the one thing this screen must not do. An empty route
 * table and a repository with no routes render identically, and a reader has
 * no way to tell which they are looking at. The empty state is a claim, and
 * at this point it is a false one.
 *
 * So each destination says three things instead: what it will answer, what
 * state the underlying analysis is in, and that this particular surface has
 * not been built yet. No counts at all — not zero, not "none found" — because
 * a count is exactly the claim that cannot be made honestly here.
 */
export async function FoundationScreen({
  projectId,
  destinationKey,
  snapshot,
}: {
  projectId: string;
  destinationKey: BuilderOnlyDestinationKey;
  snapshot?: string;
}): Promise<React.JSX.Element> {
  const destination = builderOnlyDestination(destinationKey);
  const context = await readBuilderOnlyContext(projectId, { snapshot });

  return (
    <div className="pc-page">
      <HeroHeader title={destination.label} description={destination.purpose} />

      {context.status === 'UNAVAILABLE' ? (
        <ErrorState
          code={context.code}
          message={context.message}
          correlationId={context.correlationId}
        />
      ) : (
        <AnalysisNotice
          modelState={context.data.modelState}
          explanation={context.data.modelStateExplanation}
          commitSha={context.data.commitSha}
        />
      )}

      <Card>
        <CardHeader
          title={`${destination.label} is not built yet`}
          description="This destination has a place in the workspace and no analysis behind it. Nothing here describes your application."
        />
        <CardBody>
          <div className="pc-destination">
            <p className="pc-destination__purpose">{destination.purpose}</p>
            <p className="pc-destination__purpose">
              Until the analysis that answers it ships, this page shows no findings — rather than
              showing none found, which would be a claim Source Bearings cannot support.
            </p>
          </div>
        </CardBody>
      </Card>
    </div>
  );
}

/**
 * The state of the analysis behind every destination.
 *
 * Three states with a sentence each, never a percentage: completeness read as
 * a number invites someone to treat 94% as "nearly all of it", when the
 * missing six per cent may be the part they came to look at.
 */
function AnalysisNotice({
  modelState,
  explanation,
  commitSha,
}: {
  modelState: ModelState;
  explanation: string;
  commitSha?: string;
}): React.JSX.Element {
  const analysis = toBuilderOnlyAnalysisState(modelState);

  const heading =
    analysis.state === 'AVAILABLE'
      ? 'Analysis is readable'
      : analysis.state === 'BUILDING'
        ? 'Analysis is still being built'
        : 'Analysis is unavailable';

  return (
    <div
      className={[
        'pc-notice',
        analysis.state === 'UNAVAILABLE' ? 'pc-notice--critical' : '',
        analysis.state === 'BUILDING' ? 'pc-notice--warning' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      role="status"
    >
      <div>
        <p className="pc-notice__title">{heading}</p>
        <p className="pc-notice__body">{analysis.reason}</p>
        {explanation ? <p className="pc-notice__detail">{explanation}</p> : null}
        {commitSha ? <p className="pc-notice__meta">Analysed commit {commitSha}</p> : null}
      </div>
    </div>
  );
}
