import * as React from 'react';

import type { GapClassification } from '@procli/contracts';

/**
 * The glyph that sits beside a classification's word.
 *
 * Decoration only, and hidden from assistive technology: the word is always
 * printed next to it, and a reader who cannot see the shape loses nothing. The
 * four shapes differ so a monochrome screen still tells them apart — a cross
 * for a proven defect, a triangle for a concern, an "i" for a fact, and a
 * question mark for what Source Bearings could not settle.
 */
export function ClassificationIcon({
  classification,
  size = 18,
}: {
  classification: GapClassification;
  size?: number;
}): React.JSX.Element {
  return (
    <span className="pc-gaps-icon" data-classification={classification} aria-hidden="true">
      <svg
        viewBox="0 0 24 24"
        width={size}
        height={size}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {classification === 'CONFIRMED_DEFECT' ? (
          <>
            <circle cx="12" cy="12" r="9" />
            <path d="m9 9 6 6M15 9l-6 6" />
          </>
        ) : classification === 'PROBABLE_CONCERN' ? (
          <>
            <path d="M12 4 2.8 19.5h18.4Z" />
            <path d="M12 10v4M12 17h.01" />
          </>
        ) : classification === 'INFORMATIONAL' ? (
          <>
            <circle cx="12" cy="12" r="9" />
            <path d="M12 11v5M12 8h.01" />
          </>
        ) : (
          <>
            <circle cx="12" cy="12" r="9" strokeDasharray="3 3" />
            <path d="M9.8 9.5a2.3 2.3 0 1 1 3.2 2.1c-.6.3-1 .8-1 1.5M12 16.5h.01" />
          </>
        )}
      </svg>
    </span>
  );
}

/** A right-pointing chevron, for rows and tiles that open something. */
export function Chevron(): React.JSX.Element {
  return (
    <span className="pc-gaps-chevron" aria-hidden="true">
      <svg
        viewBox="0 0 24 24"
        width="16"
        height="16"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="m9 6 6 6-6 6" />
      </svg>
    </span>
  );
}
