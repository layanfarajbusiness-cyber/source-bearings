/**
 * Gaps, reconciliation and duplication, on the domain side.
 *
 * Identity, classification, lifecycle, grouping, annotation and the port the
 * analysis writes through. Nothing here parses source, and nothing in the
 * analyzers decides what may be claimed — the ceiling on every classification
 * is set in this folder and read by them.
 */
export { gapFingerprint, rootCauseFingerprint, unresolvedKey, type GapIdentityInput } from './gap-identity';

export {
  classificationCeiling,
  compareByImpact,
  impactWeight,
  priorityGroup,
  priorityGroupRank,
  resolveClassification,
  type GapImpactWeight,
} from './gap-classification';

export {
  NO_PREVIOUS_SNAPSHOT_LIMITATION,
  compareGapSnapshots,
  coverageSupportsResolution,
  materiallyChanged,
  type GapLifecycleResult,
  type GapSnapshotSide,
} from './gap-lifecycle';

export { groupGapFindings, summarizeGapFindings } from './gap-knowledge';

export {
  MAX_ANNOTATION_NOTE_CHARS,
  MAX_ANNOTATION_REASON_CHARS,
  isGapAnnotationStatus,
  mayAnnotateGaps,
  projectGapAnnotation,
  validateGapAnnotation,
  type GapAnnotationAuditEntry,
  type GapAnnotationKey,
  type GapAnnotationRejection,
  type GapAnnotationStore,
  type StoredGapAnnotation,
} from './gap-annotations';

export {
  MAX_GAP_EXCERPT_CHARS,
  MAX_GAP_EXCERPT_LINES,
  type GapAnalysisKey,
  type GapAnalysisStore,
  type StoredGapAnalysis,
} from './gap-store';

export {
  DUPLICATION_BUDGET_LIMITATION,
  NO_DUPLICATION_SUBJECTS_LIMITATION,
  NO_RECONCILIATION_SUBJECTS_LIMITATION,
  RECONCILIATION_BUDGET_LIMITATION,
  RECONCILIATION_PRODUCED_NOTHING_LIMITATION,
  duplicationCoverage,
  reconciliationCoverage,
  resolveGapsCoverage,
  type DuplicationTally,
  type ReconciliationTally,
} from './gaps-coverage';
