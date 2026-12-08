const MANUAL_REVIEW_ID = "manual_review";
const CONTRADICTED_TEXT = "contradicted";
const SUPPRESSED_TEXT = "suppressed";
const CONFIRMED_TEXT = "confirmed";

export type AuditCandidateSourceType =
  | "ast"
  | "dataflow"
  | "control_flow"
  | "import_graph"
  | "structured_config"
  | "text_fallback";

export type AuditCandidateDecision =
  | "confirmed"
  | "manual_review"
  | "suppressed";

export type AuditCandidateCheckName =
  | "runtime_context"
  | "source_type"
  | "call_identity"
  | "file_role"
  | "reachability";

export type AuditCandidateCheckState =
  | "verified"
  | "unverified"
  | "not_applicable"
  | "contradicted";

export type AuditDetectionCandidate = {
  patternId: string;
  filePath: string;
  line: number;
  signal: string;
  sourceType: AuditCandidateSourceType;

  /**
   * Optional detector-specific metadata.
   * This must never contain an unredacted secret.
   */
  metadata?: Readonly<Record<string, string | number | boolean>>;
};

export type AuditCandidateCheck = {
  name: AuditCandidateCheckName;
  state: AuditCandidateCheckState;
  evidence?: string;
};

export type AuditCandidateVerification = {
  checks: readonly AuditCandidateCheck[];
  supportingEvidence: readonly string[];
  contradictoryEvidence: readonly string[];
};

export type AuditCandidateDecisionPolicy = {
  /**
   * Checks that must be verified before the candidate can become
   * a confirmed finding.
   */
  requiredChecks: readonly AuditCandidateCheckName[];

  /**
   * When true, an unverified required check becomes manual review.
   * When false, it is suppressed.
   */
  allowManualReview?: boolean;

  /**
   * Strong contradictory evidence always suppresses the candidate.
   */
  suppressOnContradiction?: boolean;

  /**
   * Text-only candidates cannot become confirmed findings unless
   * explicitly allowed by the detector policy.
   */
  allowTextFallbackConfirmation?: boolean;
};

export type AuditCandidateDecisionResult = {
  candidate: AuditDetectionCandidate;
  verification: AuditCandidateVerification;
  decision: AuditCandidateDecision;
  reasons: readonly string[];
};

const DEFAULT_POLICY: Required<
  Pick<
    AuditCandidateDecisionPolicy,
    | "allowManualReview"
    | "suppressOnContradiction"
    | "allowTextFallbackConfirmation"
  >
> = {
  allowManualReview: true,
  suppressOnContradiction: true,
  allowTextFallbackConfirmation: false,
};

export function decideAuditCandidate(
  candidate: AuditDetectionCandidate,
  verification: AuditCandidateVerification,
  policy: AuditCandidateDecisionPolicy,
): AuditCandidateDecisionResult {
  const resolvedPolicy = {
    ...DEFAULT_POLICY,
    ...policy,
  };

  const reasons: string[] = [];

  if (
    resolvedPolicy.suppressOnContradiction &&
    (verification.contradictoryEvidence.length > 0 ||
      verification.checks.some((check) => check.state === CONTRADICTED_TEXT))
  ) {
    reasons.push(
      ...verification.contradictoryEvidence.map(
        (item) => `Contradiction: ${item}`,
      ),
    );

    for (const check of verification.checks) {
      if (check.state !== CONTRADICTED_TEXT) {
        continue;
      }

      reasons.push(
        check.evidence
          ? `${check.name} contradicted: ${check.evidence}`
          : `${check.name} contradicted`,
      );
    }

    return {
      candidate,
      verification,
      decision: SUPPRESSED_TEXT,
      reasons,
    };
  }

  if (
    candidate.sourceType === "text_fallback" &&
    !resolvedPolicy.allowTextFallbackConfirmation
  ) {
    reasons.push("Text-only evidence is insufficient for a confirmed finding.");

    return {
      candidate,
      verification,
      decision: resolvedPolicy.allowManualReview
        ? MANUAL_REVIEW_ID
        : SUPPRESSED_TEXT,
      reasons,
    };
  }

  const requiredCheckResults = policy.requiredChecks.map((requiredCheck) => {
    const matchingCheck = verification.checks.find(
      (check) => check.name === requiredCheck,
    );

    return {
      name: requiredCheck,
      check: matchingCheck,
    };
  });

  const missingChecks = requiredCheckResults.filter(({ check }) => !check);

  const unverifiedChecks = requiredCheckResults.filter(
    ({ check }) =>
      check && check.state !== "verified" && check.state !== "not_applicable",
  );

  if (missingChecks.length > 0 || unverifiedChecks.length > 0) {
    for (const { name } of missingChecks) {
      reasons.push(`Required check ${name} was not evaluated.`);
    }

    for (const { name, check } of unverifiedChecks) {
      reasons.push(
        check?.evidence
          ? `Required check ${name} is unverified: ${check.evidence}`
          : `Required check ${name} is unverified.`,
      );
    }

    return {
      candidate,
      verification,
      decision: resolvedPolicy.allowManualReview
        ? MANUAL_REVIEW_ID
        : SUPPRESSED_TEXT,
      reasons,
    };
  }

  reasons.push(
    ...verification.supportingEvidence.map((item) => `Support: ${item}`),
  );

  if (reasons.length === 0) {
    reasons.push("All required candidate verification checks passed.");
  }

  return {
    candidate,
    verification,
    decision: CONFIRMED_TEXT,
    reasons,
  };
}

export function createCandidateCheck(
  name: AuditCandidateCheckName,
  state: AuditCandidateCheckState,
  evidence?: string,
): AuditCandidateCheck {
  return {
    name,
    state,
    ...(evidence ? { evidence } : {}),
  };
}

export function isConfirmedCandidate(
  result: AuditCandidateDecisionResult,
): boolean {
  return result.decision === CONFIRMED_TEXT;
}

export function isManualReviewCandidate(
  result: AuditCandidateDecisionResult,
): boolean {
  return result.decision === MANUAL_REVIEW_ID;
}

export function isSuppressedCandidate(
  result: AuditCandidateDecisionResult,
): boolean {
  return result.decision === SUPPRESSED_TEXT;
}
