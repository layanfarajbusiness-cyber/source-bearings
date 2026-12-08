import * as React from 'react';

import { GAP_ANNOTATION_STATUSES } from '@procli/contracts';
import type { GapAnnotationDto } from '@procli/contracts';

/**
 * What a person says about a finding, kept apart from what Source Bearings found.
 *
 * Three rules are visible on this form, and all three are the point of it:
 *
 * A note never edits the finding. The finding above it stays exactly as the
 * analysis produced it, so the next run can neither be constrained by the note
 * nor overwrite it — and a reader can always see what Source Bearings said as well as
 * what somebody decided about it.
 *
 * Marking something a false positive does not hide it. The finding stays in
 * the catalogue with the decision shown beside it, and the filters let a
 * reader choose to look past it. A dismissal that removed the row would leave
 * the summary above disagreeing with the list below, and the only person who
 * noticed would be the one who counted.
 *
 * An orphaned note is said to be orphaned rather than quietly reattached.
 * Moving somebody's "this is intentional" onto the nearest similar finding is
 * how a decision about one problem comes to excuse another.
 *
 * It closes by default at the foot of the finding's panel, with what has been
 * decided so far in its summary line: the finding is what a reader came to
 * read, and the note is one click away rather than half the panel.
 */
const STATUS_WORDS: Readonly<Record<string, string>> = {
  ACKNOWLEDGED: 'We have seen this',
  INTENTIONAL: 'This is intentional',
  FALSE_POSITIVE: 'Source Bearings is wrong about this',
  NEEDS_INVESTIGATION: 'Somebody needs to look at this',
  RESOLVED_EXTERNALLY: 'Fixed somewhere Source Bearings cannot see',
};

export function AnnotationForm({
  projectId,
  snapshot,
  fingerprint,
  annotation,
  canAnnotate,
  action,
}: {
  projectId: string;
  snapshot?: string;
  fingerprint: string;
  annotation?: GapAnnotationDto;
  canAnnotate: boolean;
  action?: (formData: FormData) => Promise<void>;
}): React.JSX.Element {
  return (
    <details className="pc-gaps-notes" open={annotation?.orphaned ? true : undefined}>
      <summary className="pc-gaps-notes__summary">
        <h3 className="pc-gaps-notes__title">Your notes on this finding</h3>
        <span className="pc-gaps-notes__state">
          {annotation
            ? `Marked: ${STATUS_WORDS[annotation.status] ?? annotation.status}`
            : 'No note yet'}
        </span>
      </summary>
      <div className="pc-gaps-notes__body">
        <p className="pc-gap-note">
          Kept beside what Source Bearings found and never merged into it. Re-analysing the project does not
          overwrite what you write here, and what you write here does not change what the next
          analysis reports.
        </p>
        {annotation ? (
          <dl className="pc-gap-annotation">
            <dt>Marked as</dt>
            <dd>{STATUS_WORDS[annotation.status] ?? annotation.status}</dd>
            {annotation.reason ? (
              <>
                <dt>Reason</dt>
                <dd>{annotation.reason}</dd>
              </>
            ) : null}
            {annotation.note ? (
              <>
                <dt>Note</dt>
                <dd>{annotation.note}</dd>
              </>
            ) : null}
            <dt>Last changed</dt>
            <dd>{annotation.updatedAt}</dd>
            {annotation.orphaned ? (
              <>
                <dt>Attachment</dt>
                <dd className="pc-gap-annotation__orphan">
                  This note no longer matches any finding in the analysis on screen. It is kept and
                  shown as detached rather than moved onto a similar finding, because a decision
                  about one problem must not come to excuse another.
                </dd>
              </>
            ) : null}
          </dl>
        ) : (
          <p className="pc-gap-empty">Nobody has written anything about this finding yet.</p>
        )}

        {canAnnotate && action ? (
          <form className="pc-gap-annotate" action={action}>
            <input type="hidden" name="projectId" value={projectId} />
            <input type="hidden" name="fingerprint" value={fingerprint} />
            {/*
              The commit the reader is looking at travels with the note, so the
              server checks the fingerprint against the analysis they can see
              rather than against whatever has been analysed since.
            */}
            {snapshot ? <input type="hidden" name="snapshot" value={snapshot} /> : null}

            <fieldset className="pc-gap-annotate__status">
              <legend>How would you describe this finding?</legend>
              {GAP_ANNOTATION_STATUSES.map((status) => (
                <label key={status} className="pc-gap-annotate__option">
                  <input
                    type="radio"
                    name="status"
                    value={status}
                    defaultChecked={annotation?.status === status}
                    required
                  />
                  <span>{STATUS_WORDS[status] ?? status}</span>
                </label>
              ))}
            </fieldset>

            <label className="pc-gap-annotate__label" htmlFor={`pc-gap-reason-${fingerprint}`}>
              Reason (one sentence)
            </label>
            <input
              className="pc-gap-annotate__input"
              id={`pc-gap-reason-${fingerprint}`}
              name="reason"
              type="text"
              maxLength={400}
              defaultValue={annotation?.reason ?? ''}
            />

            <label className="pc-gap-annotate__label" htmlFor={`pc-gap-note-${fingerprint}`}>
              Note
            </label>
            <textarea
              className="pc-gap-annotate__textarea"
              id={`pc-gap-note-${fingerprint}`}
              name="note"
              rows={4}
              maxLength={2000}
              defaultValue={annotation?.note ?? ''}
            />

            <button
              className="pc-gap-annotate__submit pc-rw-button pc-rw-button--primary"
              type="submit"
            >
              Save this note
            </button>

            <p className="pc-gap-note">
              Marking a finding does not remove it from this page. It stays in the list with your
              decision beside it, and the filters above let you look past it when you want to.
            </p>
          </form>
        ) : (
          <p className="pc-gap-note">
            Notes on findings can be written by a builder on this project. You are reading this
            project in a role that does not include that.
          </p>
        )}
      </div>
    </details>
  );
}
