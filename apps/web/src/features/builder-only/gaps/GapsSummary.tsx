import * as React from 'react';

import { KNOWLEDGE_DOMAINS } from '@procli/contracts';
import type {
  GapClassification,
  GapCountDto,
  GapsSummaryDto,
  KnowledgeDomainCoverage,
} from '@procli/contracts';

import { Chevron, ClassificationIcon } from './icons';
import { PRIORITY_GROUP_LABEL, limitationInWords } from './language';
import { gapHref, type GapQuery, type GapQueryParameters } from './query';

/**
 * What the analysis found, above everything else.
 *
 * Four tiles and no score. A single number over findings of four different
 * classifications — some of which are observations and some of which are
 * admissions that Source Bearings could not finish — is a number that means nothing and
 * will be quoted in a meeting as though it means something.
 *
 * Every count knows whether it is allowed to be a number. A count that could
 * not be established renders as a sentence saying why, never as a zero: "no
 * confirmed defects" and "confirmed defects could not be established" are
 * different answers, and they render identically as `0`.
 *
 * Each tile is also the quickest way into its part of the list: it is a link
 * that narrows the catalogue to that classification, and a second press on the
 * tile that is already the only filter takes the filter off again.
 */
const TILES: readonly {
  readonly classification: GapClassification;
  readonly count: (summary: GapsSummaryDto) => GapCountDto;
  readonly label: string;
}[] = [
  {
    classification: 'CONFIRMED_DEFECT',
    count: (summary) => summary.confirmedDefects,
    label: 'Confirmed defects',
  },
  {
    classification: 'PROBABLE_CONCERN',
    count: (summary) => summary.probableConcerns,
    label: PRIORITY_GROUP_LABEL.WORTH_REVIEWING,
  },
  {
    classification: 'INFORMATIONAL',
    count: (summary) => summary.informational,
    label: PRIORITY_GROUP_LABEL.INFORMATIONAL,
  },
  {
    classification: 'ANALYSIS_LIMITATION',
    count: (summary) => summary.analysisLimitations,
    label: PRIORITY_GROUP_LABEL.NEEDS_MORE_EVIDENCE,
  },
];

/** A count as a number, or as the reason it is not one. */
function CountValue({ count }: { count: GapCountDto }): React.JSX.Element {
  if (count.value === undefined) {
    return (
      <span className="pc-gap-count__unavailable">
        Not established
        <span className="pc-gap-count__reason">
          {limitationInWords(count.unavailableReason ?? '')}
        </span>
      </span>
    );
  }
  return <>{String(count.value)}</>;
}

