import type {
  AuditV2Confidence,
  AuditV2PatternId,
  AuditV2Severity,
} from "../patterns/pattern-registry";

const LOW_CONFIDENCE_ID = "low_confidence";
const MODERATE_TEXT = "moderate";

export type AuditFindingCalibrationInput = {
  patternId: AuditV2PatternId;
  severity: AuditV2Severity;
  confidence: AuditV2Confidence;
  status: "found" | "low_confidence";
  evidence: string;
  filePath: string;
};

export type AuditFindingCalibrationResult = {
  severity: AuditV2Severity;
  confidence: AuditV2Confidence;
  launchBlocking: boolean;
  severityReason: string;
  confidenceReason: string;
  uncertainty: string[];
};

type EvidenceStrength = "strong" | "moderate" | "weak";

const IMPACT_REASONS: Record<AuditV2Severity, string> = {
  critical:
    "Critical impact because successful exploitation can expose secrets, bypass authorization, or grant privileged data/action access.",
  high:
    "High impact because successful exploitation can affect user data, costly operations, availability, or sensitive implementation details.",
  warning:
    "Warning impact because the issue weakens security posture but usually needs additional conditions to become directly exploitable.",
  info:
    "Informational impact because the finding is guidance-oriented and not a direct launch blocker.",
};

const LOW_CONFIDENCE_PATTERNS = [
  /\bfast path\b/i,
  /\bno project-wide\b/i,
  /\bunresolved\b/i,
  /\bpartial\b/i,
  /\bdepth limit\b/i,
  /\blimit reached\b/i,
  /\bunknown framework\b/i,
  /\bmissing module\b/i,
  /\bdynamic import\b/i,
  /\bdynamic invocation\b/i,
  /\bunsupported syntax\b/i,
  /\bambiguous sanitization\b/i,
  /\bgenerated code\b/i,
  /\bincomplete code\b/i,
  /\bmay be hidden\b/i,
  /\bcannot always\b/i,
];

const STRONG_EVIDENCE_PATTERNS = [
  /\bsource line \d+:/i,
  /\bsink line \d+:/i,
  /\bflow line \d+:/i,
  /\bAST\/import-boundary evidence\b/i,
  /\bsemantic resolution was used\b/i,
  /\bdeclaration identity\b/i,
  /\bconfirmed\b/i,
  /\bdominated\b/i,
  /\bguard absence\b/i,
  /\breachable\b/i,
  /\bimport chain\b/i,
  /\bservice role key\b/i,
  /\bNEXT_PUBLIC_[A-Z0-9_]*(SECRET|KEY|TOKEN|PASSWORD|SERVICE|ADMIN|STRIPE|OPENAI|GROQ|ANTHROPIC|DATABASE|DB|SUPABASE_SERVICE)\b/,
];

const WEAK_TEXTUAL_EVIDENCE_PATTERNS = [
  /\bvariable name\b/i,
  /\bfunction name\b/i,
  /\broute path\b/i,
  /\badmin-looking\b/i,
  /\btext analysis\b/i,
  /\bname suggests\b/i,
  /\blooks private\b/i,
];

/**
 * Conservative, presentation-time confidence for deciding what to SHOW a user.
 *
 * Unlike {@link calibrateAuditFinding} (which always treats a "medium" self-rating
 * as an uncertainty and would collapse the whole medium tier), this only demotes a
 * finding when its evidence is genuinely weak or explicitly uncertain — i.e. the
 * "we guessed from a name/path/looks-private" false-positive class. Well-evidenced
 * medium findings stay medium (LIKELY) and remain visible.
 *
 * - status low_confidence / confidence low  -> low (hidden as UNPROVEN downstream)
 * - weak textual evidence or uncertainty     -> demote one level (high->medium, medium->low)
 * - otherwise                                -> unchanged
 */
export function deriveDisplayConfidence(input: {
  confidence: AuditV2Confidence;
  status: "found" | "low_confidence";
  evidence: string;
}): AuditV2Confidence {
  if (input.status === LOW_CONFIDENCE_ID || input.confidence === "low") {
    return "low";
  }

  const evidence = input.evidence.trim();

  // With no evidence string we have no signal either way, so we trust the
  // detector's own confidence rather than demoting on absence.
  if (evidence.length === 0) {
    return input.confidence;
  }

  const hasStrongEvidence = STRONG_EVIDENCE_PATTERNS.some((pattern) =>
    pattern.test(evidence),
  );
  const hasWeakTextualEvidence = WEAK_TEXTUAL_EVIDENCE_PATTERNS.some((pattern) =>
    pattern.test(evidence),
  );
  const hasExplicitUncertainty = LOW_CONFIDENCE_PATTERNS.some((pattern) =>
    pattern.test(evidence),
  );

  // Only demote when the evidence is genuinely weak (name/path/looks-private
  // signals with no strong corroboration) or the detector expressed uncertainty
  // (unresolved, partial, dynamic, fast-path, etc.).
  if ((hasWeakTextualEvidence && !hasStrongEvidence) || hasExplicitUncertainty) {
    return input.confidence === "high" ? "medium" : "low";
  }

  return input.confidence;
}

