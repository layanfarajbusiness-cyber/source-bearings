/**
 * Turning what a reader typed into a screen, or saying why it could not be.
 *
 * The path explorer used to offer one `<option>` per screen, which is an
 * unusable control at the scale this phase is measured against — two thousand
 * screens in one dropdown — and a requirement that the reader already knows
 * the technical route name, which is the one thing this product is built so
 * they do not have to.
 *
 * So the endpoint arrives as text and is looked up here. The lookup is
 * deliberately narrow: an id, a URL pattern, a screen name, or a containment
 * match that hits exactly one screen. It never rounds a near-miss to the route
 * beside it — "/order" does not become "/orders" — because a resolver that
 * guesses turns "no path exists between these screens" into a sentence about
 * two screens the reader did not ask about. Several matches are reported as
 * several, and none is reported as none.
 *
 * Suggestions are bounded for the same reason the catalogue is: a datalist
 * holding every screen is the whole route table shipped to draw one text box.
 * What is offered is the evidenced places to start first, then the rest in
 * name order, and the count says how much was left out — the reader can still
 * type anything, because the lookup does not care whether it was suggested.
 */
import type { ExperienceScreenDto } from '@procli/contracts';

import type { JourneyIndex } from './experience-index';

export interface ScreenSuggestion {
  readonly screenId: string;
  /** What the reader sees and may type back: "Checkout — /checkout". */
  readonly label: string;
  readonly routePattern?: string;
  readonly humanName: string;
  /** True where the model records this screen as somewhere a person starts. */
  readonly entryPoint: boolean;
}

export type ScreenLookupOutcome =
  /** Exactly one screen matched. */
  | 'RESOLVED'
  /** Nothing was typed. */
  | 'ABSENT'
  /** Several screens matched and picking one would be a guess. */
  | 'AMBIGUOUS'
  /** Nothing in this snapshot matched the text. */
  | 'NOT_RECOGNISED';

/** How the text was matched, so the interface can say when it was loose. */
export type ScreenMatchKind = 'SCREEN_ID' | 'ROUTE_PATTERN' | 'SCREEN_NAME' | 'LABEL' | 'CONTAINS';

export interface ScreenLookupResult {
  readonly outcome: ScreenLookupOutcome;
  readonly screenId?: string;
  readonly matchedBy?: ScreenMatchKind;
  /**
   * The resolved screen's label, for a control to show instead of the text.
   *
   * A reader who followed a link gave no text at all — the link carries a
   * screen id — and echoing that id back leaves `exp_screen:sub_3c113cf0` in
   * a box that is supposed to hold a screen name.
   */
  readonly label?: string;
  /** The screens that matched, when more than one did. Bounded. */
  readonly candidates: readonly ScreenSuggestion[];
  /** The text as given, so an interface can quote what it could not match. */
  readonly given: string;
}

/** The most candidates an ambiguous answer names before it stops listing. */
export const MAX_SCREEN_CANDIDATES = 10;

/** The most screens a picker offers. Typing something else still works. */
export const DEFAULT_SCREEN_SUGGESTIONS = 50;

export function screenLabel(screen: ExperienceScreenDto): string {
  return screen.routePattern ? `${screen.humanName} — ${screen.routePattern}` : screen.humanName;
}

function suggestionOf(screen: ExperienceScreenDto, entryPoints: ReadonlySet<string>): ScreenSuggestion {
  return {
    screenId: screen.id,
    label: screenLabel(screen),
    routePattern: screen.routePattern,
    humanName: screen.humanName,
    entryPoint: entryPoints.has(screen.id),
  };
}

/**
 * A URL as it compares.
 *
 * Case and a trailing slash never select a different route, and the root is
 * not a trailing slash to be stripped — `/` losing its slash becomes the empty
 * string, which matches everything.
 */
function normalizePattern(value: string): string {
  const trimmed = value.trim().toLowerCase();
  if (trimmed === '/' || trimmed.length === 0) return trimmed;
  return trimmed.endsWith('/') ? trimmed.slice(0, -1) : trimmed;
}

export interface ScreenSuggestionSet {
  readonly suggestions: readonly ScreenSuggestion[];
  readonly total: number;
  readonly truncated: boolean;
}

/**
 * The screens a picker offers, entry points first.
 *
 * Deterministic on every run: entry points in name order, then everything
 * else in name order. A picker whose suggestions move between renders is a
 * picker a reader cannot learn.
 */
