import type { DetectionResult } from "../types/pattern";
import type { AuditEvidenceBundle } from "./audit-evidence";
const CONFIDENCE_FIELD_2 = "confidence";

const IMPORT_BOUNDARY_ID = "import_boundary";
const CONFIDENCE_FIELD = CONFIDENCE_FIELD_2;
const RATE_LIMIT_ID = "rate_limit";

const DEPENDENCY_TEXT = "dependency";
const OWNERSHIP_TEXT = "ownership";
const VALIDATION_TEXT = "validation";
const RAISES_CONFIDENCE = "raises_confidence";
const LOWERS_CONFIDENCE = "lowers_confidence";

export type ConfidenceExplanationFactor = {
  title: string;
  effect: "raises_confidence" | "lowers_confidence" | "neutral";
  description: string;
};

export type ConfidenceExplanation = {
  id: string;
  patternId: string;
  patternName: string;
  title: string;
  confidence: DetectionResult["confidence"];
  severity: DetectionResult["severity"];
  confidenceLabel: "High confidence" | "Medium confidence" | "Low confidence";
  shortExplanation: string;
  whyThisConfidence: string;
  factors: ConfidenceExplanationFactor[];
  whatWouldIncreaseConfidence: string[];
  whatWouldDecreaseConfidence: string[];
  auditorInterpretation: string;
  falsePositiveRisk: "low" | "medium" | "high";
  recommendedNextStep: string;
};

export function buildConfidenceExplanationFromFinding(
  finding: DetectionResult,
): ConfidenceExplanation {
  const family = inferConfidenceFamily(finding);
  const factors = buildFactors(finding, family);
  const falsePositiveRisk = inferFalsePositiveRisk(finding, factors);

  return {
    id: createConfidenceExplanationId(finding),
    patternId: finding.patternId,
    patternName: finding.patternName,
    title: finding.title,
    confidence: finding.confidence,
    severity: finding.severity,
    confidenceLabel: labelConfidence(finding.confidence),
    shortExplanation: buildShortExplanation(finding, family),
    whyThisConfidence: buildWhyThisConfidence(finding, family, factors),
    factors,
    whatWouldIncreaseConfidence: buildIncreaseConfidenceHints(finding, family),
    whatWouldDecreaseConfidence: buildDecreaseConfidenceHints(finding, family),
    auditorInterpretation: buildAuditorInterpretation(
      finding,
      falsePositiveRisk,
    ),
    falsePositiveRisk,
    recommendedNextStep: buildRecommendedNextStep(finding, falsePositiveRisk),
  };
}

export function buildConfidenceExplanationsFromFindings(
  findings: DetectionResult[],
): ConfidenceExplanation[] {
  return findings
    .filter((finding) => finding.status === "found")
    .map(buildConfidenceExplanationFromFinding)
    .sort(sortConfidenceExplanations);
}

export function buildConfidenceExplanationFromEvidenceBundle(
  bundle: AuditEvidenceBundle,
): ConfidenceExplanation {
  const findingLike: DetectionResult = {
    patternId: bundle.patternId,
    patternName: bundle.patternName,
    title: bundle.title,
    severity: bundle.severity,
    confidence: bundle.confidence,
    status: "found",
    file: bundle.primaryLocation.filePath,
    line: bundle.primaryLocation.line,
    launchBlocking: bundle.launchBlocking,
    whatIsWrong: bundle.items[0]?.summary ?? bundle.title,
    whyThisHappened: bundle.items[0]?.reason ?? "",
    whatToDo: bundle.items[0]?.remediation ?? "",
    note: bundle.items.map((item) => item.summary).join("\n"),
  };

  return buildConfidenceExplanationFromFinding(findingLike);
}

