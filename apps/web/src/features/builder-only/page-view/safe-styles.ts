import type * as React from 'react';
import type { StaticStyleToken } from '@procli/contracts';

/**
 * Turning repository styling into something the replica can wear.
 *
 * A `StaticStyleToken` is read out of a customer repository, so both halves of
 * it are untrusted: the property name and the value. The renderer therefore
 * never builds a CSS string. It builds a `React.CSSProperties` object from an
 * allowlist, which means a value cannot close one declaration and open
 * another, and a property nobody approved simply does not arrive.
 *
 * The allowlist is drawn along one line: a property may change how something
 * looks inside the replica, and may not load a resource, escape the replica's
 * box, or move on its own. The second half matters more than it sounds.
 * `position: fixed` in a customer stylesheet would let a repository place an
 * element over Source Bearings's own interface — a page replica that can draw Source Bearings's
 * chrome is a phishing surface, not a preview.
 */
export const SAFE_STYLE_PROPERTIES: readonly string[] = [
  // Text. Appearance only; none of these can reference a resource.
  'color',
  'font-size',
  'font-weight',
  'font-style',
  'font-family',
  'line-height',
  'letter-spacing',
  'text-align',
  'text-transform',
  'text-decoration',
  'white-space',
  'text-overflow',
  // Box metrics. Bounded by the replica's own container.
  'padding',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  'margin',
  'margin-top',
  'margin-right',
  'margin-bottom',
  'margin-left',
  'width',
  'min-width',
  'max-width',
  'height',
  'min-height',
  'max-height',
  // Borders, longhand only: the `border` shorthand can carry an image.
  'border-width',
  'border-style',
  'border-color',
  'border-radius',
  // Fill. `background-color` takes a colour; `background` takes a url().
  'background-color',
  // Layout within the replica.
  'display',
  'flex-direction',
  'flex-wrap',
  'align-items',
  'justify-content',
  'gap',
  'row-gap',
  'column-gap',
  'flex-grow',
  'flex-shrink',
  'flex-basis',
  'grid-template-columns',
  'grid-template-rows',
  'order',
  'opacity',
  // Rendering 2.0 additions. Each still only changes appearance inside the
  // replica; the ones that could escape it are constrained by value below.
  'overflow',
  'overflow-x',
  'overflow-y',
  'object-fit',
  'object-position',
  'aspect-ratio',
  'grid-auto-columns',
  'grid-auto-rows',
  'grid-auto-flow',
  'grid-column',
  'grid-row',
  'grid-column-start',
  'grid-row-start',
  'place-items',
  'place-content',
  'place-self',
  'align-content',
  'align-self',
  'justify-items',
  'justify-self',
  'box-shadow',
  'outline-width',
  'outline-style',
  'outline-color',
  'outline-offset',
  'visibility',
  'cursor',
  'word-break',
  'overflow-wrap',
  'text-decoration-color',
  'font-variant',
  'border-top-width',
  'border-right-width',
  'border-bottom-width',
  'border-left-width',
  'border-top-style',
  'border-right-style',
  'border-bottom-style',
  'border-left-style',
  'border-top-color',
  'border-right-color',
  'border-bottom-color',
  'border-left-color',
  'border-top-left-radius',
  'border-top-right-radius',
  'border-bottom-right-radius',
  'border-bottom-left-radius',
  'transform',
  // Positioning is allowed only within the replica: the canvas is its own
  // containing block and clips, and `fixed` is refused by value.
  'position',
  'top',
  'right',
  'bottom',
  'left',
  'z-index',
];

const ALLOWED = new Set(SAFE_STYLE_PROPERTIES);

/**
 * Substrings that end the conversation regardless of the property.
 *
 * `url(` and `image-set(` fetch something. `expression(` is executable in old
 * engines. The punctuation cases are declaration-breaking characters: they
 * cannot escape a property object, but a value containing them is a value
 * someone wrote to escape something, and refusing it is cheaper than
 * reasoning about where it might end up.
 */
