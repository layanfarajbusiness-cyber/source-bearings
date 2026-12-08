import * as React from 'react';

import { KNOWLEDGE_DOMAINS } from '@procli/contracts';
import type { GapsCatalogueResponse, KnowledgeDomainCoverage } from '@procli/contracts';

import { limitationInWords } from './language';

/**
 * What this analysis could not do, as its own section rather than a footnote.
 *
 * A diagnostic page is only as trustworthy as its account of its own blind
 * spots, and a caveat in small print under a list of defects is a caveat
 * nobody reads. Everything on this page rests on the nine domains below; a
 * reader who knows which of them were incomplete knows exactly how far to
 * trust the rest of the screen.
 *
 * The distinction this section exists to hold open: a limitation is a
 * statement about Source Bearings, never about the application. An unavailable domain
 * does not mean the application has none of that thing. It means nothing here
 * looked.
 */
const DOMAIN_WORDS: Readonly<Record<string, string>> = {
  ROUTES: 'Routes and entry points',
  PAGE_STRUCTURE: 'Reconstructed pages',
  STYLES: 'Styling',
  ACTIONS: 'Controls and what they do',
  STATES: 'The states a screen can be in',
  JOURNEYS: 'Paths through the application',
  DATA_FLOW: 'Where data comes from and goes',
  RECONCILIATION: 'Front end against back end',
  DUPLICATION: 'Things defined more than once',
};

const STATE_WORDS: Readonly<Record<KnowledgeDomainCoverage['state'], string>> = {
  AVAILABLE: 'Complete',
  PARTIAL: 'Partly analysed',
  UNAVAILABLE: 'Not analysed',
};

export function LimitationsPanel({
  response,
}: {
  response: GapsCatalogueResponse;
}): React.JSX.Element {
  const byDomain = new Map(response.coverage.map((entry) => [entry.domain, entry]));

  return (
    <section className="pc-rw-panel pc-gaps-section" aria-labelledby="pc-gaps-limits-title">
      <div className="pc-rw-panel__bar">
        <h2 className="pc-rw-panel__bartitle" id="pc-gaps-limits-title">
          What this analysis could not do
        </h2>
        <p className="pc-gaps-section__description">
          Every claim on this page rests on the domains below. A domain that was not analysed is a
          gap in Source Bearings, never a statement that your application has none of that thing.
        </p>
      </div>
      <div className="pc-gaps-section__body">
        <div className="pc-gaps-tablewrap">
          <table className="pc-gap-coverage">
            <caption className="pc-gap-coverage__caption">
              Coverage for the commit on screen, domain by domain.
            </caption>
            <thead>
              <tr>
                <th scope="col">What was analysed</th>
                <th scope="col">How completely</th>
                <th scope="col">What limited it</th>
              </tr>
            </thead>
            <tbody>
              {KNOWLEDGE_DOMAINS.map((domain) => {
                const entry = byDomain.get(domain);
                const state = entry?.state ?? 'UNAVAILABLE';

                return (
                  <tr key={domain} data-coverage={state}>
                    <th scope="row">{DOMAIN_WORDS[domain] ?? domain}</th>
                    <td>
                      <span className="pc-gap-badge" data-coverage={state}>
                        {STATE_WORDS[state]}
                      </span>
                    </td>
                    <td>
                      {(entry?.limitationCodes ?? []).length === 0 ? (
                        state === 'AVAILABLE' ? (
                          'Nothing.'
                        ) : (
                          'No reason was recorded, which is itself a gap in Source Bearings.'
                        )
                      ) : (
                        <ul className="pc-gap-limits">
                          {(entry?.limitationCodes ?? []).map((code) => (
                            <li key={code}>{limitationInWords(code)}</li>
                          ))}
                        </ul>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {response.truncated ? (
          <p className="pc-gap-note" data-coverage="PARTIAL">
            This analysis stopped at its own limit. What is shown is part of what there is, not all
            of it.
          </p>
        ) : null}

        {response.limitationCodes.length > 0 ? (
          <section aria-labelledby="pc-gap-run-limits">
            <h3 id="pc-gap-run-limits">About this run</h3>
            <ul className="pc-gap-limits">
              {[...new Set(response.limitationCodes)].map((code) => (
                <li key={code}>{limitationInWords(code)}</li>
              ))}
            </ul>
          </section>
        ) : null}

        <p className="pc-gap-note">
          Nothing on this page executes your application, connects to your database, calls your APIs
          or observes anything at run time. Every claim is read out of source, or says that it could
          not be.
        </p>
      </div>
    </section>
  );
}
