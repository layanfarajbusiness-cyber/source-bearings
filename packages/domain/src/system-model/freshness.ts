/**
 * Model freshness and completeness.
 *
 * The workspace may serve a model built from an older snapshot. What it may not
 * do is let the reader think it describes the current repository. Every page
 * therefore carries the snapshot it describes, the latest commit, the model
 * state and how complete the extraction was.
 */
import type { SystemModelBundle } from './source.types';

export type ModelState =
  | 'CURRENT'
  | 'BUILDING'
  | 'COMPLETED_WITH_LIMITATIONS'
  | 'PARTIAL'
  | 'STALE_AFTER_CHANGE'
  | 'NEWER_COMMIT_AVAILABLE'
  | 'MIXED_EVIDENCE'
  | 'UNAVAILABLE';

export interface ModelFreshness {
  readonly state: ModelState;
  readonly explanation: string;
  /** Share of expected subjects extracted, 0–1, or null when unknowable. */
  readonly completeness: number | null;
  readonly unresolvedCount: number | null;
  /** Recommended next step, when there is a supported one. */
  readonly recommendedAction?: string;
}

/**
 * Decides the model state.
 *
 * Order matters: unreadable first, then still-building, then a failed
 * extractor, then a superseded snapshot. A model that is perfectly complete for
 * a commit the repository has moved past is not current, and saying so is the
 * whole point of this function.
 */
export function assessModelFreshness(bundle: SystemModelBundle): ModelFreshness {
  const unresolvedCount = countUnresolved(bundle);
  const completeness = extractionCompleteness(bundle);

  // No snapshot is not a degraded model — it is the absence of one. Every other
  // branch below describes how current a model is, and answering that question
  // when none was ever built reports a model that does not exist as current.
  if (!bundle.snapshot) {
    return {
      state: 'UNAVAILABLE',
      explanation:
        'No repository snapshot has been analysed for this project, so there is no system model yet.',
      completeness: null,
      unresolvedCount: null,
      recommendedAction: 'Connect a repository and run an analysis to build the model.',
    };
  }

  const unreadable = Object.values(bundle.domains).every(
    (domain) => domain.availability === 'UNAVAILABLE',
  );
  if (unreadable) {
    return {
      state: 'UNAVAILABLE',
      explanation: 'The system model could not be read, so nothing on this page is established.',
      completeness: null,
      unresolvedCount: null,
      recommendedAction: 'Check repository access and run extraction again.',
    };
  }

  if (bundle.extractionInProgress) {
    return {
      state: 'BUILDING',
      explanation: 'Extraction is still running, so parts of the model are missing.',
      completeness,
      unresolvedCount,
    };
  }

  const failed = bundle.extractors.filter((run) => run.outcome === 'FAILED');
  if (failed.length > 0) {
    return {
      state: 'PARTIAL',
      explanation: `${failed.length} extractor${failed.length === 1 ? '' : 's'} failed, so parts of the system are not represented.`,
      completeness,
      unresolvedCount,
      recommendedAction: 'Re-run extraction for the failed areas before relying on these counts.',
    };
  }

  if (isSnapshotSuperseded(bundle)) {
    return {
      state: 'STALE_AFTER_CHANGE',
      explanation:
        'This model describes an earlier snapshot. The repository has changed since it was extracted.',
      completeness,
      unresolvedCount,
      recommendedAction: 'Extract the latest snapshot to see the current system.',
    };
  }

  if (bundle.latestSnapshot && bundle.snapshot && bundle.latestSnapshot.commitSha !== bundle.snapshot.commitSha) {
    return {
      state: 'NEWER_COMMIT_AVAILABLE',
      explanation: 'A newer commit exists. This model still describes the selected snapshot.',
      completeness,
      unresolvedCount,
    };
  }

  const limited = bundle.extractors.filter(
    (run) => run.outcome === 'SUCCEEDED_WITH_LIMITATIONS' || run.outcome === 'UNSUPPORTED',
  );
  if (limited.length > 0) {
    return {
      state: 'COMPLETED_WITH_LIMITATIONS',
      explanation: `Extraction completed, with ${limited.length} area${limited.length === 1 ? '' : 's'} the platform cannot fully assess.`,
      completeness,
      unresolvedCount,
    };
  }

  if (hasMixedEvidence(bundle)) {
    return {
      state: 'MIXED_EVIDENCE',
      explanation: 'This model combines evidence from more than one snapshot.',
      completeness,
      unresolvedCount,
    };
  }

  return {
    state: 'CURRENT',
    explanation: 'This model describes the selected snapshot and extraction completed.',
    completeness,
    unresolvedCount,
  };
}

function isSnapshotSuperseded(bundle: SystemModelBundle): boolean {
  if (!bundle.snapshot || !bundle.latestSnapshot) return false;
  return bundle.snapshot.snapshotId !== bundle.latestSnapshot.snapshotId;
}

/**
 * How much of what the extractors expected they actually found.
 *
 * Null when no extractor could estimate a total: a completeness figure invented
 * from the subjects that happen to exist would always read 100%.
 */
export function extractionCompleteness(bundle: SystemModelBundle): number | null {
  const estimable = bundle.extractors.filter(
    (run) => typeof run.expectedSubjects === 'number' && run.expectedSubjects > 0,
  );

  if (estimable.length === 0) return null;

  const expected = estimable.reduce((total, run) => total + (run.expectedSubjects ?? 0), 0);
  const extracted = estimable.reduce((total, run) => total + (run.extractedSubjects ?? 0), 0);

  return expected === 0 ? null : Math.min(1, extracted / expected);
}

/** Subjects and relationships the extractors found but could not resolve. */
export function countUnresolved(bundle: SystemModelBundle): number | null {
  if (bundle.domains.SUBJECTS.availability === 'UNAVAILABLE') return null;

  const subjects = bundle.subjects.filter(
    (subject) => subject.lifecycleState === 'UNRESOLVED',
  ).length;

  const relationships = bundle.relationships.filter(
    (relationship) => !relationship.targetSubjectId && relationship.unresolvedTargetRef,
  ).length;

  return subjects + relationships;
}

function hasMixedEvidence(bundle: SystemModelBundle): boolean {
  const selected = bundle.snapshot?.snapshotId;
  if (!selected) return false;

  return bundle.subjects.some(
    (subject) => subject.snapshotId !== undefined && subject.snapshotId !== selected,
  );
}
