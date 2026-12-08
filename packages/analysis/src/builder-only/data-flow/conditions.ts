/**
 * A branch, said without quoting it.
 *
 * Source-free by construction rather than by redaction, because these
 * sentences are shown to readers who may not see the expression — and a
 * summary that embedded the identifiers would leak exactly what withholding
 * the expression was for.
 *
 * Every rule here reads the *shape* of the expression and nothing else. An
 * earlier version also read the identifiers: a name containing `ok` or
 * `success` produced "If the previous step succeeded", one containing `admin`,
 * `role` or `allowed` produced "If the permission check passes". Both are
 * business meaning inferred from a variable name and stated as fact, and both
 * invert on ordinary code — `if (response.ok === false)` was summarised as
 * "If the previous step succeeded", and `if (isNotAllowed)` as "If the
 * permission check passes". For the reader who cannot see the expression that
 * sentence is unverifiable, and it is the only description of the branch they
 * get, so a wrong one is worse than a vague one.
 *
 * What is left is what the syntax actually establishes. "If this check
 * passes" is a weak sentence; it is also one the source supports.
 */
import type { Node } from 'ts-morph';

/** Negation written as a comparison: `x === false`, `x !== true`. */
const FALSY_COMPARISON = /(===|==)\s*false\b|(!==|!=)\s*true\b/;
const TRUTHY_COMPARISON = /(===|==)\s*true\b|(!==|!=)\s*false\b/;

export function summarizeCondition(condition: Node): string {
  const text = condition.getText();

  // Order matters: an explicit comparison against a boolean literal is read
  // before the general `===` rule, which would otherwise call
  // `x === false` "matches what the source expects".
  if (FALSY_COMPARISON.test(text)) return 'If the value is missing or false';
  if (TRUTHY_COMPARISON.test(text)) return 'If the value is present';
  if (/^!/.test(text)) return 'If the value is missing or false';
  if (/===\s*(undefined|null)|==\s*null/.test(text)) return 'If the value is not set';
  if (/!==\s*(undefined|null)|!=\s*null/.test(text)) return 'If the value is set';
  if (/\.length\s*===\s*0|\.length\s*<\s*1/.test(text)) return 'If the list is empty';
  if (/\.length\s*(>|>=|!==|!=)/.test(text)) return 'If the list has items';
  if (/[<>]=?/.test(text)) return 'If the value is within the allowed range';
  if (/===|==/.test(text)) return 'If the value matches what the source expects';

  return 'If this check passes';
}

/**
 * The other arm of the same choice.
 *
 * A fixed table rather than a grammatical negation of the first sentence:
 * "Otherwise — the value is missing or false is not the case" is worse than no
 * sentence at all, and a reader who cannot parse the condition is exactly the
 * reader this text exists for.
 */
const OPPOSITE: Readonly<Record<string, string>> = {
  'If the value is missing or false': 'If the value is present',
  'If the value is present': 'If the value is missing or false',
  'If the value is not set': 'If the value is set',
  'If the value is set': 'If the value is not set',
  'If the list is empty': 'If the list has items',
  'If the list has items': 'If the list is empty',
  'If the value is within the allowed range': 'If the value is outside the allowed range',
  'If the value matches what the source expects': 'If the value does not match',
  'If this check passes': 'If this check does not pass',
};

export function negate(summary: string): string {
  // `Object.hasOwn`, because a summary is a string and `OPPOSITE['toString']`
  // would otherwise come back as a function from the prototype.
  return Object.hasOwn(OPPOSITE, summary)
    ? (OPPOSITE[summary] as string)
    : 'If the check above does not hold';
}
