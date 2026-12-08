import * as React from 'react';

import type { ReconstructionStatus } from './reconstruction-status';

/**
 * The screen a route gets when there is no page to draw.
 *
 * It exists because the alternative is a blank rectangle, and a blank
 * rectangle is the most convincing lie this product can tell: it is
 * indistinguishable from a page that genuinely contains nothing. Every reason
 * a reconstruction is missing gets its own sentence here, and none of them is
 * the absence of one.
 */
export function ReconstructionNotice({
  status,
}: {
  readonly status: ReconstructionStatus;
}): React.JSX.Element {
  return (
    <section
      className={`pc-pv-absent pc-pv-absent--${status.tone.toLowerCase()}`}
      role="status"
      aria-label="Why this page is not drawn"
      data-state={status.state}
    >
      <h2 className="pc-pv-absent__title">{status.title}</h2>
      <p className="pc-pv-absent__detail">{status.detail}</p>
      {status.limitationCodes.length > 0 ? (
        <p className="pc-pv-absent__codes">{status.limitationCodes.join(' · ')}</p>
      ) : null}
    </section>
  );
}
