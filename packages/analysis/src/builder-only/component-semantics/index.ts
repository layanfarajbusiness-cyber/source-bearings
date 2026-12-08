/**
 * The component-semantics registry.
 *
 * One question — "what does this package component draw?" — answered by the
 * adapter that speaks for its package, then by the generic provider rule, and
 * otherwise not at all: an unknown component stays a bounded box, which is the
 * honest answer for code outside the snapshot.
 */
import { clerkAdapter } from './clerk';
import { genericSemantic } from './generic';
import { headlessUiAdapter } from './headless-ui';
import { muiAdapter } from './mui';
import { nextAdapter } from './next';
import { radixAdapter } from './radix';
import { reactAdapter } from './react';
import type { ComponentSemantic, PackageComponentRef, SemanticsAdapter } from './types';

export * from './types';

export const SEMANTICS_ADAPTERS: readonly SemanticsAdapter[] = [
  reactAdapter,
  nextAdapter,
  radixAdapter,
  headlessUiAdapter,
  muiAdapter,
  clerkAdapter,
];

export function semanticFor(ref: PackageComponentRef): ComponentSemantic | undefined {
  for (const adapter of SEMANTICS_ADAPTERS) {
    if (!adapter.matches(ref.specifier)) continue;
    const found = adapter.semanticOf(ref);
    if (found) return found;
  }
  return genericSemantic(ref);
}