export function inferConfidenceFamily(
  finding: Pick<
    DetectionResult,
    "patternId" | "patternName" | "title" | "note" | "whatIsWrong"
  >,
):
  | "taint"
  | "auth"
  | "validation"
  | "ownership"
  | "import_boundary"
  | "rate_limit"
  | "rls"
  | "dependency"
  | "config"
  | "runtime"
  | "generic" {
  const text = [
    finding.patternId,
    finding.patternName,
    finding.title,
    finding.whatIsWrong,
    finding.note ?? "",
  ]
    .join("\n")
    .toLowerCase();

  const titleText =
    `${finding.patternId} ${finding.patternName} ${finding.title}`.toLowerCase();

  if (text.includes("runtime") || text.includes("probe")) {
    return "runtime";
  }

  if (
    titleText.includes("unknown static issue") ||
    titleText.includes("unknown static risk")
  ) {
    return "generic";
  }

  if (
    text.includes("taint") ||
    text.includes("source line") ||
    text.includes("sink line")
  ) {
    return "taint";
  }

  if (text.includes("runtime") || text.includes("probe")) {
    return "runtime";
  }

  if (
    text.includes(DEPENDENCY_TEXT) ||
    text.includes("npm audit") ||
    text.includes("package")
  ) {
    return DEPENDENCY_TEXT;
  }

  if (
    text.includes("config") ||
    text.includes("header") ||
    text.includes("middleware") ||
    text.includes("vercel") ||
    text.includes("content-security-policy")
  ) {
    return "config";
  }

  if (text.includes("rls") || text.includes("row level security")) {
    return "rls";
  }

  if (
    text.includes("import chain") ||
    text.includes("client boundary") ||
    text.includes("service role")
  ) {
    return IMPORT_BOUNDARY_ID;
  }

  if (
    text.includes(OWNERSHIP_TEXT) ||
    text.includes("idor") ||
    text.includes("owner")
  ) {
    return OWNERSHIP_TEXT;
  }

  if (
    text.includes(VALIDATION_TEXT) ||
    text.includes("safeparse") ||
    text.includes("schema")
  ) {
    return VALIDATION_TEXT;
  }

  if (text.includes("rate limit") || text.includes("expensive")) {
    return RATE_LIMIT_ID;
  }

  if (
    text.includes("auth") ||
    text.includes("private route") ||
    text.includes("admin")
  ) {
    return "auth";
  }

  return "generic";
}

function buildFactors(
  finding: DetectionResult,
  family: ReturnType<typeof inferConfidenceFamily>,
): ConfidenceExplanationFactor[] {
  const text =
    `${finding.title}\n${finding.whatIsWrong}\n${finding.note ?? ""}`.toLowerCase();
  const factors: ConfidenceExplanationFactor[] = [];

  if (finding.confidence === "high") {
    factors.push({
      title: "Direct evidence",
      effect: RAISES_CONFIDENCE,
      description:
        "The finding has direct static evidence rather than only a filename or keyword signal.",
    });
  }

  if (finding.note?.trim()) {
    factors.push({
      title: "Evidence note present",
      effect: RAISES_CONFIDENCE,
      description:
        "The finding includes explanatory evidence such as line references, model output, import chain, policy text, or audit data.",
    });
  }

  if (/source line|sink line|ast\/taint|taint/i.test(finding.note ?? "")) {
    factors.push({
      title: "Source-to-sink evidence",
      effect: RAISES_CONFIDENCE,
      description:
        "The detector found both an untrusted input source and a risky sink, which is stronger than matching a single risky word.",
    });
  }

  if (/import chain|client boundary/i.test(finding.note ?? "")) {
    factors.push({
      title: "Import graph evidence",
      effect: RAISES_CONFIDENCE,
      description:
        "The detector traced reachability across files, which reduces the chance that the risky code is isolated or unreachable.",
    });
  }

  if (/auth|currentuser|session|requireauth|401|403/i.test(text)) {
    factors.push({
      title: "Auth-related context",
      effect: family === "auth" ? RAISES_CONFIDENCE : "neutral",
      description:
        "The finding is related to authentication or authorization behavior. Confidence depends on whether the guard is clearly before the risky action.",
    });
  }

  if (/validation evidence|safeparse|schema|parse/i.test(text)) {
    factors.push({
      title: "Validation context",
      effect: family === VALIDATION_TEXT ? RAISES_CONFIDENCE : "neutral",
      description:
        "Validation evidence was considered. The strongest signal is validation before the risky sink and use of parsed data.",
    });
  }

  if (/rls|row level security|create policy|using|with check/i.test(text)) {
    factors.push({
      title: "SQL policy evidence",
      effect: RAISES_CONFIDENCE,
      description:
        "The finding is based on database policy/schema text, which is stronger than application-code guessing for RLS risks.",
    });
  }

  if (/npm audit|advisory|patched versions|vulnerability/i.test(text)) {
    factors.push({
      title: "Dependency advisory evidence",
      effect: RAISES_CONFIDENCE,
      description:
        "The finding is supported by npm audit/advisory data rather than package-name suspicion alone.",
    });
  }

  if (finding.confidence === "medium") {
    factors.push({
      title: "Some ambiguity remains",
      effect: LOWERS_CONFIDENCE,
      description:
        "The detector found a meaningful risk signal, but runtime behavior, framework behavior, or hidden helper logic may still change the conclusion.",
    });
  }

  if (finding.confidence === "low") {
    factors.push({
      title: "Weak or heuristic signal",
      effect: LOWERS_CONFIDENCE,
      description:
        "The finding is based on a broad heuristic. It should be treated as a review prompt, not proof of vulnerability.",
    });
  }

  if (/manual|unknown|inconclusive/i.test(text)) {
    factors.push({
      title: "Manual review needed",
      effect: LOWERS_CONFIDENCE,
      description:
        "The evidence does not fully prove exploitability and should be checked by reviewing code flow or running a safe local/staging probe.",
    });
  }

  if (factors.length === 0) {
    factors.push({
      title: "Default static signal",
      effect: "neutral",
      description:
        "The finding was produced by a static rule, but no additional structured confidence factors were available.",
    });
  }

  return factors;
}

