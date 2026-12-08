/**
 * The URL, read into a journey request.
 *
 * Total and closed: a value the catalogue does not recognise is dropped rather
 * than carried through. A filter value forwarded unchecked reaches a
 * comparison that matches nothing, and the page then shows an empty catalogue
 * for an application full of journeys — an honest component rendering a
 * dishonest result because the request was never validated.
 *
 * Parsing is also what makes the surface shareable. The whole view lives in
 * the URL — search, filters, the open journey, the selected step, the
 * storyboard's orientation and zoom, and both ends of a path search — so a
 * link to a storyboard with one step open is a link somebody else opens and
 * sees the same thing.
 */
import {
  DEFAULT_JOURNEY_WINDOW_LIMIT,
  JOURNEY_COMPLETENESS_VALUES,
  JOURNEY_SOURCES,
  MAX_JOURNEY_WINDOW_LIMIT,
} from '@procli/analysis/builder-only/journeys';
import type {
  JourneyCompleteness,
  JourneySort,
  JourneySource,
  JourneyWindowRequest,
} from '@procli/analysis/builder-only/journeys';
import { EXPERIENCE_STATE_KINDS } from '@procli/contracts';
import type { ExperienceStateKind } from '@procli/contracts';

import type { StoryboardOrientation } from '@procli/analysis/builder-only/journeys';

export type JourneyQueryParameters = Readonly<Record<string, string | string[] | undefined>>;

/** The zoom steps the storyboard offers. Discrete, so the URL stays legible. */
export const STORYBOARD_ZOOM_STEPS = [75, 100, 125, 150] as const;

/**
 * Preview size, or the instruction to fit a card to the window.
 *
 * `FIT` is its own value rather than a percentage, because it is not one:
 * a percentage is a fixed size whatever the window is, and fitting is a
 * height the window decides. The two were the same link for a while — a
 * control labelled "Fit to view" that set 75% — which is a promise the
 * interface did not keep on any window it was not written on.
 */
export type StoryboardZoom = (typeof STORYBOARD_ZOOM_STEPS)[number] | 'FIT';

/** How a zoom is written in the URL. */
export function zoomParameterValue(zoom: StoryboardZoom): string | undefined {
  if (zoom === 'FIT') return 'fit';
  return zoom === 100 ? undefined : String(zoom);
}

/**
 * The most of a reader's own words the URL will carry.
 *
 * Bounded because a URL is a transport, not a document store: a note past
 * this length is a sign the reader wanted somewhere else to put it, and an
 * unbounded one makes a link nothing can send. Both are truncated rather than
 * rejected, so a long note still saves what it can instead of vanishing.
 */
export const MAX_SAVED_TITLE_LENGTH = 120;
export const MAX_SAVED_NOTE_LENGTH = 600;

/**
 * A reader's own title and notes for the view they arranged.
 *
 * Kept in its own shape, and never merged into a journey record. The whole
 * destination rests on a reader being able to tell what Source Bearings traced from
 * what somebody wrote down, and a note that reaches the same field as a
 * traced name has destroyed that distinction wherever it is rendered.
 */
export interface SavedJourneyView {
  readonly title?: string;
  readonly note?: string;
}

export interface JourneyQuery {
  readonly request: JourneyWindowRequest;
  readonly searchText: string;
  /** The journey whose storyboard is open, if any. */
  readonly journeyId?: string;
  /** The step whose evidence is open, by 1-based order. */
  readonly stepOrder?: number;
  readonly orientation: StoryboardOrientation;
  readonly zoom: StoryboardZoom;
  /**
   * Both ends of a path search, as the reader gave them.
   *
   * `from` and `to` are text, not ids. A reader types a name or a URL, and
   * turning that into a screen needs the model, which this parser does not
   * have — so it stays text until the screen resolves it, and the resolution
   * is one answer used both to run the search and to say what it ran against.
   */
  readonly explorer: {
    readonly from?: string;
    readonly fromStateId?: string;
    readonly to?: string;
    readonly toStateId?: string;
  };
  /** What the reader called this view, and what they wrote about it. */
  readonly saved: SavedJourneyView;
}

function values(parameter: string | string[] | undefined): string[] {
  if (parameter === undefined) return [];
  return Array.isArray(parameter) ? parameter : [parameter];
}

function single(parameter: string | string[] | undefined): string | undefined {
  return values(parameter)[0];
}

function only<T extends string>(candidates: readonly T[], given: readonly string[]): T[] {
  return candidates.filter((candidate) => given.includes(candidate));
}

/** A reader's own text, trimmed and capped. Empty becomes absent. */
function bounded(given: string | undefined, cap: number): string | undefined {
  const trimmed = given?.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, cap);
}

