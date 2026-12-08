/**
 * Statically resolvable attributes, stringified.
 *
 * The contract stringifies deliberately: a property bag that can hold an
 * arbitrary structure can hold a function, and a model that can hold a
 * function is a model a renderer can be talked into calling. So a value only
 * enters `properties` when the source proves a string, a number or a boolean.
 *
 * An unresolvable value is not coerced into its source text either. Writing
 * `onClick` as `"() => save(id)"` would look like a property and read like
 * code; handlers become actions, and anything else leaves a limitation code on
 * the node saying a property could not be established.
 */
import { Node, type JsxAttributeLike } from 'ts-morph';

import { PAGE_LIMITATIONS } from './page-model.constants';
import { EMPTY_SCOPE, evaluate, type StaticScope } from './static-values';
import { literalOf } from './text-content';

/** Attributes handled elsewhere: styling, identity, and event bindings. */
const HANDLED_ELSEWHERE = /^(?:className|class|style|key|ref|dangerouslySetInnerHTML|on[A-Z])/;

export interface ResolvedProperties {
  readonly properties: Record<string, string>;
  readonly limitationCodes: readonly string[];
}

export function resolveProperties(
  attributes: readonly JsxAttributeLike[],
  scope: StaticScope = EMPTY_SCOPE,
): ResolvedProperties {
  const properties: Record<string, string> = {};
  const limitationCodes = new Set<string>();

  for (const attribute of attributes) {
    if (Node.isJsxSpreadAttribute(attribute)) {
      limitationCodes.add(PAGE_LIMITATIONS.SPREAD_PROPERTIES_NOT_RESOLVED);
      continue;
    }
    if (!Node.isJsxAttribute(attribute)) continue;

    const name = attribute.getNameNode().getText();
    if (name === 'dangerouslySetInnerHTML') {
      // Repository HTML is text, never markup. It is not carried at all.
      limitationCodes.add(PAGE_LIMITATIONS.PROPERTY_NOT_STATICALLY_RESOLVABLE);
      continue;
    }
    if (HANDLED_ELSEWHERE.test(name)) continue;

    const initializer = attribute.getInitializer();
    if (!initializer) {
      // A bare attribute is a proven `true` in JSX.
      properties[name] = 'true';
      continue;
    }

    if (Node.isStringLiteral(initializer)) {
      properties[name] = initializer.getLiteralValue();
      continue;
    }

    if (Node.isJsxExpression(initializer)) {
      const expression = initializer.getExpression();
      // Scope first: a value folded from a declared constant or a prop the
      // call site proved is as established as one written in place.
      const folded = expression ? evaluate(expression, scope) : undefined;
      if (folded?.kind === 'LITERAL') {
        properties[name] = folded.value;
        continue;
      }
      const literal = expression ? literalOf(expression) : undefined;
      if (literal !== undefined) {
        properties[name] = literal;
        continue;
      }
    }

    limitationCodes.add(PAGE_LIMITATIONS.PROPERTY_NOT_STATICALLY_RESOLVABLE);
  }

  // Sorted so two runs over the same attributes serialise identically.
  const sorted: Record<string, string> = {};
  for (const key of Object.keys(properties).sort()) sorted[key] = properties[key] as string;

  return { properties: sorted, limitationCodes: [...limitationCodes].sort() };
}
