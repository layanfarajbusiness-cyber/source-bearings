import * as React from 'react';

export interface MetaItem {
  label: string;
  value: React.ReactNode;
  /** Longer explanation shown on hover and to assistive technology. */
  description?: string;
}

/**
 * A compact label/value list used for context chips and detail panels. Rendered
 * as a description list so the pairing survives without visual layout.
 */
export function MetaList({
  items,
  layout = 'inline',
}: {
  items: MetaItem[];
  layout?: 'inline' | 'stacked';
}): React.JSX.Element {
  return (
    <dl className={`pc-meta pc-meta--${layout}`}>
      {items.map((item) => (
        <div className="pc-meta__item" key={item.label} title={item.description}>
          <dt className="pc-meta__label">{item.label}</dt>
          <dd className="pc-meta__value">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A single context chip, e.g. the pinned snapshot on a review package. */
export function Chip({
  icon,
  children,
  tone = 'neutral',
  title,
}: {
  icon?: React.ReactNode;
  children: React.ReactNode;
  tone?: 'neutral' | 'accent' | 'inverse';
  title?: string;
}): React.JSX.Element {
  return (
    <span className={`pc-chip pc-chip--${tone}`} title={title}>
      {icon ? (
        <span className="pc-chip__icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      {children}
    </span>
  );
}
