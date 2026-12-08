import * as React from 'react';

import {
  MAX_SAVED_NOTE_LENGTH,
  MAX_SAVED_TITLE_LENGTH,
  journeyHref,
  type JourneyQueryParameters,
  type SavedJourneyView,
} from './query';

/**
 * A reader's own title and notes for the view they arranged.
 *
 * Kept deliberately apart from everything else on the page. A journey's name
 * is either something Source Bearings traced — neutral, describing the route sequence
 * and claiming nothing about intent — or something somebody declared in the
 * source, and the reader being able to tell those apart is most of what this
 * destination is for. A note typed into a browser is a third thing, and it
 * must never arrive looking like either of the first two.
 *
 * So it does not rename the journey, does not join the catalogue, does not
 * reach the Experience Model, and says on its face that it is not analysis.
 * The traced name stays visible on the storyboard above it.
 *
 * The view is saved in the URL rather than in a store. Everything else about
 * this page already lives there — the endpoints, the open journey, the step,
 * the layout — so a titled view is a link a reader can send or bookmark, and
 * the alternative would be a second persistence surface with its own
 * authorization story for text that never touches the analysis. It is stated
 * on the panel, because "saved" meaning "in this link" is a promise a reader
 * should not have to discover by losing something.
 */
export function SavedPathView({
  basePath,
  parameters,
  saved,
  /** The journey this view describes, named as Source Bearings traced it. */
  tracedName,
}: {
  basePath: string;
  parameters: JourneyQueryParameters;
  saved: SavedJourneyView;
  tracedName?: string;
}): React.JSX.Element {
  const hasNotes = Boolean(saved.title || saved.note);

  return (
    <section className="pc-rw-panel pc-jn-saved" aria-labelledby="pc-saved-heading">
      <header className="pc-rw-panel__bar">
        <h2 className="pc-rw-panel__bartitle" id="pc-saved-heading">
          {saved.title ?? 'Save this view'}
        </h2>
        <p className="pc-jn-saved__intro">
          Your own title and notes for the path on screen. They are yours, not Source Bearings&rsquo;s:
          nothing here is part of the analysis, and nothing here changes what was traced.
        </p>
      </header>
      <div className="pc-jn-saved__body">
        {hasNotes ? (
          <div className="pc-saved-view" role="note">
            <p className="pc-saved-view__badge">Written by you — not part of the analysis</p>
            {saved.note ? <p className="pc-saved-view__note">{saved.note}</p> : null}
            {tracedName ? (
              <p className="pc-saved-view__traced">
                Source Bearings traced this path as “{tracedName}”. That name is what the source supports;
                the one above it is yours.
              </p>
            ) : null}
          </div>
        ) : null}

        <form className="pc-saved-view__form" method="get" action={basePath}>
          {Object.entries(parameters)
            .filter(([key]) => !['title', 'note'].includes(key))
            .flatMap(([key, value]) =>
              (Array.isArray(value) ? value : value === undefined ? [] : [value]).map(
                (entry, position) => (
                  <input key={`${key}-${position}`} type="hidden" name={key} value={entry} />
                ),
              ),
            )}

          <div className="pc-saved-view__field">
            <label className="pc-saved-view__label" htmlFor="pc-saved-title">
              Title for this view
            </label>
            <input
              className="pc-saved-view__input"
              id="pc-saved-title"
              name="title"
              type="text"
              maxLength={MAX_SAVED_TITLE_LENGTH}
              defaultValue={saved.title ?? ''}
              placeholder="What you want to call this path"
            />
          </div>

          <div className="pc-saved-view__field">
            <label className="pc-saved-view__label" htmlFor="pc-saved-note">
              Your notes
            </label>
            <textarea
              className="pc-saved-view__textarea"
              id="pc-saved-note"
              name="note"
              rows={3}
              maxLength={MAX_SAVED_NOTE_LENGTH}
              defaultValue={saved.note ?? ''}
              placeholder="Why this path matters, what to check, who to ask"
            />
          </div>

          <div className="pc-saved-view__actions">
            <button className="pc-saved-view__submit" type="submit">
              Save to this link
            </button>
            {hasNotes ? (
              <a
                className="pc-saved-view__clear"
                href={journeyHref(basePath, parameters, { title: undefined, note: undefined })}
              >
                Clear
              </a>
            ) : null}
          </div>

          <p className="pc-saved-view__hint">
            Saving puts your words in this page’s address, so the link you copy carries them.
            Nothing is stored against the project, and nobody without the link sees them.
          </p>
        </form>
      </div>
    </section>
  );
}