function buildShortExplanation(
  finding: DetectionResult,
  family: ReturnType<typeof inferConfidenceFamily>,
): string {
  const prefix = `${labelConfidence(finding.confidence)}:`;

  if (finding.confidence === "high") {
    return `${prefix} the detector found strong ${familyLabel(family)} evidence at ${finding.file}:${finding.line}.`;
  }

  if (finding.confidence === "medium") {
    return `${prefix} the detector found a credible ${familyLabel(family)} signal, but some context still needs review.`;
  }

  return `${prefix} the detector found a weak ${familyLabel(family)} signal that should be treated as a review hint.`;
}

function buildWhyThisConfidence(
  finding: DetectionResult,
  family: ReturnType<typeof inferConfidenceFamily>,
  factors: ConfidenceExplanationFactor[],
): string {
  const raises = factors.filter(
    (factor) => factor.effect === RAISES_CONFIDENCE,
  ).length;
  const lowers = factors.filter(
    (factor) => factor.effect === LOWERS_CONFIDENCE,
  ).length;

  if (finding.confidence === "high") {
    return `Confidence is high because the finding includes concrete ${familyLabel(
      family,
    )} evidence and the positive evidence outweighs ambiguity (${raises} confidence-raising factor(s), ${lowers} confidence-lowering factor(s)).`;
  }

  if (finding.confidence === "medium") {
    return `Confidence is medium because the signal is meaningful, but the detector cannot fully prove runtime behavior or hidden control flow from static evidence alone (${raises} raising, ${lowers} lowering factor(s)).`;
  }

  return `Confidence is low because the signal is mostly heuristic or incomplete. It is useful for review, but it should not be treated as proof without additional evidence.`;
}

