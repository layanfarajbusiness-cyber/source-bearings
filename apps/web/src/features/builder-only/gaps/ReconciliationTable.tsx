import * as React from 'react';

import type { ReconciliationRecordDto } from '@procli/contracts';

import { FIELD_STATUS_LABEL, RECONCILIATION_STATUS_LABEL, limitationInWords } from './language';

/**
 * The two sides, beside each other.
 *
 * A real table, with real header cells and a caption. A grid of divs reads to
 * a screen reader as a list of unrelated phrases, and this is the one surface
 * in the product most likely to be checked row by row — which is exactly what
 * a screen-reader user cannot do without the row and column associations a
 * table gives them.
 *
 * The match basis is shown above every table rather than hidden behind a
 * tooltip. It is the only thing that makes a pairing checkable: a reader who
 * can see *why* Source Bearings thinks this form talks to this endpoint can disagree
 * with it, and a reader who cannot has to take it on trust. Nothing here is
 * ever paired on a similar name, and the absence of "similar name" from the
 * list of reasons is the promise this table makes.
 */
function fieldCell(
  field:
    | {
        name: string;
        type?: string;
        required?: boolean;
        enumValues?: readonly string[];
        constraints: readonly string[];
      }
    | undefined,
): React.JSX.Element {
  if (!field) {
    return <span className="pc-recon-cell pc-recon-cell--absent">— not present —</span>;
  }

  return (
    <span className="pc-recon-cell">
      <span className="pc-recon-cell__name">{field.name}</span>
      {field.type ? <span className="pc-recon-cell__type">: {field.type}</span> : null}
      {field.required === true ? (
        <span className="pc-recon-cell__required"> (required)</span>
      ) : field.required === false ? (
        <span className="pc-recon-cell__optional"> (optional)</span>
      ) : (
        <span className="pc-recon-cell__unknown"> (the source does not say)</span>
      )}
      {field.enumValues && field.enumValues.length > 0 ? (
        <span className="pc-recon-cell__rules"> — one of: {field.enumValues.join(', ')}</span>
      ) : null}
      {field.constraints.length > 0 ? (
        <span className="pc-recon-cell__rules"> — {field.constraints.join(', ')}</span>
      ) : null}
    </span>
  );
}

