/**
 * Text, and the one rule that matters about it.
 *
 * There is exactly one path in this module that produces a `literal`, and it
 * requires a string the source spells out. Everything else becomes a
 * `dynamicDescription` — words about what the runtime would put there, not an
 * example of what it might. The temptation runs the other way: a page filled
 * with plausible project names looks finished, and a builder has no way to
 * tell which of those names came from their repository and which this
 * pipeline made up. So it makes none of them up.
 */
import { Node } from 'ts-morph';
import type { StaticTextContent } from '@procli/contracts';

/** The string a node proves, or nothing. */
export function literalOf(node: Node): string | undefined {
  if (Node.isStringLiteral(node) || Node.isNoSubstitutionTemplateLiteral(node)) {
    return node.getLiteralValue();
  }
  if (Node.isNumericLiteral(node)) return String(node.getLiteralValue());
  if (Node.isTrueLiteral(node) || Node.isFalseLiteral(node)) return String(node.getLiteralValue());
  if (Node.isParenthesizedExpression(node)) return literalOf(node.getExpression());
  return undefined;
}

export function provenText(literal: string): StaticTextContent {
  return { literal, derivation: 'PROVEN' };
}

/**
 * A string the source proves only after following it through a declaration or
 * a prop. `RESOLVED` rather than `PROVEN`, because the reader has to trust one
 * more hop of this extractor's reading than for a literal written in place.
 */
export function resolvedText(literal: string): StaticTextContent {
  return { literal, derivation: 'RESOLVED' };
}

export function describedText(description: string): StaticTextContent {
  return { dynamicDescription: description, derivation: 'UNKNOWN' };
}

/** Collapses JSX whitespace the way a browser would, without interpreting it. */
export function normalizeJsxText(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

const EXPRESSION_LIMIT = 120;

export function expressionText(node: Node): string {
  const text = node.getText().replace(/\s+/g, ' ').trim();
  return text.length > EXPRESSION_LIMIT ? `${text.slice(0, EXPRESSION_LIMIT - 1)}…` : text;
}

/**
 * What the runtime would put here, in words.
 *
 * The phrasing follows the accuracy contract's rule about runtime wording: it
 * says what the source *indicates*, never what the application *does*. The
 * expression is always quoted back, so the summary is never trusted further
 * than the code behind it.
 */
export function describeExpression(node: Node): string {
  const text = expressionText(node);

  const mapCall = /^(.+?)[?.]*\.map\s*\(/.exec(text);
  if (mapCall) return `Repeated content from \`${mapCall[1]}\``;

  const call = /^([A-Za-z0-9_$.]+)\s*\(/.exec(text);
  if (call) return `Content returned by \`${call[1]}\``;

  const access = /^[A-Za-z0-9_$]+(?:[?.]*\.[A-Za-z0-9_$]+)+$/.test(text);
  if (access) return `Value of \`${text}\``;

  if (/^[A-Za-z0-9_$]+$/.test(text)) return `Value of \`${text}\``;

  return `Content from \`${text}\``;
}