export function screenSuggestions(
  index: JourneyIndex,
  limit: number = DEFAULT_SCREEN_SUGGESTIONS,
): ScreenSuggestionSet {
  const entryPoints = new Set(index.model.entryPoints.map((entry) => entry.screenId));

  const byName = (left: ScreenSuggestion, right: ScreenSuggestion): number =>
    left.label.localeCompare(right.label);

  const all = index.model.screens.map((screen) => suggestionOf(screen, entryPoints));
  const ordered = [
    ...all.filter((entry) => entry.entryPoint).sort(byName),
    ...all.filter((entry) => !entry.entryPoint).sort(byName),
  ];

  return {
    suggestions: ordered.slice(0, Math.max(0, limit)),
    total: ordered.length,
    truncated: ordered.length > Math.max(0, limit),
  };
}

/**
 * Look one endpoint up.
 *
 * The order is strongest evidence first. Anything that matched exactly wins
 * over anything that merely contained the text, so a screen literally called
 * `/orders` is never lost to a containment match on `/orders/[orderId]`.
 */
export function lookupScreen(index: JourneyIndex, given: string | undefined): ScreenLookupResult {
  const text = (given ?? '').trim();
  if (text.length === 0) {
    return { outcome: 'ABSENT', candidates: [], given: '' };
  }

  const entryPoints = new Set(index.model.entryPoints.map((entry) => entry.screenId));
  const screens = index.model.screens;

  const byId = index.screensById.get(text);
  if (byId) {
    return {
      outcome: 'RESOLVED',
      screenId: byId.id,
      matchedBy: 'SCREEN_ID',
      label: screenLabel(byId),
      candidates: [],
      given: text,
    };
  }

  const lower = text.toLowerCase();
  const pattern = normalizePattern(text);

  const exact: ReadonlyArray<readonly [ScreenMatchKind, (screen: ExperienceScreenDto) => boolean]> = [
    ['ROUTE_PATTERN', (screen) => screen.routePattern !== undefined && normalizePattern(screen.routePattern) === pattern],
    ['SCREEN_NAME', (screen) => screen.humanName.toLowerCase() === lower],
    ['LABEL', (screen) => screenLabel(screen).toLowerCase() === lower],
  ];

  for (const [matchedBy, matches] of exact) {
    const hits = screens.filter(matches);
    if (hits.length === 1) {
      return {
        outcome: 'RESOLVED',
        screenId: hits[0]!.id,
        matchedBy,
        label: screenLabel(hits[0]!),
        candidates: [],
        given: text,
      };
    }
    if (hits.length > 1) {
      return {
        outcome: 'AMBIGUOUS',
        matchedBy,
        candidates: hits.slice(0, MAX_SCREEN_CANDIDATES).map((screen) => suggestionOf(screen, entryPoints)),
        given: text,
      };
    }
  }

  // A URL is never matched loosely. `/car` is contained in `/cart`, and
  // resolving it would round a near-miss to the route beside it — the exact
  // failure the destination resolver upstream refuses, reproduced in a
  // control where the reader would never see it happen.
  if (text.startsWith('/')) {
    return { outcome: 'NOT_RECOGNISED', candidates: [], given: text };
  }

  // Containment, and only where it hits one screen. Two screens containing
  // the text are two answers, and choosing between them here would put a
  // guess at the start of a path the reader then reads as evidence.
  const contains = screens.filter((screen) =>
    screenLabel(screen).toLowerCase().includes(lower),
  );

  if (contains.length === 1) {
    return {
      outcome: 'RESOLVED',
      screenId: contains[0]!.id,
      matchedBy: 'CONTAINS',
      label: screenLabel(contains[0]!),
      candidates: [],
      given: text,
    };
  }

  if (contains.length > 1) {
    return {
      outcome: 'AMBIGUOUS',
      matchedBy: 'CONTAINS',
      candidates: contains
        .slice(0, MAX_SCREEN_CANDIDATES)
        .map((screen) => suggestionOf(screen, entryPoints)),
      given: text,
    };
  }

  return { outcome: 'NOT_RECOGNISED', candidates: [], given: text };
}

/**
 * The states of one screen, for a picker that refines an endpoint.
 *
 * The default state first, then the rest in name order — a reader choosing
 * "the cart, when it is empty" looks for the word, and a list ordered by an
 * internal id makes them read all of it.
 */
export function screenStateOptions(
  index: JourneyIndex,
  screenId: string | undefined,
): readonly { readonly stateId: string; readonly label: string }[] {
  if (!screenId) return [];

  const states = [...(index.statesByScreen.get(screenId) ?? [])];

  return states
    .sort((left, right) => {
      if (left.kind === 'DEFAULT' && right.kind !== 'DEFAULT') return -1;
      if (right.kind === 'DEFAULT' && left.kind !== 'DEFAULT') return 1;
      return left.humanName.localeCompare(right.humanName);
    })
    .map((state) => ({ stateId: state.id, label: state.humanName }));
}
