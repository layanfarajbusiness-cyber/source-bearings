import * as React from 'react';
import { DATA_FLOW_GLOSSARY, supportMatrix } from '@procli/analysis/builder-only/data-flow';

/**
 * The words this page uses, and the libraries it understands.
 *
 * Both are on the page rather than in a help centre, because the reader who
 * needs them is reading this page now. The support matrix in particular
 * answers the question every honest analysis has to be able to answer: is this
 * absent because the application does not do it, or because Source Bearings cannot see
 * it? A reader who cannot find their ORM in this list has their answer.
 *
 * Reference, not work: both sit closed at the foot of the page, one click
 * away, so they never push the flows down.
 */
export function DataFlowGlossary(): React.JSX.Element {
  const matrix = supportMatrix().filter((group) => group.adapters.length > 0);

  return (
    <div className="pc-df-reference">
      <details className="pc-rw-panel pc-df-reference__panel">
        <summary className="pc-df-reference__summary">
          <h2 className="pc-df-reference__title">What these words mean</h2>
          <span className="pc-df-reference__hint">
            Every term this page uses that is not ordinary English.
          </span>
        </summary>
        <dl className="pc-flow-glossary">
          {DATA_FLOW_GLOSSARY.map((entry) => (
            <div
              className="pc-flow-glossary__row"
              key={entry.term}
              id={`glossary-${entry.term.replace(/\s+/g, '-')}`}
            >
              <dt>{entry.term}</dt>
              <dd>{entry.definition}</dd>
            </div>
          ))}
        </dl>
      </details>

      <details className="pc-rw-panel pc-df-reference__panel">
        <summary className="pc-df-reference__summary">
          <h2 className="pc-df-reference__title">What Source Bearings can follow</h2>
          <span className="pc-df-reference__hint">
            A library on this list is one Source Bearings reads. A library that is not on it is shown as a
            boundary the trail stops at — which is a statement about this analysis, not about the
            application.
          </span>
        </summary>
        <div className="pc-df-reference__matrix">
          {matrix.map((group) => (
            <section
              className="pc-flow-matrix"
              key={group.kind}
              aria-label={MATRIX_LABELS[group.kind]}
            >
              <h3>{MATRIX_LABELS[group.kind]}</h3>
              <dl>
                {group.adapters.map((adapter) => (
                  <div className="pc-flow-matrix__row" key={adapter.id}>
                    <dt>{adapter.label}</dt>
                    <dd>{adapter.coverage}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </details>
    </div>
  );
}

const MATRIX_LABELS: Readonly<Record<string, string>> = {
  FORM: 'Forms',
  VALIDATION: 'Checking values',
  DATABASE: 'Databases',
  CACHE: 'Caches',
  QUEUE: 'Queues and events',
  HTTP: 'Calls to other systems',
};
