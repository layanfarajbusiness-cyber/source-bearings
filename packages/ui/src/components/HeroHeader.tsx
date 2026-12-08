import * as React from 'react';

interface HeroHeaderProps {
  /** The page's question or subject, set large and tight. */
  title: string;
  /** One sentence describing exactly what this page answers. */
  description?: string;
  /** Short contextual chips: scope, snapshot, freshness. */
  meta?: React.ReactNode;
  /** Explains the page in more depth behind an info affordance. */
  help?: string;
  actions?: React.ReactNode;
  /** Rendered under the actions — used for the posture summary line. */
  footer?: React.ReactNode;
}

/**
 * The black banner at the top of every workspace page. It carries the page's
 * purpose and its primary actions, and nothing that changes with filters.
 */
export function HeroHeader({
  title,
  description,
  meta,
  help,
  actions,
  footer,
}: HeroHeaderProps): React.JSX.Element {
  return (
    <header className="pc-hero">
      <div className="pc-hero__glow" aria-hidden="true" />
      <div className="pc-hero__content">
        <div className="pc-hero__headline">
          <h1 className="pc-hero__title">
            {title}
            {help ? (
              <span className="pc-hero__help" title={help} role="img" aria-label={help}>
                i
              </span>
            ) : null}
          </h1>
          {description ? <p className="pc-hero__description">{description}</p> : null}
          {meta ? <div className="pc-hero__meta">{meta}</div> : null}
        </div>
        {actions ? <div className="pc-hero__actions">{actions}</div> : null}
      </div>
      {footer ? <div className="pc-hero__footer">{footer}</div> : null}
    </header>
  );
}
