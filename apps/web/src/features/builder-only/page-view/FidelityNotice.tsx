import * as React from 'react';

import { fidelityHeadline, type FidelityReading } from './fidelity';
import type { ReconstructionStatus } from './reconstruction-status';

/**
 * What a reader is told before they start believing the page.
 *
 * Compact by default, because a permanent wall of caveats over someone's own
 * application is a wall they learn to look past, and a caveat that is looked
 * past is worse than none — it has bought trust it is no longer earning.
 *
 * So the surface is one sentence in plain language, and the detail is one
 * click away. The detail is per dimension, never a single score: strong
 * structure must not be allowed to average away weak styling, because the
 * reader cannot see the difference from the screen and a combined number is
 * exactly what would hide it.
 *
 * Status is carried alongside rather than folded in. "Reconstructed with parts
 * unresolved" and "this reconstruction is from an older commit" are different
 * warnings and a reader needs to act on them differently.
 */
export interface FidelityNoticeProps {
  readonly status: ReconstructionStatus;
  readonly readings: readonly FidelityReading[];
  readonly limitationCodes?: readonly string[];
  /** How many drawn elements are not established, for the one-line summary. */
  readonly unresolvedCount?: number;
}

const TONE_WORDS: Readonly<Record<ReconstructionStatus['tone'], string>> = {
  OK: 'Reconstructed',
  PARTIAL: 'Partial',
  BLOCKED: 'Unavailable',
};

const STATE_WORDS: Readonly<Record<FidelityReading['state'], string>> = {
  COMPLETE: 'Complete',
  PARTIAL: 'Partial',
  NONE: 'Nothing established',
  NOT_APPLICABLE: 'Not applicable',
};

export function FidelityNotice(props: FidelityNoticeProps): React.JSX.Element {
  const { status, readings } = props;
  const limitationCodes = props.limitationCodes ?? status.limitationCodes;

  return (
    <section
      className={`pc-pv-fidelity pc-pv-fidelity--${status.tone.toLowerCase()}`}
      aria-label="Reconstruction fidelity"
    >
      {/* One line by default. The page is the subject of this screen; the
          analysis of it is one click away rather than stacked above it. */}
      <details className="pc-pv-fidelity__more">
        <summary className="pc-pv-fidelity__summary pc-pv-fidelity__status">
          {/* The tone is also a word, never only a colour. */}
          <span className="pc-pv-fidelity__tag">Reconstruction: {TONE_WORDS[status.tone]}</span>
          {props.unresolvedCount && props.unresolvedCount > 0 ? (
            <span className="pc-pv-fidelity__count">
              · {props.unresolvedCount === 1 ? '1 item unresolved' : `${props.unresolvedCount} items unresolved`}
            </span>
          ) : null}
        </summary>

        <p className="pc-pv-fidelity__detail">
          <strong>{status.title}.</strong> {status.detail}
        </p>
        <p className="pc-pv-fidelity__headline">{fidelityHeadline(readings)}</p>

        <ul className="pc-pv-fidelity__list">
          {readings.map((reading) => (
            <li className="pc-pv-fidelity__item" key={reading.dimension} data-state={reading.state}>
              <span className="pc-pv-fidelity__name">{reading.label}</span>
              <span className="pc-pv-fidelity__state">{STATE_WORDS[reading.state]}</span>
              <span className="pc-pv-fidelity__question">{reading.question}</span>
              <span className="pc-pv-fidelity__sentence">{reading.summary}</span>
            </li>
          ))}
        </ul>

        {limitationCodes.length > 0 ? (
          <div className="pc-pv-fidelity__codes">
            <p className="pc-pv-fidelity__codestitle">Named limitations for this page</p>
            {/* Verbatim. Inventing friendly copy per code means inventing copy
                for codes this screen has never seen, and a support
                conversation needs the code itself. */}
            <ul className="pc-pv-fidelity__codelist">
              {limitationCodes.map((code) => (
                <li key={code}>{code}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </details>
    </section>
  );
}
