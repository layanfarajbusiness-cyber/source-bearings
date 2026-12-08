/**
 * The rendering quality dashboard, for one extraction pass.
 *
 * Measured from the pass's own output rather than asserted: how many routes
 * reached which outcome, how much of what was drawn resolved to something the
 * renderer can show, how many wrappers were drawn through (and how surely),
 * how much styling resolved, and what the pass cost. Run over synthetic
 * fixtures and over real repositories alike, so the two can be compared on
 * one scale.
 */
import type { StaticPageModel, StaticPageNode } from '@procli/contracts';

import type { PageModelExtractionResult } from '../page-model/extract-page-models';

export interface RenderingMetrics {
  readonly eligibleRoutes: number;
  readonly reconstructedRoutes: number;
  readonly partialRoutes: number;
  readonly unavailableRoutes: number;
  readonly deferredRoutes: number;
  /** Outcome reasons across routes, most frequent first. */
  readonly outcomeReasons: readonly (readonly [string, number])[];

  /** Component-like elements that became something drawable, of all component-like elements. */
  readonly resolvedComponentShare: number;
  /** Wrappers drawn through, of wrappers plus bounded components. */
  readonly transparentWrapperShare: number;
  /** Of transparent wrappers, the share only inferred from a name. */
  readonly inferredWrapperShare: number;
  /** UNKNOWN or COMPONENT nodes, of all nodes. */
  readonly unknownNodeShare: number;

  /** Style declarations the renderer can apply, of all style tokens. */
  readonly resolvedStyleShare: number;
  readonly unresolvedStyleTokens: number;

  readonly totalMs: number;
  readonly averageMsPerRoute: number;
  readonly maxModelBytes: number;
  readonly averageModelBytes: number;
  /** Limitation codes across pages, most frequent first. */
  readonly topLimitations: readonly (readonly [string, number])[];
  /** Bounded or unknown elements by name, most frequent first: where to improve next. */
  readonly topUnresolved: readonly (readonly [string, number])[];
  /** Unapplied style tokens by kind of failure, most frequent first. */
  readonly topUnresolvedStyles: readonly (readonly [string, number])[];
  /** Share of serialized model bytes spent on evidence, styles and the rest. */
  readonly modelComposition: Readonly<Record<'evidence' | 'styles' | 'other', number>>;
}

function walk(nodes: readonly StaticPageNode[], visit: (node: StaticPageNode) => void): void {
  const stack = [...nodes];
  while (stack.length > 0) {
    const node = stack.pop()!;
    visit(node);
    stack.push(...node.children);
  }
}

const share = (part: number, whole: number): number => (whole === 0 ? 1 : +(part / whole).toFixed(4));

export function measureRendering(
  result: PageModelExtractionResult,
  timing: { readonly totalMs: number },
): RenderingMetrics {
  const byStatus = { RECONSTRUCTED: 0, PARTIAL: 0, UNAVAILABLE: 0 };
  let deferred = 0;
  const reasons = new Map<string, number>();
  for (const record of result.reconstructions) {
    byStatus[record.status] += 1;
    reasons.set(record.reason, (reasons.get(record.reason) ?? 0) + 1);
    if (record.deferred) deferred += 1;
  }

  let nodes = 0;
  let unknown = 0;
  let componentLike = 0;
  let componentResolved = 0;
  let wrappers = 0;
  let inferredWrappers = 0;
  let styleTokens = 0;
  let styleResolved = 0;
  const limitationCounts = new Map<string, number>();
  const unresolvedCounts = new Map<string, number>();
  const unresolvedStyles = new Map<string, number>();
  let evidenceBytes = 0;
  let styleBytes = 0;
  const sizes: number[] = [];

  const models: StaticPageModel[] = result.models.map((stored) => stored.model);
  for (const model of models) {
    sizes.push(JSON.stringify(model).length);
    for (const code of model.limitations) limitationCounts.set(code, (limitationCounts.get(code) ?? 0) + 1);

    const seenWrappers = new Set<string>();
    walk(model.roots, (node) => {
      nodes += 1;
      if (node.kind === 'UNKNOWN' || node.kind === 'COMPONENT') {
        unknown += 1;
        const name = `${node.kind}:${node.sourceName ?? '?'} @ ${node.evidence[0]?.path ?? '?'}`;
        unresolvedCounts.set(name, (unresolvedCounts.get(name) ?? 0) + 1);
      }

      // A capitalised or dotted source name was a component at the call site.
      if (node.sourceName && /^[A-Z]|\./.test(node.sourceName)) {
        componentLike += 1;
        if (node.kind !== 'UNKNOWN' && node.kind !== 'COMPONENT') componentResolved += 1;
      }

      for (const wrapper of node.wrappers ?? []) {
        const key = wrapper.evidence.id;
        if (seenWrappers.has(key)) continue;
        seenWrappers.add(key);
        wrappers += 1;
        if (wrapper.confidence === 'INFERRED_TRANSPARENT') inferredWrappers += 1;
      }

      evidenceBytes += JSON.stringify(node.evidence).length;
      styleBytes += JSON.stringify(node.styles).length;
      for (const token of node.styles) {
        styleTokens += 1;
        if (token.property !== 'utility-class' && !/var\(/i.test(token.value)) {
          styleResolved += 1;
        } else {
          const key = token.property === 'utility-class' ? `class:${token.value}` : `var:${token.property}=${token.value}`;
          unresolvedStyles.set(key, (unresolvedStyles.get(key) ?? 0) + 1);
        }
      }
    });
  }

  const bounded = unknown;
  const attempted = result.reconstructions.filter((record) => record.attempted).length;

  return {
    eligibleRoutes: result.eligibleRouteCount,
    reconstructedRoutes: byStatus.RECONSTRUCTED,
    partialRoutes: byStatus.PARTIAL,
    unavailableRoutes: byStatus.UNAVAILABLE,
    deferredRoutes: deferred,
    outcomeReasons: [...reasons.entries()].sort((left, right) => right[1] - left[1]),
    resolvedComponentShare: share(componentResolved, componentLike),
    transparentWrapperShare: share(wrappers, wrappers + bounded),
    inferredWrapperShare: wrappers === 0 ? 0 : share(inferredWrappers, wrappers),
    unknownNodeShare: nodes === 0 ? 0 : share(unknown, nodes),
    resolvedStyleShare: share(styleResolved, styleTokens),
    unresolvedStyleTokens: styleTokens - styleResolved,
    totalMs: Math.round(timing.totalMs),
    averageMsPerRoute: attempted === 0 ? 0 : Math.round(timing.totalMs / attempted),
    maxModelBytes: sizes.length === 0 ? 0 : Math.max(...sizes),
    averageModelBytes: sizes.length === 0 ? 0 : Math.round(sizes.reduce((sum, size) => sum + size, 0) / sizes.length),
    topLimitations: [...limitationCounts.entries()].sort((left, right) => right[1] - left[1]).slice(0, 10),
    topUnresolvedStyles: [...unresolvedStyles.entries()].sort((left, right) => right[1] - left[1]).slice(0, 12),
    modelComposition: (() => {
      const total = sizes.reduce((sum, size) => sum + size, 0) || 1;
      return {
        evidence: +(evidenceBytes / total).toFixed(3),
        styles: +(styleBytes / total).toFixed(3),
        other: +(1 - (evidenceBytes + styleBytes) / total).toFixed(3),
      };
    })(),
    topUnresolved: [...unresolvedCounts.entries()].sort((left, right) => right[1] - left[1]).slice(0, 15),
  };
}