function buildIncreaseConfidenceHints(
  finding: DetectionResult,
  family: ReturnType<typeof inferConfidenceFamily>,
): string[] {
  const common = [
    "Add exact source and sink line evidence.",
    "Show whether the security control occurs before or after the risky action.",
    "Add a negative regression test that proves the unsafe path fails.",
  ];

  switch (family) {
    case "taint":
      return [
        "Trace the value from request input to the risky sink through assignments and function calls.",
        "Add cross-file taint evidence if the value crosses module boundaries.",
        ...common,
      ];

    case "auth":
      return [
        "Prove the route denies unauthenticated users with 401, 403, or login redirect.",
        "Show the auth guard runs before private data access or mutation.",
        ...common,
      ];

    case VALIDATION_TEXT:
      return [
        "Prove schema validation runs before the write/provider call.",
        "Prove the sink uses parsed/validated data, not the original request body.",
        ...common,
      ];

    case OWNERSHIP_TEXT:
      return [
        "Show the database query includes both object ID and trusted owner/tenant scope.",
        "Add a cross-user test where User A cannot access User B’s object.",
        ...common,
      ];

    case IMPORT_BOUNDARY_ID:
      return [
        "Show the full client-to-server/admin import chain.",
        "Confirm whether the risky module is reachable from a 'use client' file.",
        ...common,
      ];

    case RATE_LIMIT_ID:
      return [
        "Prove auth/quota/rate limit checks happen before the expensive provider call.",
        "Use a provider mock to prove blocked requests do not call the provider.",
        ...common,
      ];

    case "rls":
      return [
        "Show the exact CREATE POLICY and ALTER TABLE statements.",
        "Add local database tests for owner and non-owner access.",
        ...common,
      ];

    case DEPENDENCY_TEXT:
      return [
        "Include npm audit advisory URL, affected range, and patched version.",
        "Determine whether the vulnerable package is reachable in runtime or build path.",
        ...common,
      ];

    case "config":
      return [
        "Validate actual runtime headers, CORS, redirects, and middleware behavior.",
        "Add safe runtime probes for the deployed/local response.",
        ...common,
      ];

    case "runtime":
      return [
        "Capture HTTP status, headers, redirect location, and body excerpt.",
        "Repeat the probe against local/staging with deterministic fixtures.",
        ...common,
      ];

    case "generic":
      return common;
  }
}

function buildDecreaseConfidenceHints(
  finding: DetectionResult,
  family: ReturnType<typeof inferConfidenceFamily>,
): string[] {
  const common = [
    "A hidden helper may enforce the control outside the visible file.",
    "Framework middleware or deployment configuration may change runtime behavior.",
    "The code path may be unreachable in production.",
  ];

  switch (family) {
    case "auth":
      return [
        "Middleware may already protect the route.",
        "A wrapper such as withAuth or requireAuth may be applied outside the file.",
        ...common,
      ];

    case VALIDATION_TEXT:
      return [
        "Validation may occur inside a helper before the sink.",
        "The sink may use a typed DTO created elsewhere.",
        ...common,
      ];

    case OWNERSHIP_TEXT:
      return [
        "Ownership may be enforced by a lower-level repository/helper.",
        "Database RLS may block access even if app query appears broad.",
        ...common,
      ];

    case IMPORT_BOUNDARY_ID:
      return [
        "The imported module may be tree-shaken or server-only enforced by the framework.",
        "The import may be type-only and not bundled.",
        ...common,
      ];

    case DEPENDENCY_TEXT:
      return [
        "The vulnerable package may not be reachable in the app’s runtime/build path.",
        "The advisory may only affect an unused feature of the package.",
        ...common,
      ];

    case "config":
      return [
        "Headers may be added by hosting/CDN outside the repository.",
        "Middleware may be generated or configured outside the scanned files.",
        ...common,
      ];

    default:
      return common;
  }
}

function buildAuditorInterpretation(
  finding: DetectionResult,
  falsePositiveRisk: ConfidenceExplanation["falsePositiveRisk"],
): string {
  if (finding.confidence === "high" && falsePositiveRisk === "low") {
    return "Treat this as a strong audit finding. Fix it before launch unless the team can show clear counter-evidence.";
  }

  if (finding.confidence === "high") {
    return "Treat this as likely real, but verify the surrounding control flow before final severity sign-off.";
  }

  if (finding.confidence === "medium") {
    return "Treat this as a credible review finding. It needs code-flow review or a safe local/staging test before calling it proven.";
  }

  return "Treat this as a weak signal. It is useful for manual review but should not block launch by itself.";
}

function buildRecommendedNextStep(
  finding: DetectionResult,
  falsePositiveRisk: ConfidenceExplanation["falsePositiveRisk"],
): string {
  if (finding.launchBlocking && finding.confidence === "high") {
    return "Fix first, then add a regression test proving the unsafe path fails.";
  }

  if (finding.confidence === "low") {
    return "Keep as an informational review item unless additional evidence raises confidence.";
  }

  if (falsePositiveRisk === "high") {
    return "Manually review the surrounding code and add stronger detector evidence before treating this as a confirmed issue.";
  }

  if (finding.confidence === "medium") {
    return "Run a safe negative test or inspect helper/middleware flow to confirm whether the control exists.";
  }

  return "Keep as an informational review item unless additional evidence raises confidence.";
}