function positiveInteger(given: string | undefined, fallback: number, cap: number): number {
  const parsed = Number.parseInt(given ?? '', 10);
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return Math.min(parsed, cap);
}

export function parseJourneyQuery(parameters: JourneyQueryParameters): JourneyQuery {
  const searchText = single(parameters.q)?.trim() ?? '';

  const completeness = only<JourneyCompleteness>(
    [...JOURNEY_COMPLETENESS_VALUES],
    values(parameters.state),
  );
  const sources = only<JourneySource>([...JOURNEY_SOURCES], values(parameters.source));
  const stateKinds = only<ExperienceStateKind>(
    [...EXPERIENCE_STATE_KINDS],
    values(parameters.screenstate),
  );

  const sortParameter = single(parameters.sort);
  const sort: JourneySort =
    sortParameter === 'length' ? 'LENGTH' : sortParameter === 'name' ? 'NAME' : 'COMPLETENESS';

  const zoomGiven = single(parameters.zoom)?.trim().toLowerCase();
  const zoomParameter = Number.parseInt(zoomGiven ?? '', 10);
  const zoom: StoryboardZoom =
    zoomGiven === 'fit'
      ? 'FIT'
      : (STORYBOARD_ZOOM_STEPS as readonly number[]).includes(zoomParameter)
        ? (zoomParameter as StoryboardZoom)
        : 100;

  const stepParameter = Number.parseInt(single(parameters.step) ?? '', 10);

  return {
    request: {
      query: searchText.length > 0 ? searchText : undefined,
      filters: {
        completeness,
        sources,
        stateKinds,
        applicationSubjectIds: values(parameters.app).filter((value) => value.length > 0),
        actors: values(parameters.actor).filter((value) => value.length > 0),
        routeText: single(parameters.route)?.trim() || undefined,
        onlyUnresolved: single(parameters.unresolved) === '1',
      },
      sort,
      offset: positiveInteger(single(parameters.offset), 0, Number.MAX_SAFE_INTEGER),
      limit: positiveInteger(
        single(parameters.limit),
        DEFAULT_JOURNEY_WINDOW_LIMIT,
        MAX_JOURNEY_WINDOW_LIMIT,
      ),
    },
    searchText,
    journeyId: single(parameters.journey),
    stepOrder: Number.isFinite(stepParameter) && stepParameter > 0 ? stepParameter : undefined,
    // Left to right unless the reader asked otherwise: a journey is read like
    // a sentence, and a row of cards keeps the whole path on one screen. The
    // old `horizontal` value still parses, so links made before stay good.
    orientation: single(parameters.layout) === 'vertical' ? 'VERTICAL' : 'HORIZONTAL',
    zoom,
    saved: {
      title: bounded(single(parameters.title), MAX_SAVED_TITLE_LENGTH),
      note: bounded(single(parameters.note), MAX_SAVED_NOTE_LENGTH),
    },
    explorer: {
      from: single(parameters.from),
      fromStateId: single(parameters.fromstate),
      to: single(parameters.to),
      toStateId: single(parameters.tostate),
    },
  };
}

/**
 * A link back to this page with some parameters changed.
 *
 * Built from the parameters already parsed rather than from the request, so a
 * reader's own search text survives a click on a filter unchanged. A change to
 * `undefined` removes the parameter, which is how a control clears itself.
 */
export function journeyHref(
  basePath: string,
  parameters: JourneyQueryParameters,
  changes: Readonly<Record<string, string | undefined>>,
): string {
  const search = new URLSearchParams();

  for (const [key, value] of Object.entries(parameters)) {
    if (key in changes) continue;
    for (const entry of values(value)) search.append(key, entry);
  }

  for (const [key, value] of Object.entries(changes)) {
    if (value !== undefined) search.append(key, value);
  }

  search.sort();
  const serialized = search.toString();
  return serialized ? `${basePath}?${serialized}` : basePath;
}

/**
 * A link that adds or removes one value of a repeatable parameter.
 *
 * Multi-valued because a reader compares two completeness classes at once, and
 * a URL that could hold only one would clear the previous choice on every
 * click. Paging resets, because the second page of one filter is rarely the
 * page the reader wants of another.
 */
export function toggleValueHref(
  basePath: string,
  parameters: JourneyQueryParameters,
  key: string,
  value: string,
): string {
  const current = new Set(values(parameters[key]));
  if (current.has(value)) current.delete(value);
  else current.add(value);

  const search = new URLSearchParams();

  for (const [parameter, parameterValue] of Object.entries(parameters)) {
    if (parameter === key || parameter === 'offset') continue;
    for (const entry of values(parameterValue)) search.append(parameter, entry);
  }

  for (const entry of [...current].sort()) search.append(key, entry);

  search.sort();
  const serialized = search.toString();
  return serialized ? `${basePath}?${serialized}` : basePath;
}