const REFUSED_VALUE_PATTERNS: ReadonlyArray<{ readonly pattern: RegExp; readonly reason: string }> = [
  { pattern: /url\s*\(/i, reason: 'loads a resource' },
  { pattern: /image-set\s*\(/i, reason: 'loads a resource' },
  { pattern: /expression\s*\(/i, reason: 'is executable in some engines' },
  { pattern: /javascript:/i, reason: 'is a script location' },
  { pattern: /[;{}<>\\]/, reason: 'carries declaration punctuation' },
  { pattern: /\/\*|\*\//, reason: 'carries a comment' },
  { pattern: /@/, reason: 'carries an at-rule' },
  { pattern: /var\s*\(/i, reason: 'uses a custom property no stylesheet in the snapshot declares' },
];

const MAX_VALUE_LENGTH = 160;

/**
 * Per-property value rules, for the properties that could otherwise leave the
 * replica or cover Source Bearings's own interface.
 */
const VALUE_RULES: Readonly<Record<string, (value: string) => string | undefined>> = {
  // `fixed` positions against the browser window, not the replica.
  position: (value) =>
    /^(static|relative|absolute|sticky)$/i.test(value.trim()) ? undefined : 'is not a position contained by the replica',
  // Bounded so a replica cannot stack itself over the surrounding interface.
  'z-index': (value) => {
    const trimmed = value.trim();
    if (trimmed === 'auto') return undefined;
    const amount = Number(trimmed);
    return Number.isInteger(amount) && Math.abs(amount) <= 100 ? undefined : 'is outside the replica’s stacking range';
  },
  // Only the geometric functions, so a transform cannot carry anything else.
  transform: (value) =>
    /^(none|(\s*(translate|translateX|translateY|scale|scaleX|scaleY|rotate|skewX|skewY)\(\s*[-\d.a-z%,\s]*\))+\s*)$/i.test(value)
      ? undefined
      : 'is not a plain geometric transform',
  cursor: (value) => (/^[a-z-]+$/i.test(value.trim()) ? undefined : 'is not a named cursor'),
};

/** Lengths large enough to cover everything around the replica, however it is clipped. */
function oversized(value: string): boolean {
  for (const match of value.matchAll(/(-?[\d.]+)(px|vw|vh|rem|em|%)/gi)) {
    const amount = Math.abs(Number.parseFloat(match[1] as string));
    const unit = (match[2] as string).toLowerCase();
    const limit = unit === 'px' ? 20000 : unit === 'rem' || unit === 'em' ? 1250 : 1000;
    if (amount > limit) return true;
  }
  return false;
}

/** `background-color` as React wants it: `backgroundColor`. */
function camelCase(property: string): string {
  return property.replace(/-([a-z])/g, (_match, letter: string) => letter.toUpperCase());
}

function valueRefusal(value: string, property?: string): string | undefined {
  if (value.trim().length === 0) return 'is empty';
  if (value.length > MAX_VALUE_LENGTH) return `is longer than ${MAX_VALUE_LENGTH} characters`;
  for (const { pattern, reason } of REFUSED_VALUE_PATTERNS) {
    if (pattern.test(value)) return reason;
  }
  if (oversized(value)) return 'is a length large enough to cover the surrounding interface';
  const rule = property ? VALUE_RULES[property] : undefined;
  return rule ? rule(value) : undefined;
}

export interface RefusedStyleToken {
  readonly token: StaticStyleToken;
  readonly reason: string;
}

/** Why each refused token was refused, so X-ray can say so rather than stay quiet. */
export function refusedStyleTokens(
  tokens: readonly StaticStyleToken[],
): readonly RefusedStyleToken[] {
  const refused: RefusedStyleToken[] = [];

  for (const token of tokens) {
    const property = String(token.property ?? '').trim().toLowerCase();
    if (!ALLOWED.has(property)) {
      refused.push({ token, reason: `\`${property}\` is not a property the replica applies` });
      continue;
    }
    const reason = valueRefusal(String(token.value ?? ''), property);
    if (reason) refused.push({ token, reason: `the value ${reason}` });
  }

  return refused;
}

/** Which conditional declarations are in force for the current view. */
export interface StyleConditions {
  /** Viewport variant ids the current canvas width falls inside. */
  readonly viewportIds?: readonly string[];
  /** The selected theme, or absent for the page as written. */
  readonly theme?: string;
}

/**
 * Whether a conditional token applies to what the reader is currently looking
 * at.
 *
 * A token with no condition always applies. A token conditioned on a viewport
 * applies only at a width inside it, and one conditioned on a theme only in
 * that theme — because applying a media-query rule at every width, or a dark
 * rule in every theme, would make the replica a confident picture of a layout
 * the application does not have.
 */
export function tokenApplies(
  token: StaticStyleToken,
  conditions: StyleConditions | undefined,
): boolean {
  if (token.viewportId !== undefined) {
    if (!(conditions?.viewportIds ?? []).includes(token.viewportId)) return false;
  }
  if (token.theme !== undefined && token.theme !== conditions?.theme) return false;
  return true;
}

/**
 * The applied style for a node, under the conditions currently selected.
 *
 * Later tokens win, which matches how a cascade resolves; the extractor orders
 * tokens as the source does and puts conditional declarations after the base
 * ones they override.
 */
export function safeStyle(
  tokens: readonly StaticStyleToken[],
  conditions?: StyleConditions,
): React.CSSProperties {
  const style: Record<string, string> = {};

  for (const token of tokens) {
    if (!tokenApplies(token, conditions)) continue;
    const property = String(token.property ?? '').trim().toLowerCase();
    if (!ALLOWED.has(property)) continue;
    const value = String(token.value ?? '');
    if (valueRefusal(value, property)) continue;
    style[camelCase(property)] = value;
  }

  return style as React.CSSProperties;
}
