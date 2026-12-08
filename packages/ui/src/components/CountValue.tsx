import * as React from 'react';
import type { CountState } from '@procli/contracts';

interface CountValueProps {
  count: number | null;
  countState: CountState;
  /** Optional word rendered after a known count, e.g. "blockers". */
  unit?: string;
}

const UNKNOWN_LABEL: Record<Exclude<CountState, 'KNOWN'>, string> = {
  PARTIAL: 'Partial',
  UNAVAILABLE: 'Unavailable',
};

/**
 * Renders a count, or the reason it cannot be trusted.
 *
 * A partial or unavailable count is never rendered as `0` — a failed or
 * incomplete analysis must not read as a clean result.
 */
export function CountValue({ count, countState, unit }: CountValueProps): React.JSX.Element {
  if (countState !== 'KNOWN' || count === null) {
    const label = UNKNOWN_LABEL[countState === 'KNOWN' ? 'UNAVAILABLE' : countState];
    return <span className="pc-count pc-count--unknown">{label}</span>;
  }

  return (
    <span className="pc-count">
      {count.toLocaleString()}
      {unit ? <span className="pc-count__unit"> {unit}</span> : null}
    </span>
  );
}
