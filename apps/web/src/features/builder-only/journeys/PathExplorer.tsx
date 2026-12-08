import * as React from 'react';
import type {
  PathExplorerResult,
  ScreenLookupResult,
  ScreenSuggestionSet,
} from '@procli/analysis/builder-only/journeys';

import { journeyHref, type JourneyQueryParameters } from './query';

/**
 * "Can a person get from here to there?"
 *
 * Two endpoints, each optionally narrowed to a state, and a button. The
 * endpoints are typed rather than picked from a list of every screen: a
 * `<select>` holding two thousand options is the whole route table shipped to
 * draw one control, and it is unusable besides. A bounded datalist gives
 * type-ahead without script, and anything not offered can still be typed,
 * because the lookup behind it does not care whether it was suggested.
 *
 * What the reader types is resolved on the server against screen ids, URLs and
 * names. It is never rounded: `/car` does not become `/cart`, and text several
 * screens contain comes back as several rather than as a choice made for them.
 * An endpoint that did not resolve is its own answer, said before any claim
 * about paths — a search reported against the wrong pair of screens is worse
 * than a search that did not run.
 *
 * The answer itself distinguishes two sentences that look the same on screen
 * and are not the same claim. "No path exists" means everything reachable was
 * explored and the destination was not among it. "Source Bearings could not establish a
 * path" means the search ran into destinations it could not follow, or its own
 * limit, and stopped. Only the first is a statement about the application.
 *
 * The form is a GET with hidden fields, so the result is a URL somebody can
 * send, the back button works, and nothing here needs JavaScript to run.
 *
 * It is the catalogue's secondary panel, beside the list rather than above
 * it: most readers come to open a journey, and a search is the way in for the
 * ones whose journey is not in the list.
 */
export interface PathExplorerProps {
  readonly basePath: string;
  readonly parameters: JourneyQueryParameters;
  /** Screens offered for type-ahead. Bounded; anything may still be typed. */
  readonly suggestions: ScreenSuggestionSet;
  /** What the reader typed for each end, and what it resolved to. */
  readonly from: ScreenLookupResult;
  readonly to: ScreenLookupResult;
  /** The states of each resolved endpoint. Empty until one resolves. */
  readonly fromStates: readonly { readonly stateId: string; readonly label: string }[];
  readonly toStates: readonly { readonly stateId: string; readonly label: string }[];
  readonly selection: {
    readonly fromStateId?: string;
    readonly toStateId?: string;
  };
  readonly result?: PathExplorerResult;
  /** Evidenced places to start, offered as suggestions. */
  readonly suggestedEntryScreenIds: readonly string[];
}

