import * as React from 'react';
import type { JourneyOverviewReading } from '@procli/analysis/builder-only/journeys';
import { CountValue } from '@procli/ui';

import { readLimitations } from '../inspector';

/**
 * What the journey analysis found, and what it is allowed to claim.
 *
 * Every figure arrives as a count *and* a count state, and the component never
 * decides between them. That is deliberate: the alternative is a component
 * that renders `0` for an unavailable domain and a careful reviewer who never
 * notices, because zero findings and no analysis look identical on screen.
 *
 * The figures are a row of small tiles rather than a card of their own: they
 * are context for the list below them, not the work. Coverage follows the
 * Routes rule — a domain that is not fully available earns a banner above the
 * figures, so a reader meets the caveat before the numbers it applies to; a
 * complete one keeps its headline, its bounds and its limitations one click
 * away beneath them, stated rather than dropped.
 */
export function JourneyOverview({
  overview,
}: {
  overview: JourneyOverviewReading;
}): React.JSX.Element {
  const figures: readonly {
    readonly label: string;
    readonly reading: JourneyOverviewReading['screens'];
  }[] = [
    { label: 'Screens analysed', reading: overview.screens },
    { label: 'States analysed', reading: overview.states },
    { label: 'Interactions found', reading: overview.interactions },
    { label: 'Resolved transitions', reading: overview.resolvedTransitions },
    { label: 'Unresolved transitions', reading: overview.unresolvedTransitions },
    { label: 'Complete paths', reading: overview.completePaths },
    { label: 'Partial paths', reading: overview.partialPaths },
    { label: 'Broken paths', reading: overview.brokenPaths },
    { label: 'Paths with too little evidence', reading: overview.unknownPaths },
  ];

  const degraded = overview.state !== 'AVAILABLE';

  const detail = (
    <>
      {overview.truncated ? (
        <p className="pc-notice__detail">
          This answer was bounded. Some paths, interactions or screens were not traced, and the
          limits that stopped the search are listed below rather than applied silently.
        </p>
      ) : null}
      {overview.limitationCodes.length > 0 ? (
        <ul className="pc-journey-limitations">
          {readLimitations(overview.limitationCodes).map((reading) => (
            <li className="pc-journey-limitations__item" key={reading.code}>
              <span className="pc-journey-limitations__sentence">{reading.sentence}</span>{' '}
              <code className="pc-journey-limitations__code">{reading.code}</code>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );

  return (
    <section className="pc-journey-overview" aria-labelledby="pc-journey-overview-title">
      <h2 className="pc-visually-hidden" id="pc-journey-overview-title">
        Journey overview
      </h2>

      {degraded ? (
        <div
          className={[
            'pc-notice',
            overview.state === 'UNAVAILABLE' ? 'pc-notice--critical' : 'pc-notice--warning',
          ].join(' ')}
          role="status"
        >
          <div>
            <p className="pc-notice__title">Journey coverage</p>
            <p className="pc-notice__body">{overview.headline}</p>
            {detail}
          </div>
        </div>
      ) : null}

      <dl className="pc-journey-figures">
        {figures.map((figure) => (
          <div className="pc-journey-figures__item" key={figure.label}>
            <dt className="pc-journey-figures__label">{figure.label}</dt>
            <dd className="pc-journey-figures__value">
              <CountValue count={figure.reading.count} countState={figure.reading.countState} />
            </dd>
          </div>
        ))}
      </dl>

      {degraded ? null : (
        <details className="pc-jn-coverage">
          <summary className="pc-jn-coverage__summary">
            <span className="pc-jn-coverage__dot" aria-hidden="true" />
            Journey coverage
            {overview.truncated ? (
              <span className="pc-jn-coverage__flag">bounded — see what was not traced</span>
            ) : null}
          </summary>
          <div className="pc-jn-coverage__body">
            <p className="pc-jn-coverage__headline">{overview.headline}</p>
            {detail}
          </div>
        </details>
      )}
    </section>
  );
}