export function GapsSummary({
  summary,
  query,
  parameters,
  basePath,
}: {
  summary: GapsSummaryDto;
  query: GapQuery;
  parameters: GapQueryParameters;
  basePath: string;
}): React.JSX.Element {
  return (
    <section className="pc-gaps-summary" aria-labelledby="pc-gap-summary-kinds">
      <h2 id="pc-gap-summary-kinds" className="pc-visually-hidden">
        What this analysis found
      </h2>
      <p className="pc-visually-hidden">
        Counts for the commit on screen. Nothing here is combined into an overall score, because the
        four kinds of finding below do not add up to one.
      </p>
      <ul className="pc-gaps-tiles">
        {TILES.map((tile) => {
          const count = tile.count(summary);
          const active =
            query.classifications.length === 1 && query.classifications[0] === tile.classification;

          return (
            <li key={tile.classification}>
              <a
                className="pc-gaps-tile"
                data-classification={tile.classification}
                data-unavailable={count.value === undefined ? 'true' : 'false'}
                aria-current={active ? 'true' : undefined}
                title={count.label}
                href={gapHref(basePath, parameters, {
                  classification: active ? undefined : tile.classification,
                  // A tile is a way into the catalogue, so it opens it.
                  section: undefined,
                  finding: undefined,
                  offset: undefined,
                })}
              >
                <ClassificationIcon classification={tile.classification} size={20} />
                <span className="pc-gaps-tile__text">
                  <span className="pc-gaps-tile__value">
                    <CountValue count={count} />
                  </span>
                  <span className="pc-gaps-tile__label">{tile.label}</span>
                </span>
                <Chevron />
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * Against the previous analysed commit, in the corner of the header.
 *
 * When the two commits can be compared, each number is a link to the findings
 * it counts. When they cannot, the card says so and why, rather than printing
 * three zeros that would read as "nothing changed".
 */
export function SnapshotComparison({
  summary,
  parameters,
  basePath,
}: {
  summary: GapsSummaryDto;
  parameters: GapQueryParameters;
  basePath: string;
}): React.JSX.Element {
  const counts = [
    { count: summary.newFindings, lifecycle: 'NEW', word: 'new' },
    {
      count: summary.continuingFindings,
      lifecycle: 'CONTINUING',
      word: 'still present',
    },
    { count: summary.resolvedFindings, lifecycle: 'RESOLVED', word: 'gone' },
  ] as const;
  const comparable = counts.every((entry) => entry.count.value !== undefined);

  const lifecycleHref = (lifecycle: string): string =>
    gapHref(basePath, parameters, {
      lifecycle,
      section: undefined,
      finding: undefined,
      offset: undefined,
    });

  return (
    <section className="pc-gaps-compare" aria-labelledby="pc-gap-summary-change">
      <h2 id="pc-gap-summary-change" className="pc-gaps-compare__title">
        Snapshot comparison
      </h2>
      {comparable ? (
        <p className="pc-gaps-compare__counts">
          {counts.map((entry, index) => (
            <React.Fragment key={entry.lifecycle}>
              {index > 0 ? (
                <span className="pc-gaps-compare__sep" aria-hidden="true">
                  {' · '}
                </span>
              ) : null}
              <a className="pc-gaps-compare__link" href={lifecycleHref(entry.lifecycle)}>
                {String(entry.count.value)} {entry.word}
              </a>
            </React.Fragment>
          ))}
        </p>
      ) : (
        <p className="pc-gaps-compare__counts">
          <CountValue count={summary.newFindings} />
        </p>
      )}
    </section>
  );
}

/**
 * The compact "what was analysed" strip under the header.
 *
 * Which commit, how far the findings reach, and how complete the analysis was
 * — in one line, because when everything is complete there is nothing more to
 * say. A domain that was not complete is spelled out in a banner beneath, not
 * here.
 */
export function AnalysisStrip({
  summary,
  coverage,
  commitSha,
  truncated,
  limitsHref,
}: {
  summary: GapsSummaryDto;
  coverage: readonly KnowledgeDomainCoverage[];
  commitSha?: string;
  truncated: boolean;
  limitsHref: string;
}): React.JSX.Element {
  // Counted over every domain, not over the entries that came back: a domain
  // with no entry was not analysed, and leaving it out would flatter the ratio.
  const complete = KNOWLEDGE_DOMAINS.filter(
    (domain) => coverage.find((entry) => entry.domain === domain)?.state === 'AVAILABLE',
  ).length;
  const DOMAIN_COUNT = KNOWLEDGE_DOMAINS.length;
  const reach = [summary.affectedRoutes, summary.affectedJourneys, summary.affectedDataFlows];

  return (
    <section className="pc-gaps-strip" aria-labelledby="pc-gap-summary-reach">
      <h2 id="pc-gap-summary-reach" className="pc-visually-hidden">
        How much of the application is affected
      </h2>
      <dl className="pc-gaps-strip__facts">
        <div className="pc-gaps-strip__fact">
          <dt>Commit</dt>
          <dd>
            {commitSha ? (
              <code>{commitSha.slice(0, 7)}</code>
            ) : (
              <span className="pc-gaps-strip__missing">Not recorded</span>
            )}
          </dd>
        </div>
        {reach.map((count) => (
          <div className="pc-gaps-strip__fact" key={count.label}>
            <dt>{count.label}</dt>
            <dd>
              {count.value === undefined ? (
                <span
                  className="pc-gaps-strip__missing"
                  title={limitationInWords(count.unavailableReason ?? '')}
                >
                  Not established
                </span>
              ) : (
                String(count.value)
              )}
            </dd>
          </div>
        ))}
        <div className="pc-gaps-strip__fact">
          <dt>Coverage</dt>
          <dd>
            <span
              className="pc-gaps-strip__state"
              data-state={complete === DOMAIN_COUNT && !truncated ? 'AVAILABLE' : 'PARTIAL'}
            >
              {String(complete)} of {String(DOMAIN_COUNT)} domains complete
              {truncated ? ', stopped at its limit' : ''}
            </span>
          </dd>
        </div>
      </dl>
      <a className="pc-rw-link" href={limitsHref}>
        What the analysis could not do
      </a>
    </section>
  );
}

/**
 * A banner for each comparison this page leans on that was not complete.
 *
 * Quiet when everything is available — complete coverage is the ordinary case
 * and the strip above already says so.
 */
export function CoverageBanners({
  coverage,
  truncated,
}: {
  coverage: readonly KnowledgeDomainCoverage[];
  truncated: boolean;
}): React.JSX.Element | null {
  const reconciliation = coverage.find((entry) => entry.domain === 'RECONCILIATION');
  const duplication = coverage.find((entry) => entry.domain === 'DUPLICATION');
  const banners: { key: string; state: string; title: string; body: string }[] = [];

  if (reconciliation && reconciliation.state !== 'AVAILABLE') {
    banners.push({
      key: 'RECONCILIATION',
      state: reconciliation.state,
      title: `Frontend and backend reconciliation is ${
        reconciliation.state === 'PARTIAL' ? 'incomplete' : 'not available'
      } for this commit.`,
      body: reconciliation.limitationCodes.map(limitationInWords).join(' '),
    });
  }
  if (duplication && duplication.state !== 'AVAILABLE') {
    banners.push({
      key: 'DUPLICATION',
      state: duplication.state,
      title: `Duplication comparison is ${
        duplication.state === 'PARTIAL' ? 'incomplete' : 'not available'
      } for this commit.`,
      body: duplication.limitationCodes.map(limitationInWords).join(' '),
    });
  }
  if (truncated) {
    banners.push({
      key: 'TRUNCATED',
      state: 'PARTIAL',
      title: 'This analysis stopped at its own limit.',
      body: 'What is shown is part of what there is, not all of it.',
    });
  }

  if (banners.length === 0) return null;

  return (
    <>
      {banners.map((banner) => (
        <div
          key={banner.key}
          className={`pc-notice ${banner.state === 'UNAVAILABLE' ? 'pc-notice--critical' : 'pc-notice--warning'}`}
          role="status"
          data-coverage={banner.state}
        >
          <div>
            <p className="pc-notice__title">{banner.title}</p>
            {banner.body ? <p className="pc-notice__body">{banner.body}</p> : null}
          </div>
        </div>
      ))}
    </>
  );
}
