/**
 * Taking the weaker of two coverage readings, and keeping both reasons.
 *
 * Its own module because two callers need it and one of them is imported by
 * the other. A Builder Only domain is never stronger than the weakest domain
 * it rests on, and the reader is owed every reason: "no pages could be read"
 * and "route extraction was truncated" send somebody to different places, and
 * a merge that kept one code would send half of them to the wrong one.
 */
import type { KnowledgeDomain, KnowledgeDomainCoverage } from '@procli/contracts';

/** Weakest first, so an index comparison reads as "is this worse?". */
export const COVERAGE_WEAKEST_FIRST = ['UNAVAILABLE', 'PARTIAL', 'AVAILABLE'] as const;

/**
 * The weaker of two readings under one domain's name.
 *
 * `extraLimitation` is added only when the result is not `AVAILABLE`. A code
 * saying "this analysis is limited by" attached to a complete answer would be
 * a caveat on something that has none.
 */
export function combineCoverage(
  left: KnowledgeDomainCoverage,
  right: KnowledgeDomainCoverage,
  domain: KnowledgeDomain,
  extraLimitation?: string,
): KnowledgeDomainCoverage {
  const state =
    COVERAGE_WEAKEST_FIRST.indexOf(left.state) < COVERAGE_WEAKEST_FIRST.indexOf(right.state)
      ? left.state
      : right.state;

  const weaker = state === left.state ? left : right;

  return {
    domain,
    state,
    limitationCodes: [
      ...new Set([
        ...left.limitationCodes,
        ...right.limitationCodes,
        ...(extraLimitation && weaker.state !== 'AVAILABLE' ? [extraLimitation] : []),
      ]),
    ],
  };
}
