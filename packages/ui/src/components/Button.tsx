import * as React from 'react';

export type ButtonVariant =
  /** Yellow pill — the one obvious next action on a page. */
  | 'primary'
  /** Pale yellow pill — a secondary action of the same family. */
  | 'secondary'
  /** White pill — neutral action on a dark surface. */
  | 'onDark'
  /** Bordered pill on a light surface. */
  | 'quiet'
  /** Text-only. */
  | 'ghost';

export type ButtonSize = 'sm' | 'md' | 'lg';

interface CommonProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Leading glyph, usually an icon. */
  icon?: React.ReactNode;
  /** Explains why the control is unavailable; renders as the accessible title. */
  disabledReason?: string;
  className?: string;
  children: React.ReactNode;
}

type ButtonProps = CommonProps &
  Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'children'>;

type LinkButtonProps = CommonProps &
  Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, 'className' | 'children'> & {
    href: string;
  };

function classes(variant: ButtonVariant, size: ButtonSize, className?: string): string {
  return ['pc-button', `pc-button--${variant}`, `pc-button--${size}`, className]
    .filter(Boolean)
    .join(' ');
}

/** A pill button. Use `primary` at most once per page region. */
export function Button({
  variant = 'quiet',
  size = 'md',
  icon,
  disabledReason,
  className,
  children,
  ...rest
}: ButtonProps): React.JSX.Element {
  return (
    <button
      type="button"
      className={classes(variant, size, className)}
      title={disabledReason}
      aria-disabled={disabledReason ? true : undefined}
      disabled={disabledReason ? true : rest.disabled}
      {...rest}
    >
      {icon ? (
        <span className="pc-button__icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <span>{children}</span>
    </button>
  );
}

/** The same pill, rendered as a link for pure navigation. */
export function LinkButton({
  variant = 'quiet',
  size = 'md',
  icon,
  disabledReason,
  className,
  children,
  ...rest
}: LinkButtonProps): React.JSX.Element {
  return (
    <a className={classes(variant, size, className)} title={disabledReason} {...rest}>
      {icon ? (
        <span className="pc-button__icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <span>{children}</span>
    </a>
  );
}