export function calibrateAuditFinding(
  input: AuditFindingCalibrationInput,
): AuditFindingCalibrationResult {
  const uncertainty = inferUncertainty(input);
  const evidenceStrength = inferEvidenceStrength(input.evidence);
  const confidence = calibrateConfidence(input, evidenceStrength, uncertainty);

  return {
    severity: input.severity,
    confidence,
    launchBlocking: isLaunchBlocking(input.severity, confidence),
    severityReason: IMPACT_REASONS[input.severity],
    confidenceReason: buildConfidenceReason(input, evidenceStrength, confidence, uncertainty),
    uncertainty,
  };
}

function calibrateConfidence(
  input: AuditFindingCalibrationInput,
  evidenceStrength: EvidenceStrength,
  uncertainty: readonly string[],
): AuditV2Confidence {
  if (input.status === LOW_CONFIDENCE_ID || input.confidence === "low") {
    return "low";
  }

  let score = confidenceToScore(input.confidence);

  if (evidenceStrength === "weak") {
    score -= 1;
  }

  if (uncertainty.length > 0) {
    score -= uncertainty.some(isMajorUncertainty) ? 2 : 1;
  }

  if (input.severity === "critical" && evidenceStrength === "weak") {
    score = Math.min(score, 2);
  }

  if (input.confidence === "high" && evidenceStrength === "strong" && uncertainty.length === 0) {
    score = Math.max(score, 3);
  }

  return scoreToConfidence(score);
}

function inferEvidenceStrength(evidence: string): EvidenceStrength {
  const hasStrongEvidence = STRONG_EVIDENCE_PATTERNS.some((pattern) =>
    pattern.test(evidence),
  );
  const hasWeakTextualEvidence = WEAK_TEXTUAL_EVIDENCE_PATTERNS.some((pattern) =>
    pattern.test(evidence),
  );

  if (hasStrongEvidence && !hasWeakTextualEvidence) return "strong";
  if (hasStrongEvidence) return MODERATE_TEXT;
  if (hasWeakTextualEvidence) return "weak";
  return evidence.trim().length > 0 ? MODERATE_TEXT : "weak";
}

function inferUncertainty(input: AuditFindingCalibrationInput): string[] {
  const evidence = input.evidence;
  const uncertainty: string[] = [];

  for (const pattern of LOW_CONFIDENCE_PATTERNS) {
    const match = evidence.match(pattern);
    if (!match?.[0]) continue;
    uncertainty.push(normalizeUncertainty(match[0]));
  }

  if (input.status === LOW_CONFIDENCE_ID) {
    uncertainty.push("detector marked the finding low-confidence");
  }

  if (input.confidence === "medium") {
    uncertainty.push("detector evidence supports medium confidence, not high confidence");
  }

  if (input.confidence === "low") {
    uncertainty.push("detector evidence supports low confidence only");
  }

  return [...new Set(uncertainty)];
}

function normalizeUncertainty(value: string): string {
  const normalized = value.trim().toLowerCase();

  if (normalized === "fast path") return "fast-path analysis without full project proof";
  if (normalized === "no project-wide") return "no project-wide framework or semantic model was available";
  if (normalized === "partial") return "path analysis was partial";
  if (normalized === "unresolved") return "symbol or module resolution was unresolved";
  if (normalized === "cannot always") return "detector limitation applies to this evidence family";

  return normalized;
}

function isMajorUncertainty(reason: string): boolean {
  return (
    reason.includes("unresolved") ||
    reason.includes("partial") ||
    reason.includes("depth") ||
    reason.includes("dynamic") ||
    reason.includes("unsupported") ||
    reason.includes("unknown framework") ||
    reason.includes("missing module")
  );
}

function buildConfidenceReason(
  input: AuditFindingCalibrationInput,
  evidenceStrength: EvidenceStrength,
  confidence: AuditV2Confidence,
  uncertainty: readonly string[],
): string {
  const base = `${capitalize(confidence)} confidence from ${evidenceStrength} evidence for ${input.patternId}.`;

  if (uncertainty.length === 0) {
    return `${base} No material uncertainty was detected in the reported evidence.`;
  }

  return `${base} Confidence was reduced because: ${uncertainty.join("; ")}.`;
}

function isLaunchBlocking(
  severity: AuditV2Severity,
  confidence: AuditV2Confidence,
): boolean {
  return confidence === "high" && (severity === "critical" || severity === "high");
}

function confidenceToScore(confidence: AuditV2Confidence): number {
  switch (confidence) {
    case "high":
      return 3;
    case "medium":
      return 2;
    case "low":
      return 1;
  }
}

function scoreToConfidence(score: number): AuditV2Confidence {
  if (score >= 3) return "high";
  if (score >= 2) return "medium";
  return "low";
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}
