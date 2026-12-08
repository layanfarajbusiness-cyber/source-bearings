import * as React from 'react';
import type { DataFlowDto, DataFlowValueDto } from '@procli/contracts';

/**
 * Which value became which, and what the source did in between.
 *
 * One semantic table, because this is tabular data and a reader comparing an
 * input column with an output column needs the columns to be real ones — a
 * grid of divs reads as a list of unrelated phrases to a screen reader.
 *
 * It sits beneath the swim-lane as the whole flow's ledger; the step inspector
 * beside it shows the same rows for one step.
 *
 * Nothing in here is an example value. The mapping says `email` became
 * `customerEmail`; it never says what a customer typed, because nothing in a
 * repository establishes that and a plausible-looking sample would be read as
 * data from the running system.
 */
export function FieldMappingTable({ flow }: { flow: DataFlowDto }): React.JSX.Element {
  const values = new Map(flow.values.map((value) => [value.id, value]));

  const rows = flow.steps.flatMap((step) =>
    step.mappings.map((mapping) => ({ step, mapping })),
  );

  if (rows.length === 0) {
    return (
      <section className="pc-rw-panel pc-df-mapping" aria-labelledby="pc-df-mapping-title">
        <header className="pc-rw-panel__bar">
          <h2 className="pc-rw-panel__bartitle" id="pc-df-mapping-title">
            Field mapping
          </h2>
        </header>
        <p className="pc-flow-empty pc-df-mapping__empty">
          No field-level mapping was established for this flow. That is a statement about what
          could be read from the source, not a statement that no fields move — the steps above say
          where the tracking stopped.
        </p>
      </section>
    );
  }

  return (
    <details className="pc-rw-panel pc-df-mapping" open>
      <summary className="pc-rw-panel__bar pc-df-mapping__bar">
        <h2 className="pc-rw-panel__bartitle">Field mapping</h2>
        <span className="pc-df-mapping__hint">
          Each row is one change the source makes to a value, with the lines that prove it.{' '}
          {rows.length} {rows.length === 1 ? 'row' : 'rows'}.
        </span>
      </summary>
      <div className="pc-df-mapping__body">
        <table className="pc-flow-mapping">
          <caption className="pc-visually-hidden">
            Field mappings for this flow: the value going in, what the source does to it, the value
            coming out, and where in the source that is written.
          </caption>
          <thead>
            <tr>
              <th scope="col">Input</th>
              <th scope="col">Operation</th>
              <th scope="col">Output</th>
              <th scope="col">How established</th>
              <th scope="col">Evidence</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ step, mapping }) => {
              const evidence = mapping.evidence[0];
              return (
                <tr key={mapping.id} data-kind={mapping.kind}>
                  <td>{describe(mapping.inputValueIds, values)}</td>
                  <td>
                    <span className="pc-flow-mapping__summary">{mapping.summary}</span>
                    <span className="pc-flow-mapping__step">{step.label}</span>
                    {mapping.fallbackReason ? (
                      <span className="pc-flow-mapping__fallback">{mapping.fallbackReason}</span>
                    ) : null}
                  </td>
                  <td>{describe(mapping.outputValueIds, values)}</td>
                  <td>{MAPPING_KINDS[mapping.kind]}</td>
                  <td>
                    {evidence?.path ? (
                      <span className="pc-flow-mapping__evidence">
                        {evidence.path}
                        {evidence.startLine !== undefined
                          ? ` · line ${String(evidence.startLine)}`
                          : ''}
                      </span>
                    ) : (
                      <span className="pc-flow-mapping__evidence pc-flow-mapping__evidence--absent">
                        Not shown to this reader
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </details>
  );
}

const MAPPING_KINDS: Readonly<Record<string, string>> = {
  ONE_TO_ONE: 'One value in, one out',
  ONE_TO_MANY: 'One value in, several out',
  MANY_TO_ONE: 'Several values in, one out',
  RENAME: 'Renamed',
  DERIVED: 'Worked out from other values',
  REMOVED: 'Dropped',
  DEFAULTED: 'A default applied',
  OBJECT_LEVEL: 'Whole record, not field by field',
  UNKNOWN: 'Not established',
};

/**
 * The values on one side of a mapping.
 *
 * Both the label and the technical name, always. The label is what makes the
 * table legible to somebody who does not code; the name is what stops the
 * label being trusted further than it should be, since the label is composed
 * from the name by a fixed rule rather than read from the source.
 */
function describe(
  ids: readonly string[],
  values: ReadonlyMap<string, DataFlowValueDto>,
): React.JSX.Element {
  const named = ids
    .map((id) => values.get(id))
    .filter((value): value is DataFlowValueDto => value !== undefined);

  if (named.length === 0) {
    return <span className="pc-flow-mapping__value pc-flow-mapping__value--absent">Nothing established</span>;
  }

  return (
    <ul className="pc-flow-mapping__values">
      {named.map((value) => (
        <li key={value.id}>
          <span className="pc-flow-mapping__label">{value.label}</span>
          <code className="pc-flow-mapping__name">{value.name}</code>
          {value.typeName ? (
            <span className="pc-flow-mapping__type">{value.typeName}</span>
          ) : null}
          {value.candidateOriginValueIds && value.candidateOriginValueIds.length > 1 ? (
            <span className="pc-flow-mapping__ambiguous">
              More than one possible origin — Source Bearings kept them all rather than choosing one.
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
