import * as React from 'react';
import type { JourneyRecord } from '@procli/analysis/builder-only/journeys';

/**
 * How far a journey's evidence reaches, as a word first and a tint second.
 *
 * Completeness is stated as a word rather than a colour. A palette is the
 * fastest way to read a list and the fastest way to make one unreadable for
 * somebody who does not see the difference between two of its greens, so the
 * tint only follows the word and the glyph beside it is decoration.
 */
export const COMPLETENESS_WORDS: Readonly<Record<JourneyRecord['completeness'], string>> = {
  COMPLETE: 'Complete',
  PARTIAL: 'Partial',
  BROKEN: 'Broken',
  UNKNOWN: 'Too little evidence',
};

const COMPLETENESS_GLYPHS: Readonly<Record<JourneyRecord['completeness'], string>> = {
  COMPLETE: '✓',
  PARTIAL: '◐',
  BROKEN: '✕',
  UNKNOWN: '?',
};

export const SOURCE_WORDS: Readonly<Record<JourneyRecord['source'], string>> = {
  EXTRACTED: 'Traced from source',
  DECLARED: 'Declared',
  SELECTED: 'Your path search',
};

export function CompletenessBadge({
  completeness,
}: {
  completeness: JourneyRecord['completeness'];
}): React.JSX.Element {
  return (
    <span className="pc-jn-badge" data-completeness={completeness}>
      <span className="pc-jn-badge__glyph" aria-hidden="true">
        {COMPLETENESS_GLYPHS[completeness]}
      </span>
      {COMPLETENESS_WORDS[completeness]}
    </span>
  );
}
