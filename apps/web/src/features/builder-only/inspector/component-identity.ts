/**
 * When two things on two pages are the same component.
 *
 * This is the question the inspector is most tempted to answer badly. Two
 * nodes named `Button`, two labels reading "Save", two files called
 * `card.tsx`: each looks like reuse and none of them is evidence of it. A
 * builder who is told the sidebar on their billing page is "the same
 * component" as the one on their dashboard will change one and expect both to
 * move, and when they do not, everything else this product said becomes
 * suspect too.
 *
 * So identity is a resolved declaration or it is nothing. The extractor
 * follows an import to a declaration it can read and records that declaration
 * as a second reference — file, and the symbol's own name. Those two together
 * are the identity. A node whose component the extractor could not resolve has
 * no identity here, `componentIdentity` returns null for it, and every
 * reuse claim downstream is therefore impossible to make rather than merely
 * discouraged.
 *
 * The identity is deliberately not the `sourceName`. `sourceName` is the name
 * at the call site — the local alias — and two different components imported
 * under the same alias in two files are not one component, however identically
 * they read.
 */
import type { StaticPageNode } from '@procli/contracts';

import { definitionRef } from './evidence-roles';

export interface ComponentIdentity {
  /** The canonical key: the declaring file and the declared symbol. */
  readonly key: string;
  readonly path: string;
  readonly symbolName: string;
  /** The name written at the call site, which may be a local alias. */
  readonly sourceName?: string;
  /** The evidence that establishes the declaration. */
  readonly evidenceId: string;
}

/**
 * This node's canonical component identity, or nothing.
 *
 * Null is the common case and the right one. Most nodes are elements rather
 * than components, and a component Source Bearings could not resolve is exactly the
 * case where a guess would be most confident and least earned.
 */
export function componentIdentity(node: StaticPageNode): ComponentIdentity | null {
  const definition = definitionRef(node);
  if (!definition?.path || !definition.symbolName) return null;

  return {
    key: canonicalComponentKey(definition.path, definition.symbolName),
    path: definition.path,
    symbolName: definition.symbolName,
    sourceName: node.sourceName,
    evidenceId: definition.id,
  };
}

/** The one spelling of a component key, so two callers cannot disagree. */
export function canonicalComponentKey(path: string, symbolName: string): string {
  return `${path}::${symbolName}`;
}

/** Whether two nodes are the same component, by declaration and never by name. */
export function isSameComponent(left: StaticPageNode, right: StaticPageNode): boolean {
  const a = componentIdentity(left);
  const b = componentIdentity(right);
  return a !== null && b !== null && a.key === b.key;
}
