/**
 * Claim resolution.
 *
 * Every visible statement about the system is a claim resolved from an evidence
 * set. The resolution is deterministic and it never resolves a disagreement by
 * picking a winner: when the source and a declaration contradict each other,
 * the result is `CONTRADICTED` with both sides kept, because a reader told
 * "the route is public" by a README while the code requires a session has been
 * misled, whichever one the platform decided to believe.
 *
 * The other rule that shapes this module: no evidence is not weak evidence.
 * An empty or entirely foreign evidence set resolves to `UNRESOLVED`, never to
 * a low-confidence "supported".
 */
import type { Confidence, EvidenceOrigin, SourceEvidenceRef } from './source.types';

export type ClaimState =
  | 'SUPPORTED'
  | 'SUPPORTED_WITH_LIMITATIONS'
  | 'DECLARED'
  | 'RUNTIME_OBSERVED'
  | 'INFERRED'
  | 'UNRESOLVED'
  | 'CONTRADICTED'
  | 'STALE'
  | 'SUPERSEDED'
  | 'RESTRICTED'
  | 'UNAVAILABLE';

export interface ClaimResolution {
  readonly state: ClaimState;
  /** Why the claim resolved this way, in one phrase. */
  readonly reason: string;
  readonly origin: EvidenceOrigin;
  readonly confidence: Confidence;
  readonly limitations: readonly string[];
  /** The evidence that actually supported the outcome. */
  readonly supportingEvidenceIds: readonly string[];
}

export interface ClaimPolicy {
  /** Origins that may resolve a claim on their own. */
  readonly authoritativeDeclarationOrigins: readonly EvidenceOrigin[];
  /** Whether an inference alone may be shown as an inferred claim. */
  readonly allowInference: boolean;
}

export const DEFAULT_CLAIM_POLICY: ClaimPolicy = {
  authoritativeDeclarationOrigins: ['DECLARATION', 'REVIEW_DECISION'],
  allowInference: true,
};

/** Evidence that belongs to the selected snapshot, or to a governed context. */
export function matchesSelectedSnapshot(
  evidence: SourceEvidenceRef,
  selectedSnapshotId: string | undefined,
): boolean {
  if (evidence.foreignSnapshot) return false;
  if (!selectedSnapshotId || !evidence.snapshotId) return true;
  return evidence.snapshotId === selectedSnapshotId;
}

/**
 * Repository evidence pinned to a place in the source.
 *
 * `sourceBacked` covers the case where the location has been removed for the
 * reader's audience: the claim is still source-backed, and resolving it as
 * unresolved because a reader may not see the path would report an evidenced
 * system as an unevidenced one.
 */
export function isDirectRepositoryEvidence(evidence: SourceEvidenceRef): boolean {
  if (evidence.origin !== 'REPOSITORY') return false;
  if (evidence.sourceBacked) return true;

  return (
    Boolean(evidence.path) &&
    (typeof evidence.startLine === 'number' || Boolean(evidence.symbolName))
  );
}

/** Runtime evidence that names the scenario it was observed in. */
export function isDirectRuntimeEvidence(evidence: SourceEvidenceRef): boolean {
  return evidence.origin === 'RUNTIME' && Boolean(evidence.scenario);
}

/**
 * Whether an evidence set disagrees with itself materially.
 *
 * Two origins describing the same subject differently is a contradiction the
 * user has to see. Two pieces of repository evidence in different files are
 * not — that is just a subject with more than one definition site.
 */
export function hasMaterialContradiction(evidence: readonly SourceEvidenceRef[]): boolean {
  const contradicting = evidence.filter((item) => item.limitationCodes.includes('CONTRADICTS'));
  if (contradicting.length > 0) return true;

  const origins = new Set(evidence.map((item) => item.origin));
  const declares = origins.has('DECLARATION') || origins.has('EXTERNAL');
  const observes = origins.has('REPOSITORY') || origins.has('RUNTIME');

  // A declaration that carries an explicit conflict marker is the only way a
  // mixed-origin set counts as contradictory; mixed origins on their own are
  // normal and usually reinforcing.
  return (
    declares &&
    observes &&
    evidence.some((item) => item.limitationCodes.includes('CONFLICTS_WITH_SOURCE'))
  );
}

/**
 * Resolves an evidence set into a claim.
 *
 * Order is the specification's: currency, then validity, then contradiction,
 * then strength. Anything that fails an earlier gate never reaches a later one,
 * so stale evidence cannot be promoted by being plentiful.
 */
