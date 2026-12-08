/**
 * What Builder Only is allowed to say about the state of its own analysis.
 *
 * The canonical model reports eight freshness states. A builder does not need
 * eight; they need to know whether what they are looking at can be trusted
 * yet. So the eight collapse into three — readable, still being produced, or
 * not there — and every one of them carries a sentence saying which and why.
 *
 * Collapsing is done by an exhaustive switch with no default. That is the
 * whole point of the file: a ninth model state added later must force a
 * decision here rather than falling through to "available", which is the one
 * wrong answer that renders as a working page.
 */
import type { ModelState } from '@procli/contracts';

export type BuilderOnlyAnalysisState = 'AVAILABLE' | 'BUILDING' | 'UNAVAILABLE';

export interface BuilderOnlyAnalysis {
  readonly state: BuilderOnlyAnalysisState;
  /** Why it is in that state, in words a non-coder can act on. */
  readonly reason: string;
}

export function toBuilderOnlyAnalysisState(modelState: ModelState): BuilderOnlyAnalysis {
  switch (modelState) {
    case 'CURRENT':
      return {
        state: 'AVAILABLE',
        reason: 'Source Bearings has read this commit and the map below reflects it.',
      };
    case 'COMPLETED_WITH_LIMITATIONS':
      return {
        state: 'AVAILABLE',
        reason:
          'Source Bearings finished reading this commit, but some areas could not be established. Each one says so where it appears.',
      };
    case 'MIXED_EVIDENCE':
      return {
        state: 'AVAILABLE',
        reason:
          'Parts of this map rest on different kinds of evidence, so some claims are stronger than others. Each claim says which.',
      };
    case 'NEWER_COMMIT_AVAILABLE':
      return {
        state: 'AVAILABLE',
        reason:
          'This map describes the analysed commit. The repository has moved on since, so newer code is not represented here.',
      };
    case 'STALE_AFTER_CHANGE':
      return {
        state: 'AVAILABLE',
        reason:
          'The repository changed after this analysis ran, so parts of this map may no longer match the code.',
      };
    case 'BUILDING':
      return {
        state: 'BUILDING',
        reason:
          'Source Bearings is still reading this repository. Anything missing here is still being built, not absent from the application.',
      };
    case 'PARTIAL':
      return {
        state: 'BUILDING',
        reason:
          'Only part of this repository has been read so far. What is shown is real; what is not shown is still being built, not absent.',
      };
    case 'UNAVAILABLE':
      return {
        state: 'UNAVAILABLE',
        reason:
          'Source Bearings has nothing to read for this project yet — no analysed snapshot. Nothing on this page is a statement about your application.',
      };
  }
}
