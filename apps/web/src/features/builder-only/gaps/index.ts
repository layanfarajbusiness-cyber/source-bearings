/**
 * The Gaps destination.
 *
 * One screen over five sections, every one of them a projection of what the
 * run already established. Nothing here re-analyses the application: the six
 * analyzers ran while the repository was in memory, and this reads what they
 * stored.
 */
export { GapsScreen } from './GapsScreen';
export { GapsSummary } from './GapsSummary';
export { FindingCatalogue } from './FindingCatalogue';
export { FindingDetail } from './FindingDetail';
export { ReconciliationTable } from './ReconciliationTable';
export { DuplicationComparison } from './DuplicationComparison';
export { LimitationsPanel } from './LimitationsPanel';
export { AnnotationForm } from './AnnotationForm';
export { annotateGapFindingAction } from './actions';
export {
  GAP_SECTIONS,
  gapHref,
  parseGapQuery,
  toApiSearch,
  toggleGapValue,
  type GapQuery,
  type GapQueryParameters,
  type GapSection,
} from './query';
export { limitationInWords } from './language';
