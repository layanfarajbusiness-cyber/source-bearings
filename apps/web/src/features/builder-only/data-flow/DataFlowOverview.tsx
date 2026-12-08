import * as React from 'react';
import type { DataFlowCountDto, DataFlowOverviewDto, KnowledgeDomainCoverage } from '@procli/contracts';
import { CountValue } from '@procli/ui';

/**
 * What the flow analysis found, and what it is allowed to claim.
 *
 * Every figure arrives as a count *and* a count state, and this component
 * never decides between them. That is deliberate: the alternative is a
 * component that renders `0` for an unavailable domain and a careful reviewer
 * who never notices, because no flows found and no analysis look identical on
 * screen.
 *
 * The coverage reading sits above the figures rather than below them, so a
 * reader meets the caveat before the numbers it applies to. A domain that was
 * traced in full says so in one quiet line; only a degraded one earns a banner.
 *
 * Six figures lead as tiles. The other ten are one disclosure away and never
 * withheld — a tile row of sixteen would be a wall nobody reads, and dropping
 * ten would hide the writes and deletes a reader may have come for.
 */
export function DataFlowOverview({
  overview,
  coverage,
}: {
  overview: DataFlowOverviewDto;
  coverage: KnowledgeDomainCoverage;
}): React.JSX.Element {
  const headline: readonly Figure[] = [
    { label: 'Inputs tracked', reading: overview.inputs },
    { label: 'Checks on values', reading: overview.validations },
    { label: 'Changes to values', reading: overview.transformations },
    { label: 'Places data is kept', reading: overview.dataStores },
    { label: 'Calls leaving the application', reading: overview.externalBoundaries },
    { label: 'Complete traces', reading: overview.completeTraces },
  ];

  const groups: readonly { readonly title: string; readonly figures: readonly Figure[] }[] = [
    {
      title: 'What enters',
      figures: [
        { label: 'Inputs tracked', reading: overview.inputs },
        { label: 'Forms', reading: overview.forms },
        { label: 'Server functions', reading: overview.serverActions },
        { label: 'Endpoints', reading: overview.endpoints },
      ],
    },
    {
      title: 'What happens to it',
      figures: [
        { label: 'Checks on values', reading: overview.validations },
        { label: 'Changes to values', reading: overview.transformations },
        { label: 'Services reached', reading: overview.services },
      ],
    },
    {
      title: 'Where it ends up',
      figures: [
        { label: 'Places data is kept', reading: overview.dataStores },
        { label: 'Reads', reading: overview.reads },
        { label: 'Writes', reading: overview.writes },
        { label: 'Deletes', reading: overview.deletes },
        { label: 'Calls leaving the application', reading: overview.externalBoundaries },
        { label: 'Work continuing afterwards', reading: overview.asynchronousBoundaries },
      ],
    },
    {
      title: 'How complete the traces are',
      figures: [
        { label: 'Complete traces', reading: overview.completeTraces },
        { label: 'Partial traces', reading: overview.partialTraces },
        { label: 'Traces with no end point', reading: overview.unresolvedTraces },
      ],
    },
  ];

  const title =
    coverage.state === 'AVAILABLE'
      ? 'Data flow was traced for this commit'
      : coverage.state === 'PARTIAL'
        ? 'Data flow was traced in part for this commit'
        : 'Data flow is not analysed for this commit';

  const body =
    coverage.state === 'AVAILABLE'
      ? 'Every starting point Source Bearings found was followed as far as the source allows. Where a trail stops, the step says so.'
      : coverage.state === 'PARTIAL'
        ? 'Some starting points were not reached. What is missing is missing, not absent — the counts below describe what was traced, not what exists.'
        : 'Nothing on this page counts anything about this application. A figure is not shown rather than shown as zero, because zero would be a claim nothing here supports.';

  return (
    <section className="pc-flow-overview pc-df-overview" aria-labelledby="pc-flow-overview-title">
      {coverage.state === 'AVAILABLE' ? (
        <p className="pc-df-coverage" data-state="AVAILABLE" role="status">
          <span className="pc-df-coverage__title" id="pc-flow-overview-title">
            {title}
          </span>{' '}
          <span className="pc-df-coverage__body">{body}</span>
        </p>
      ) : (
        <div
          className={[
            'pc-notice',
            coverage.state === 'UNAVAILABLE' ? 'pc-notice--critical' : 'pc-notice--warning',
          ].join(' ')}
          role="status"
        >
          <div>
            <p className="pc-notice__title" id="pc-flow-overview-title">
              {title}
            </p>
            <p className="pc-notice__body">{body}</p>
            {coverage.limitationCodes.length > 0 ? (
              <ul className="pc-notice__codes">
                {coverage.limitationCodes.map((code) => (
                  <li key={code}>{code}</li>
                ))}
              </ul>
            ) : null}
          </div>
        </div>
      )}

      <dl className="pc-flow-figures">
        {headline.map((figure) => (
          <FigureTile key={figure.label} figure={figure} />
        ))}
      </dl>

      <details className="pc-df-figures">
        <summary className="pc-df-figures__summary">All figures</summary>
        <div className="pc-df-figures__groups">
          {groups.map((group) => (
            <div className="pc-df-figures__group" key={group.title}>
              <p className="pc-df-figures__title">{group.title}</p>
              <dl className="pc-df-figures__list">
                {group.figures.map((figure) => (
                  <div className="pc-df-figures__row" key={figure.label}>
                    <dt>{figure.label}</dt>
                    <dd>
                      <CountValue count={figure.reading.value} countState={figure.reading.state} />
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>
      </details>
    </section>
  );
}

interface Figure {
  readonly label: string;
  readonly reading: DataFlowCountDto;
}

function FigureTile({ figure }: { figure: Figure }): React.JSX.Element {
  return (
    <div className="pc-flow-figure">
      <dt className="pc-flow-figure__label">{figure.label}</dt>
      <dd className="pc-flow-figure__value">
        <CountValue count={figure.reading.value} countState={figure.reading.state} />
      </dd>
    </div>
  );
}
