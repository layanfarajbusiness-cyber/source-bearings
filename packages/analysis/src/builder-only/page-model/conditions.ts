/**
 * A branch condition, read twice: once as written and once in plain language.
 *
 * Both readings are kept because they check each other. The summary is what a
 * non-coder reads; the expression is what stops the summary being trusted
 * further than it should be. If the classifier below reads `isPending` as a
 * loading state and it is really a payment status, the expression sitting
 * beside the summary is what lets a builder notice.
 *
 * Every classification here is a guess about naming, so a state built from one
 * is `INFERRED`, never `PROVEN`. What is proven is that the branch exists.
 *
 * The summary and the label carry no source text, by construction. They are
 * the two fields that travel to every reader, including one with no
 * entitlement to see source; the expression travels in `condition` and is
 * redacted for that reader. An earlier version wrote the expression into the
 * summary whenever no classifier matched — which is most real branches — and
 * that turned the plain-language field into a channel for the exact
 * identifiers, flag names and permission checks the redaction exists to
 * withhold. A field that sometimes carries source has to be redacted always,
 * and then there is no plain language left to show anybody.
 */
import type { StaticPageState } from '@procli/contracts';

export type StateKind = StaticPageState['kind'];

interface Classifier {
  readonly kind: StateKind;
  readonly pattern: RegExp;
  /**
   * A second pattern that must match case exactly.
   *
   * Needed because a `camelCase` shape and a case-insensitive word list
   * cannot share one expression: an `i` flag makes `[A-Z]` match `a`, so
   * `\bcan[A-Z]` written with `i` reads `cancelled` and `canvasReady` as
   * permission guards. Keeping the two apart is the only way to have both.
   */
  readonly strictPattern?: RegExp;
  readonly phrase: string;
}

function matches(classifier: Classifier, expression: string): boolean {
  return (
    classifier.pattern.test(expression) || (classifier.strictPattern?.test(expression) ?? false)
  );
}

/**
 * Ordered, and the order matters: an emptiness check on a collection reads as
 * `EMPTY` even when the collection is called `errors`, because what the branch
 * keys off is the count, not the name.
 */
const CLASSIFIERS: readonly Classifier[] = [
  {
    kind: 'EMPTY',
    pattern: /(?:\.length\s*(?:===?\s*0|<\s*1)|!\s*[\w.?[\]]+\.length|\bisEmpty\b|\bnoResults\b)/,
    phrase: 'when there is nothing to show',
  },
  {
    kind: 'LOADING',
    pattern: /\b(?:is)?(?:Loading|loading|Pending|pending|Fetching|fetching|Submitting|submitting)\b/,
    phrase: 'while the page is waiting for data',
  },
  {
    kind: 'VALIDATION_ERROR',
    pattern: /\b(?:validationErrors?|fieldErrors?|formErrors?|errors\.[\w$]+)\b/,
    phrase: 'when the entered values are rejected',
  },
  {
    kind: 'PERMISSION_DENIED',
    pattern: /\b(?:canAccess|isAllowed|isAuthori[sz]ed|hasPermission|permission|forbidden|role)\b/i,
    strictPattern: /\bcan[A-Z]\w*\b/,
    phrase: 'when the viewer is not allowed to see this',
  },
  {
    kind: 'NOT_FOUND',
    pattern: /\b(?:notFound|isMissing|doesNotExist)\b/i,
    phrase: 'when the thing being shown does not exist',
  },
  {
    kind: 'REQUEST_ERROR',
    pattern: /\b(?:isError|hasError|error|failed|failure)\b/i,
    phrase: 'when the request behind the page fails',
  },
  {
    kind: 'SUCCESS',
    pattern: /\b(?:isSuccess|succeeded|saved|submitted|completed?)\b/i,
    phrase: 'after the action reports success',
  },
  {
    kind: 'POPULATED',
    pattern: /\.length\s*(?:>\s*0|>=\s*1)|\b(?:hasData|hasItems|hasResults)\b/,
    phrase: 'when there is something to show',
  },
];

export interface ClassifiedCondition {
  readonly kind: StateKind;
  readonly label: string;
  readonly summary: string;
}

/**
 * Reads a condition expression.
 *
 * `negated` is the else arm of a choice. Its kind is not the opposite of the
 * true arm's — there is no opposite of `VARIANT` — so it falls back to
 * `POPULATED` only where the true arm was the absence of content, and stays a
 * plain variant otherwise.
 */
export function classifyCondition(expression: string, negated = false): ClassifiedCondition {
  const matched = CLASSIFIERS.find((classifier) => matches(classifier, expression));

  if (!negated) {
    const kind = matched?.kind ?? 'VARIANT';
    return {
      kind,
      label: labelFor(kind, false),
      summary: matched ? `Shown ${matched.phrase}` : 'Shown when the source takes this branch',
    };
  }

  const kind: StateKind =
    matched && (matched.kind === 'LOADING' || matched.kind === 'EMPTY') ? 'POPULATED' : 'VARIANT';

  return {
    kind,
    label: labelFor(kind, true),
    summary: matched
      ? `Shown when the source does not take the branch ${matched.phrase}`
      : 'Shown when the source does not take this branch',
  };
}

const KIND_LABELS: Readonly<Record<StateKind, string>> = {
  DEFAULT: 'Default',
  LOADING: 'Loading',
  EMPTY: 'Empty',
  POPULATED: 'Populated',
  VALIDATION_ERROR: 'Validation error',
  REQUEST_ERROR: 'Request error',
  PERMISSION_DENIED: 'Permission denied',
  SUCCESS: 'Success',
  NOT_FOUND: 'Not found',
  VARIANT: 'Variant',
};

function labelFor(kind: StateKind, negated: boolean): string {
  if (kind !== 'VARIANT') return KIND_LABELS[kind];
  // No expression here either. The label sits on a node in the page view and
  // is read by every role; the branch it came from travels in `condition`.
  return negated ? 'Variant: branch not taken' : 'Variant: branch taken';
}

export function labelForStateKind(kind: StateKind): string {
  return KIND_LABELS[kind];
}
