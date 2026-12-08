/**
 * Gaps, reconciliation and duplication: the analysis side.
 *
 * Six analyzers over already-canonical artefacts, one orchestrator that gives
 * their output identity and a classification, and the bounded window the
 * catalogue reads. Nothing here opens a source file, and nothing here decides
 * what a finding is allowed to claim — that ceiling lives in the domain.
 */
export {
  GAP_ANALYSIS_LIMIT_DEFAULTS,
  GAP_ANALYZER_ID,
  GAP_ANALYZER_VERSION,
  type GapAnalysisInput,
  type GapAnalysisLimits,
  type GapAnalysisResult,
  type GapCandidate,
} from './types';

export { GAP_ANALYSIS_TRUNCATED_LIMITATION, analyseGapsForSnapshot } from './build-gaps';

export {
  buildGapGraphIndex,
  isKnownBroken,
  methodsOf,
  normalizeRoutePattern,
  routePatternOf,
  type GapGraphIndex,
} from './graph-index';

export {
  DEFAULT_GAPS_PAGE_SIZE,
  GAP_SORTS,
  MAX_GAPS_PAGE_SIZE,
  filterGapGroups,
  gapFacets,
  selectGapWindow,
  sortGapGroups,
  type GapFilters,
  type GapSort,
  type GapWindow,
  type GapWindowRequest,
} from './catalogue';

export { isExcludedFromDuplication } from './duplication';

export { assessReachability, unreachabilityIsProvable, type ScreenReachability } from './reachability';

export { reconcileFrontendAndBackend, type ReconciliationResult } from './reconciliation';
