import * as React from 'react';
import type { Tone } from '../tokens/color';

interface StatusBadgeProps {
  tone?: Tone;
  /** The state, in words. Colour never carries the meaning on its own. */
  children: React.ReactNode;
  /** Longer explanation of the state for assistive technology and hover. */
  description?: string;
  size?: 'sm' | 'md';
}

/** A pill that names a state in text and reinforces it with tone. */
export function StatusBadge({
  tone = 'NEUTRAL',
  children,
  description,
  size = 'md',
}: StatusBadgeProps): React.JSX.Element {
  return (
    <span
      className={`pc-badge pc-badge--${tone.toLowerCase()} pc-badge--${size}`}
      title={description}
    >
      <span className="pc-badge__dot" aria-hidden="true" />
      {children}
    </span>
  );
}
