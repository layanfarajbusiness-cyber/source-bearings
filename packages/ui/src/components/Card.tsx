import * as React from 'react';

interface CardProps {
  /** Tightens padding for dense queue surfaces. */
  density?: 'comfortable' | 'compact';
  tone?: 'default' | 'raised' | 'outlined';
  className?: string;
  children: React.ReactNode;
}

/** The white rounded surface everything in the workspace sits on. */
export function Card({
  density = 'comfortable',
  tone = 'default',
  className,
  children,
}: CardProps): React.JSX.Element {
  return (
    <section
      className={['pc-card', `pc-card--${density}`, `pc-card--${tone}`, className]
        .filter(Boolean)
        .join(' ')}
    >
      {children}
    </section>
  );
}

interface CardHeaderProps {
  title: React.ReactNode;
  /** One sentence saying what the card is for. */
  description?: React.ReactNode;
  /** Small count or badge shown next to the title. */
  adornment?: React.ReactNode;
  actions?: React.ReactNode;
  /** Heading level, so pages keep a correct document outline. */
  as?: 'h2' | 'h3' | 'h4';
}

export function CardHeader({
  title,
  description,
  adornment,
  actions,
  as: Heading = 'h2',
}: CardHeaderProps): React.JSX.Element {
  return (
    <header className="pc-card__header">
      <div className="pc-card__heading">
        <Heading className="pc-card__title">
          {title}
          {adornment ? <span className="pc-card__adornment">{adornment}</span> : null}
        </Heading>
        {description ? <p className="pc-card__description">{description}</p> : null}
      </div>
      {actions ? <div className="pc-card__actions">{actions}</div> : null}
    </header>
  );
}

export function CardBody({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}): React.JSX.Element {
  return <div className={['pc-card__body', className].filter(Boolean).join(' ')}>{children}</div>;
}