function Record({
  record,
  dataFlowHref,
  headingLevel,
}: {
  record: ReconciliationRecordDto;
  dataFlowHref?: (flowId: string, stepId?: string) => string;
  /** One below the heading of whatever holds the table, so no level is skipped. */
  headingLevel: 'h3' | 'h4';
}): React.JSX.Element {
  const Heading = headingLevel;
  const title =
    record.frontend && record.backend
      ? `${record.frontend.humanName} → ${record.backend.humanName}`
      : (record.frontend?.humanName ?? record.backend?.humanName ?? 'A pairing');

  return (
    <section
      className="pc-recon"
      aria-labelledby={`pc-recon-${record.id}`}
      data-status={record.status}
    >
      <Heading className="pc-recon__title" id={`pc-recon-${record.id}`}>
        {title}
      </Heading>
      <p className="pc-recon__status">
        <span className="pc-gap-badge" data-status={record.status}>
          {RECONCILIATION_STATUS_LABEL[record.status]}
        </span>{' '}
        {record.matchExplanation}
      </p>

      {record.candidateBackendIds.length > 0 ? (
        <p className="pc-recon__ambiguous">
          {String(record.candidateBackendIds.length)} different things could be meant here. All of
          them are kept rather than one being chosen, because choosing would present a coin toss
          with the same confidence as a resolved binding.
        </p>
      ) : null}

      {record.fields.length === 0 ? (
        <p className="pc-recon__empty">
          No field-level comparison was possible for this pairing.{' '}
          {record.limitationCodes.map(limitationInWords).join(' ')}
        </p>
      ) : (
        <div className="pc-gaps-tablewrap">
          <table className="pc-recon__table">
            <caption className="pc-recon__caption">
              What the front end sends and what the back end declares, field by field.
            </caption>
            <thead>
              <tr>
                <th scope="col">Front end expects</th>
                <th scope="col">Back end offers</th>
                <th scope="col">Outcome</th>
              </tr>
            </thead>
            <tbody>
              {record.fields.map((row) => (
                <tr key={row.id} data-field-status={row.status}>
                  <td>{fieldCell(row.frontend)}</td>
                  <td>{fieldCell(row.backend)}</td>
                  <td>
                    <span className="pc-recon__outcome pc-gap-badge" data-field-status={row.status}>
                      {FIELD_STATUS_LABEL[row.status]}
                    </span>
                    {row.difference ? (
                      <span className="pc-recon__difference"> — {row.difference}</span>
                    ) : null}
                    {row.limitationCodes.length > 0 ? (
                      <span className="pc-recon__limit">
                        {' '}
                        {row.limitationCodes.map(limitationInWords).join(' ')}
                      </span>
                    ) : null}
                    {row.dataFlowId && dataFlowHref ? (
                      <>
                        {' '}
                        <a
                          className="pc-recon__flow"
                          href={dataFlowHref(row.dataFlowId, row.dataFlowStepId)}
                        >
                          Follow this field through the data flow
                        </a>
                      </>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/**
 * More rows, where there are more.
 *
 * Shared by the two tables that page. A bounded list with no way to ask for
 * the next page is a list that ends silently at its bound, which is the same
 * failure as a truncated analysis reporting itself as complete.
 */
function Pager({
  total,
  offset,
  limit,
  pageHref,
}: {
  total: number;
  offset: number;
  limit: number;
  pageHref?: (offset: number) => string;
}): React.JSX.Element | null {
  if (!pageHref || total <= limit) return null;

  return (
    <nav className="pc-gap-pager" aria-label="More rows">
      {offset > 0 ? <a href={pageHref(Math.max(offset - limit, 0))}>Previous</a> : null}
      {offset + limit < total ? <a href={pageHref(offset + limit)}>Next</a> : null}
    </nav>
  );
}

export function ReconciliationTable({
  records,
  total,
  offset = 0,
  limit = records.length,
  pageHref,
  dataFlowHref,
  embedded = false,
}: {
  records: readonly ReconciliationRecordDto[];
  total: number;
  offset?: number;
  limit?: number;
  pageHref?: (offset: number) => string;
  dataFlowHref?: (flowId: string, stepId?: string) => string;
  /**
   * Drawn inside a finding's detail panel rather than as a section of the page.
   * The heading drops a level and the panel chrome goes, so the table reads as
   * part of the finding it explains.
   */
  embedded?: boolean;
}): React.JSX.Element {
  const Title = embedded ? 'h3' : 'h2';

  const body = (
    <>
      <p className="pc-gap-note">
        Nothing on this page is paired because two things share a name. Every pairing rests on a
        call the extractor followed, a framework binding, a resolved address, a declared shape or a
        field a traced flow carries across — and each one says which.
      </p>

      {records.length === 0 ? (
        <p className="pc-gap-empty">
          No frontend request and no backend capability was reconciled for this commit. That is a
          statement about what was analysed, not a statement that this application has none.
        </p>
      ) : (
        <>
          {embedded ? null : (
            <p className="pc-gap-count-line" role="status" aria-live="polite">
              Showing {String(records.length)} of {String(total)} pairing
              {total === 1 ? '' : 's'}.
            </p>
          )}
          {records.map((record) => (
            <Record
              key={record.id}
              record={record}
              dataFlowHref={dataFlowHref}
              headingLevel={embedded ? 'h4' : 'h3'}
            />
          ))}
          <Pager total={total} offset={offset} limit={limit} pageHref={pageHref} />
        </>
      )}
    </>
  );

  return (
    <section
      className={embedded ? 'pc-gaps-embedded' : 'pc-rw-panel pc-gaps-section'}
      aria-labelledby={embedded ? 'pc-gaps-recon-embedded' : 'pc-gaps-recon-title'}
    >
      <div className={embedded ? 'pc-gaps-embedded__head' : 'pc-rw-panel__bar'}>
        <Title
          className={embedded ? undefined : 'pc-rw-panel__bartitle'}
          id={embedded ? 'pc-gaps-recon-embedded' : 'pc-gaps-recon-title'}
        >
          {embedded ? 'Frontend vs backend reconciliation' : 'Frontend ↔ Backend'}
        </Title>
        <p className="pc-gaps-section__description">
          What each page asks of the server, what the server offers, and why Source Bearings believes the two
          are talking to each other.
        </p>
      </div>
      <div className={embedded ? undefined : 'pc-gaps-section__body'}>{body}</div>
    </section>
  );
}