function inferFalsePositiveRisk(
  finding: DetectionResult,
  factors: ConfidenceExplanationFactor[],
): ConfidenceExplanation["falsePositiveRisk"] {
  const raises = factors.filter(
    (factor) => factor.effect === RAISES_CONFIDENCE,
  ).length;
  const lowers = factors.filter(
    (factor) => factor.effect === LOWERS_CONFIDENCE,
  ).length;

  if (finding.confidence === "high" && raises >= lowers) {
    return "low";
  }

  if (finding.confidence === "low" || lowers > raises) {
    return "high";
  }

  return "medium";
}

function labelConfidence(
  confidence: DetectionResult["confidence"],
): ConfidenceExplanation["confidenceLabel"] {
  switch (confidence) {
    case "high":
      return "High confidence";
    case "medium":
      return "Medium confidence";
    case "low":
      return "Low confidence";
  }
}

function familyLabel(family: ReturnType<typeof inferConfidenceFamily>): string {
  switch (family) {
    case "taint":
      return "source-to-sink taint";
    case "auth":
      return "authentication or authorization";
    case VALIDATION_TEXT:
      return "input validation";
    case OWNERSHIP_TEXT:
      return "ownership/IDOR";
    case IMPORT_BOUNDARY_ID:
      return "client/server boundary";
    case RATE_LIMIT_ID:
      return "rate-limit or cost-control";
    case "rls":
      return "database policy";
    case DEPENDENCY_TEXT:
      return "dependency audit";
    case "config":
      return "security configuration";
    case "runtime":
      return "runtime probe";
    case "generic":
      return "static audit";
  }
}

export function formatConfidenceExplanationMarkdown(
  explanation: ConfidenceExplanation,
): string {
  return [
    `### ${explanation.title}`,
    "",
    `- Pattern: ${explanation.patternId} (${explanation.patternName})`,
    `- Confidence: ${explanation.confidenceLabel}`,
    `- Severity: ${explanation.severity}`,
    `- False-positive risk: ${explanation.falsePositiveRisk}`,
    "",
    explanation.shortExplanation,
    "",
    `Why: ${explanation.whyThisConfidence}`,
    "",
    "Factors:",
    ...explanation.factors.map(
      (factor) => `- [${factor.effect}] ${factor.title}: ${factor.description}`,
    ),
    "",
    "What would increase confidence:",
    ...explanation.whatWouldIncreaseConfidence.map((item) => `- ${item}`),
    "",
    "What would decrease confidence:",
    ...explanation.whatWouldDecreaseConfidence.map((item) => `- ${item}`),
    "",
    `Auditor interpretation: ${explanation.auditorInterpretation}`,
    "",
    `Recommended next step: ${explanation.recommendedNextStep}`,
  ].join("\n");
}

function sortConfidenceExplanations(
  a: ConfidenceExplanation,
  b: ConfidenceExplanation,
): number {
  return (
    severityScore(b.severity) - severityScore(a.severity) ||
    confidenceScore(b.confidence) - confidenceScore(a.confidence) ||
    a.patternId.localeCompare(b.patternId) ||
    a.title.localeCompare(b.title)
  );
}

function severityScore(severity: DetectionResult["severity"]): number {
  switch (severity) {
    case "critical":
      return 4;
    case "high":
      return 3;
    case "warning":
      return 2;
    case "info":
      return 1;
  }
}

function confidenceScore(confidence: DetectionResult["confidence"]): number {
  switch (confidence) {
    case "high":
      return 3;
    case "medium":
      return 2;
    case "low":
      return 1;
  }
}

function createConfidenceExplanationId(finding: DetectionResult): string {
  return slug(
    [
      CONFIDENCE_FIELD,
      finding.patternId,
      finding.file,
      finding.line,
      finding.title,
    ].join(":"),
  );
}

function slug(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 140);
}
