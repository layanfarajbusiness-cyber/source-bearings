import * as React from 'react';
import type { KnowledgeDerivationState } from '@procli/contracts';
import { ROUTE_DERIVATION_LABELS } from '@procli/analysis/builder-only/routes';

/** The one-word reading of a derivation state, for badges and legends. */
export const DERIVATION_WORDS: Readonly<Record<KnowledgeDerivationState, string>> = {
  PROVEN: 'Proven',
  RESOLVED: 'Resolved',
  INFERRED: 'Inferred',
  UNKNOWN: 'Unknown',
  BROKEN: 'Broken',
};

export const DERIVATION_ORDER: readonly KnowledgeDerivationState[] = [
  'PROVEN',
  'RESOLVED',
  'INFERRED',
  'UNKNOWN',
  'BROKEN',
];

/**
 * How firmly something is established, as a word first and a tint second.
 *
 * The word carries the meaning so the badge survives a monochrome screen; the
 * full sentence is in the title for a reader who wants it.
 */
export function DerivationBadge({
  derivation,
}: {
  derivation: KnowledgeDerivationState;
}): React.JSX.Element {
  return (
    <span
      className="pc-rw-badge"
      data-derivation={derivation}
      title={ROUTE_DERIVATION_LABELS[derivation]}
    >
      {DERIVATION_WORDS[derivation]}
    </span>
  );
}