export function PathExplorer({
  basePath,
  parameters,
  suggestions,
  from,
  to,
  fromStates,
  toStates,
  selection,
  result,
  suggestedEntryScreenIds,
}: PathExplorerProps): React.JSX.Element {
  const entryPoints = suggestions.suggestions
    .filter((screen) => suggestedEntryScreenIds.includes(screen.screenId))
    .slice(0, 5);

  return (
    <section className="pc-rw-panel pc-jn-explorer" aria-labelledby="pc-path-title">
      <header className="pc-rw-panel__bar">
        <h2 className="pc-rw-panel__bartitle" id="pc-path-title">
          Find a path
        </h2>
      </header>
      <div className="pc-jn-explorer__body">
        <p className="pc-jn-explorer__intro">
          Choose where a person starts and where you want them to end up. Source Bearings answers from the
          transitions it already established — it does not run your application to find out.
        </p>
        <form className="pc-path-explorer" method="get" action={basePath}>
          {Object.entries(parameters)
            .filter(([key]) => !['from', 'to', 'fromstate', 'tostate', 'offset'].includes(key))
            .flatMap(([key, value]) =>
              (Array.isArray(value) ? value : value === undefined ? [] : [value]).map(
                (entry, position) => (
                  <input key={`${key}-${position}`} type="hidden" name={key} value={entry} />
                ),
              ),
            )}

          <Endpoint
            id="pc-path-from"
            name="from"
            stateName="fromstate"
            label="Starting screen"
            stateLabel="Starting state (optional)"
            anyStateLabel="Any state it can be drawn in"
            lookup={from}
            states={fromStates}
            selectedStateId={selection.fromStateId}
          />

          <Endpoint
            id="pc-path-to"
            name="to"
            stateName="tostate"
            label="Destination screen"
            stateLabel="Destination state (optional)"
            anyStateLabel="Any state it can be drawn in"
            lookup={to}
            states={toStates}
            selectedStateId={selection.toStateId}
          />

          <datalist id="pc-path-screens">
            {suggestions.suggestions.map((screen) => (
              <option key={screen.screenId} value={screen.label} />
            ))}
          </datalist>

          <p className="pc-path-explorer__hint">
            {suggestions.truncated
              ? `${suggestions.suggestions.length} of ${suggestions.total} screens are suggested as you type. Any other screen in this application can still be typed — a name, or a URL such as /checkout.`
              : 'Type a screen name or a URL such as /checkout. Every screen in this application is suggested as you type.'}
          </p>

          <div className="pc-path-explorer__actions">
            <button className="pc-path-explorer__submit" type="submit">
              Find the path
            </button>
            <a
              className="pc-path-explorer__reset"
              href={journeyHref(basePath, parameters, {
                from: undefined,
                to: undefined,
                fromstate: undefined,
                tostate: undefined,
                journey: undefined,
                step: undefined,
              })}
            >
              Reset
            </a>
            {from.screenId && to.screenId ? (
              <a
                className="pc-path-explorer__reverse"
                href={journeyHref(basePath, parameters, {
                  from: to.screenId,
                  to: from.screenId,
                  fromstate: selection.toStateId,
                  tostate: selection.fromStateId,
                  journey: undefined,
                  step: undefined,
                })}
              >
                Search the other way round
              </a>
            ) : null}
          </div>
        </form>

        <EndpointAnswer
          basePath={basePath}
          parameters={parameters}
          lookup={from}
          field="from"
          which="starting screen"
        />
        <EndpointAnswer
          basePath={basePath}
          parameters={parameters}
          lookup={to}
          field="to"
          which="destination screen"
        />

        {entryPoints.length > 0 && from.outcome === 'ABSENT' ? (
          <div className="pc-path-explorer__suggestions">
            <p className="pc-path-explorer__suggestions-title">Evidenced places to start</p>
            <ul className="pc-path-explorer__suggestions-list">
              {entryPoints.map((screen) => (
                <li key={screen.screenId}>
                  <a
                    href={journeyHref(basePath, parameters, {
                      from: screen.screenId,
                      fromstate: undefined,
                      journey: undefined,
                      step: undefined,
                    })}
                  >
                    {screen.routePattern ?? screen.humanName}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {result ? <PathAnswer result={result} /> : null}
      </div>
    </section>
  );
}

/**
 * One end of the search: the screen, and the state to narrow it to.
 *
 * The state select is rendered whether or not the screen has resolved. An
 * option list that appears only once the screen is chosen looks like a control
 * that is not there, and a reader who cannot see it never learns the search
 * can be narrowed at all.
 */
function Endpoint({
  id,
  name,
  stateName,
  label,
  stateLabel,
  anyStateLabel,
  lookup,
  states,
  selectedStateId,
}: {
  id: string;
  name: string;
  stateName: string;
  label: string;
  stateLabel: string;
  anyStateLabel: string;
  lookup: ScreenLookupResult;
  states: readonly { readonly stateId: string; readonly label: string }[];
  selectedStateId?: string;
}): React.JSX.Element {
  return (
    <div className="pc-path-explorer__field">
      <label className="pc-path-explorer__label" htmlFor={id}>
        {label}
      </label>
      <input
        className="pc-path-explorer__input"
        id={id}
        name={name}
        type="text"
        list="pc-path-screens"
        autoComplete="off"
        placeholder="Screen name or URL"
        // The resolved label rather than the raw text, so a reader who
        // followed a link sees a screen name in the box instead of the
        // screen id the link carried.
        defaultValue={lookup.label ?? lookup.given}
        aria-describedby={`${id}-answer`}
      />

      <label className="pc-path-explorer__label" htmlFor={`${id}-state`}>
        {stateLabel}
      </label>
      <select
        className="pc-path-explorer__select"
        id={`${id}-state`}
        name={stateName}
        defaultValue={selectedStateId ?? ''}
      >
        <option value="">
          {states.length === 0
            ? 'Choose a screen first, then its states appear here'
            : anyStateLabel}
        </option>
        {states.map((state) => (
          <option key={state.stateId} value={state.stateId}>
            {state.label}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * What became of one endpoint.
 *
 * Said before anything about paths. A search answered against a screen the
 * reader did not choose produces a true sentence about the wrong pair, and
 * nothing on the page would give that away.
 */
function EndpointAnswer({
  basePath,
  parameters,
  lookup,
  field,
  which,
}: {
  basePath: string;
  parameters: JourneyQueryParameters;
  lookup: ScreenLookupResult;
  field: 'from' | 'to';
  which: string;
}): React.JSX.Element | null {
  if (lookup.outcome === 'ABSENT' || lookup.outcome === 'RESOLVED') {
    if (lookup.outcome === 'RESOLVED' && lookup.matchedBy === 'CONTAINS') {
      return (
        <p className="pc-path-explorer__answer" id={`pc-path-${field}-answer`} role="status">
          One screen contains “{lookup.given}”, so that is the {which} this search used. Type the
          URL if you meant a different one.
        </p>
      );
    }
    return null;
  }

  if (lookup.outcome === 'NOT_RECOGNISED') {
    return (
      <p className="pc-path-explorer__answer" id={`pc-path-${field}-answer`} role="status">
        No screen in this commit matches “{lookup.given}”, so no {which} was chosen and no search
        was run. Nothing here says a path does or does not exist.
      </p>
    );
  }

  return (
    <div className="pc-path-explorer__answer" id={`pc-path-${field}-answer`} role="status">
      <p>
        More than one screen matches “{lookup.given}”, and choosing between them would be a guess.
        Pick the {which} you meant:
      </p>
      <ul className="pc-path-explorer__answer-list">
        {lookup.candidates.map((candidate) => (
          <li key={candidate.screenId}>
            <a
              href={journeyHref(basePath, parameters, {
                [field]: candidate.screenId,
                // The state belonged to whatever this end used to be. Left
                // behind, it would narrow the search to a state of another
                // screen entirely.
                [field === 'from' ? 'fromstate' : 'tostate']: undefined,
                journey: undefined,
                step: undefined,
              })}
            >
              {candidate.label}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

function PathAnswer({ result }: { result: PathExplorerResult }): React.JSX.Element {
  if (result.outcome === 'ENDPOINT_UNKNOWN') {
    return (
      <p className="pc-path-explorer__answer" role="status">
        One of the screens you chose is not in this snapshot. It may have been renamed or removed
        since the link you followed was made.
      </p>
    );
  }

  if (result.outcome === 'NO_PATH_EXISTS') {
    return (
      <p className="pc-path-explorer__answer" role="status">
        No path exists between these screens. Everything reachable from the starting screen was
        explored, and the destination was not among it.
      </p>
    );
  }

  if (result.outcome === 'NOT_ESTABLISHED') {
    return (
      <div className="pc-path-explorer__answer" role="status">
        <p>
          Source Bearings could not establish a path between these screens. That is not the same as saying
          there is none — the search met destinations it could not follow, or reached its own
          limit, and stopped.
        </p>
        <ul className="pc-path-explorer__answer-list">
          {result.unresolvedEncountered > 0 ? (
            <li>
              {result.unresolvedEncountered} destination
              {result.unresolvedEncountered === 1 ? '' : 's'} on the way could not be resolved.
            </li>
          ) : null}
          {result.truncated ? <li>The search stopped at its depth limit.</li> : null}
        </ul>
      </div>
    );
  }

  return (
    <div className="pc-path-explorer__answer" role="status">
      <p>
        {result.paths.length} evidenced {result.paths.length === 1 ? 'path' : 'paths'} found.
        Shortest first.
      </p>
      <ul className="pc-path-explorer__answer-list">
        {result.crossedAccessBoundary ? (
          <li>This path crosses a screen bound to an access check.</li>
        ) : null}
        {result.crossedAsynchronousBoundary ? (
          <li>This path crosses a hand-off to background work.</li>
        ) : null}
        {result.cyclesEncountered ? (
          <li>A loop was found on the way and is not unrolled.</li>
        ) : null}
        {result.truncated ? (
          <li>More alternatives exist than were returned; the search was bounded.</li>
        ) : null}
      </ul>
    </div>
  );
}
