/**
 * The Overview destination.
 *
 * Orientation rather than statistics: what was analysed, what applications
 * exist, how the repository is organised, where to begin, what it contains,
 * how much of that Source Bearings can stand behind, and what to look at next. Every
 * figure is licensed by the domain behind it, and every figure is a link to
 * the routes it counts.
 */
export { OverviewScreen } from './OverviewScreen';
export { readPreviousRouteIndex } from './previous-snapshot';
export {
  DOMAIN_LABELS,
  PREVIEW_ROW_LIMIT,
  readOverview,
  type DomainCoverageReading,
  type NextStep,
  type OverviewReading,
} from './overview-model';
