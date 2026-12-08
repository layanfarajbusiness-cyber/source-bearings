import * as React from 'react';

interface EmptyStateProps {
  /** Glyph shown in the soft violet disc. */
  icon?: React.ReactNode;
  title: string;
  /** Why the view is empty and what would populate it. */
  description?: React.ReactNode;
  actions?: React.ReactNode;
  /**
   * Set when the emptiness is not a confirmed clean result — for example when
   * analysis is incomplete. Renders the caution treatment instead of the
   * neutral one, so an empty queue is never mistaken for a passing state.
   */
  caution?: string;
}

/** The centred card shown when a queue has nothing to display. */
export function EmptyState({
  icon,
  title,
  description,
  actions,
  caution,
}: EmptyStateProps): React.JSX.Element {
  return (
    <div className={['pc-empty', caution ? 'pc-empty--caution' : ''].filter(Boolean).join(' ')}>
      <div className="pc-empty__icon" aria-hidden="true">
        {icon ?? '•'}
      </div>
      <h3 className="pc-empty__title">{title}</h3>
      {description ? <p className="pc-empty__description">{description}</p> : null}
      {caution ? <p className="pc-empty__caution">{caution}</p> : null}
      {actions ? <div className="pc-empty__actions">{actions}</div> : null}
    </div>
  );
}

interface PartialStateProps {
  /** The domain that could not be read. */
  unavailableDomain: string;
  explanation: string;
  actions?: React.ReactNode;
}

/** Shown above a section whose data is only partially available. */
export function PartialState({
  unavailableDomain,
  explanation,
  actions,
}: PartialStateProps): React.JSX.Element {
  return (
    <div className="pc-notice pc-notice--warning" role="status">
      <div>
        <p className="pc-notice__title">{unavailableDomain} is unavailable</p>
        <p className="pc-notice__body">{explanation}</p>
      </div>
      {actions ? <div className="pc-notice__actions">{actions}</div> : null}
    </div>
  );
}

interface ErrorStateProps {
  /** Safe error code, safe to show to any role. */
  code: string;
  message: string;
  /**
   * What the server said, when it said something this page cannot know.
   *
   * `message` is curated copy chosen for the code, which is right for the
   * failures a page can anticipate: it turns a status into a next action. It is
   * wrong for the failures where the server holds the only specifics — a
   * misconfigured service lists which variables are missing, and rendering only
   * "its configuration is incomplete" throws that list away and sends the
   * reader hunting for a page that already had the answer.
   *
   * So both are shown: the sentence that says what to do, and underneath it,
   * verbatim, what the server reported.
   */
  detail?: string;
  /** Whether data already on screen remains valid. */
  previousDataValid?: boolean;
  correlationId?: string;
  actions?: React.ReactNode;
}

/** Shown when a section fails to load. */
export function ErrorState({
  code,
  message,
  detail,
  previousDataValid,
  correlationId,
  actions,
}: ErrorStateProps): React.JSX.Element {
  return (
    <div className="pc-notice pc-notice--critical" role="alert">
      <div>
        <p className="pc-notice__title">{message}</p>
        <p className="pc-notice__body">
          {previousDataValid
            ? 'Data already shown remains valid for the selected snapshot.'
            : 'This section could not be loaded, so its counts are unavailable rather than zero.'}
        </p>
        {detail && detail !== message ? <p className="pc-notice__detail">{detail}</p> : null}
        <p className="pc-notice__meta">
          Error {code}
          {correlationId ? ` · Reference ${correlationId}` : ''}
        </p>
      </div>
      {actions ? <div className="pc-notice__actions">{actions}</div> : null}
    </div>
  );
}
