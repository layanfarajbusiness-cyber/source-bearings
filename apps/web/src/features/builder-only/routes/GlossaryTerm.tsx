import * as React from 'react';
import { glossaryEntry } from '@procli/analysis/builder-only/routes';
import type { GlossaryTerm as GlossaryTermKey } from '@procli/analysis/builder-only/routes';

/**
 * A word this product uses, with its meaning within reach.
 *
 * Built on `<details>` rather than on a tooltip, for three reasons that all
 * point the same way. It works without JavaScript, so it is present in the
 * first render rather than after hydration; it is keyboard-operable and
 * announced as a disclosure without any ARIA of our own; and it works on a
 * touch screen, where hover does not exist and a tooltip is simply invisible.
 *
 * The definition is never the only place a term is explained — the sentences
 * around it say the same thing in context. This is for the reader who meets
 * "catch-all" for the first time and needs it now, in place, without leaving
 * the screen they are trying to understand.
 */
export function GlossaryTerm({
  term,
  children,
}: {
  term: GlossaryTermKey;
  children?: React.ReactNode;
}): React.JSX.Element {
  const entry = glossaryEntry(term);

  return (
    <details className="pc-term">
      <summary className="pc-term__word">
        {children ?? entry.label}
        <span className="pc-term__hint" aria-hidden="true">
          ?
        </span>
        <span className="pc-visually-hidden"> — what this means</span>
      </summary>
      <p className="pc-term__definition">{entry.definition}</p>
    </details>
  );
}

/**
 * The same definition inline, where a disclosure would be noise.
 *
 * Used in the inspector, where the sentence is already the explanation and the
 * term only needs marking so a reader knows it is a term of art.
 */
export function GlossaryNote({ term }: { term: GlossaryTermKey }): React.JSX.Element {
  const entry = glossaryEntry(term);

  return (
    <span className="pc-term-note">
      <span className="pc-term-note__label">{entry.label}</span>
      <span className="pc-term-note__definition">{entry.definition}</span>
    </span>
  );
}