export function resolveClaim(
  evidence: readonly SourceEvidenceRef[],
  selectedSnapshotId: string | undefined,
  policy: ClaimPolicy = DEFAULT_CLAIM_POLICY,
): ClaimResolution {
  const limitations = [...new Set(evidence.flatMap((item) => item.limitationCodes))];

  if (evidence.length === 0) {
    return {
      state: 'UNRESOLVED',
      reason: 'No evidence was recorded for this claim.',
      origin: 'UNKNOWN',
      confidence: 'UNKNOWN',
      limitations,
      supportingEvidenceIds: [],
    };
  }

  const current = evidence.filter((item) => matchesSelectedSnapshot(item, selectedSnapshotId));

  if (current.length === 0) {
    return {
      state: 'STALE',
      reason: 'All evidence belongs to a different snapshot than the one selected.',
      origin: evidence[0]!.origin,
      confidence: 'UNKNOWN',
      limitations,
      supportingEvidenceIds: [],
    };
  }

  if (current.some((item) => item.invalid)) {
    return {
      state: 'SUPPORTED_WITH_LIMITATIONS',
      reason: 'Some evidence could not be validated, so the claim is limited.',
      origin: current[0]!.origin,
      confidence: 'LOW',
      limitations: [...new Set([...limitations, 'INVALID_EVIDENCE_PRESENT'])],
      supportingEvidenceIds: current.filter((item) => !item.invalid).map((item) => item.id),
    };
  }

  if (hasMaterialContradiction(current)) {
    return {
      state: 'CONTRADICTED',
      reason: 'Two sources describe this differently, so both are shown.',
      origin: 'UNKNOWN',
      confidence: 'UNKNOWN',
      limitations,
      supportingEvidenceIds: current.map((item) => item.id),
    };
  }

  const repository = current.filter(isDirectRepositoryEvidence);
  const runtime = current.filter(isDirectRuntimeEvidence);

  if (repository.length > 0 && runtime.length > 0) {
    return {
      state: limitations.length > 0 ? 'SUPPORTED_WITH_LIMITATIONS' : 'SUPPORTED',
      reason: 'Source evidence and a runtime observation agree.',
      origin: 'REPOSITORY',
      confidence: 'HIGH',
      limitations,
      supportingEvidenceIds: [...repository, ...runtime].map((item) => item.id),
    };
  }

  if (repository.length > 0) {
    return {
      state: limitations.length > 0 ? 'SUPPORTED_WITH_LIMITATIONS' : 'SUPPORTED',
      reason: 'Source evidence supports this claim.',
      origin: 'REPOSITORY',
      confidence: limitations.length > 0 ? 'MEDIUM' : 'HIGH',
      limitations,
      supportingEvidenceIds: repository.map((item) => item.id),
    };
  }

  if (runtime.length > 0) {
    return {
      state: 'RUNTIME_OBSERVED',
      // Runtime proves the scenario it ran, and nothing about the paths it
      // did not take.
      reason: 'Observed at runtime in a recorded scenario.',
      origin: 'RUNTIME',
      confidence: 'MEDIUM',
      limitations: [...new Set([...limitations, 'SCENARIO_BOUND'])],
      supportingEvidenceIds: runtime.map((item) => item.id),
    };
  }

  const declarations = current.filter((item) =>
    policy.authoritativeDeclarationOrigins.includes(item.origin),
  );
  if (declarations.length > 0) {
    return {
      state: 'DECLARED',
      reason: 'Stated by the builder, without supporting source evidence.',
      origin: declarations[0]!.origin,
      confidence: 'LOW',
      limitations,
      supportingEvidenceIds: declarations.map((item) => item.id),
    };
  }

  const inferences = current.filter((item) => item.origin === 'INFERENCE');
  if (policy.allowInference && inferences.length > 0) {
    return {
      state: 'INFERRED',
      reason: 'Inferred from surrounding structure, not directly evidenced.',
      origin: 'INFERENCE',
      confidence: 'LOW',
      limitations,
      supportingEvidenceIds: inferences.map((item) => item.id),
    };
  }

  return {
    state: 'UNRESOLVED',
    reason: 'The available evidence is not sufficient to support this claim.',
    origin: 'UNKNOWN',
    confidence: 'UNKNOWN',
    limitations,
    supportingEvidenceIds: [],
  };
}

/** Claim states that mean the reader can act on the statement. */
export function isSupportedState(state: ClaimState): boolean {
  return state === 'SUPPORTED' || state === 'SUPPORTED_WITH_LIMITATIONS';
}

/**
 * Whether a claim may be presented as repository-derived.
 *
 * A declaration that says "this route calls the payments service" is not
 * repository-derived however confident its author was.
 */
export function isRepositoryDerived(resolution: ClaimResolution): boolean {
  return resolution.origin === 'REPOSITORY' && isSupportedState(resolution.state);
}
