export type PublicFindingExplanationConfidence = "high" | "medium" | "low";

export type PublicFindingExplanationSeverity = "critical" | "warning" | "info";

export type PublicFindingExplanation = {
  problem: string;
  evidence: string[];
  whyItMatters: string;
  recommendedFix: string;
  safeFixOrder: string[];
  doNotDo: string[];
  confidence: PublicFindingExplanationConfidence;
  falsePositiveGuidance: string;
  expectedResult: string;
};

export type PublicFindingExplanationIssue = {
  field: keyof PublicFindingExplanation;
  message: string;
};

export type PublicFindingExplanationValidationResult = {
  ok: boolean;
  issues: PublicFindingExplanationIssue[];
};

export type PublicFindingExplanationInput = Partial<PublicFindingExplanation>;

const MIN_USEFUL_TEXT_LENGTH = 12;

const GENERIC_WEAK_PHRASES = [
  "fix the shown examples first",
  "scanner found a repeated quality risk",
  "should be reviewed and fixed deliberately",
  "fixing this reduces future debugging",
  "start with exported functions",
  "add explicit parameter and return types",
];

export function createPublicFindingExplanation(
  input: PublicFindingExplanationInput,
): PublicFindingExplanation {
  return {
    problem: normalizeText(input.problem),
    evidence: normalizeTextList(input.evidence),
    whyItMatters: normalizeText(input.whyItMatters),
    recommendedFix: normalizeText(input.recommendedFix),
    safeFixOrder: normalizeTextList(input.safeFixOrder),
    doNotDo: normalizeTextList(input.doNotDo),
    confidence: normalizeConfidence(input.confidence),
    falsePositiveGuidance: normalizeText(input.falsePositiveGuidance),
    expectedResult: normalizeText(input.expectedResult),
  };
}

export function validatePublicFindingExplanation(
  input: PublicFindingExplanationInput,
): PublicFindingExplanationValidationResult {
  const explanation = createPublicFindingExplanation(input);
  const issues: PublicFindingExplanationIssue[] = [];

  requireUsefulText(issues, "problem", explanation.problem);
  requireUsefulText(issues, "whyItMatters", explanation.whyItMatters);
  requireUsefulText(issues, "recommendedFix", explanation.recommendedFix);
  requireUsefulText(issues, "falsePositiveGuidance", explanation.falsePositiveGuidance);
  requireUsefulText(issues, "expectedResult", explanation.expectedResult);

  requireUsefulTextList(issues, "evidence", explanation.evidence);
  requireUsefulTextList(issues, "safeFixOrder", explanation.safeFixOrder);
  requireUsefulTextList(issues, "doNotDo", explanation.doNotDo);

  if (!isPublicFindingExplanationConfidence(explanation.confidence)) {
    issues.push({
      field: "confidence",
      message: "confidence must be high, medium, or low.",
    });
  }

  for (const [field, value] of publicFindingExplanationTextEntries(explanation)) {
    if (containsGenericWeakGuidance(value)) {
      issues.push({
        field,
        message: `${field} uses generic weak guidance instead of rule-specific guidance.`,
      });
    }
  }

  return {
    ok: issues.length === 0,
    issues,
  };
}

export function assertValidPublicFindingExplanation(
  input: PublicFindingExplanationInput,
): asserts input is PublicFindingExplanation {
  const result = validatePublicFindingExplanation(input);

  if (!result.ok) {
    const message = result.issues
      .map((issue) => `${String(issue.field)}: ${issue.message}`)
      .join("; ");

    throw new Error(
      `Invalid public finding explanation: ${message}\n` +
        `problem=${JSON.stringify(input.problem)}\n` +
        `recommendedFix=${JSON.stringify(input.recommendedFix)}\n` +
        `evidence=${JSON.stringify(input.evidence)}`
    );
  }
}

export function isPublicFindingExplanationConfidence(
  value: unknown,
): value is PublicFindingExplanationConfidence {
  return value === "high" || value === "medium" || value === "low";
}

export function containsGenericWeakGuidance(value: string): boolean {
  const normalized = value.toLowerCase().replace(/\s+/g, " ").trim();

  if (!normalized) {
    return true;
  }

  // These are concrete, rule-specific repair instructions. They may contain
  // short verbs like "add" or "verify", but they are not generic fallback text.
  if (isKnownRuleSpecificPublicGuidance(normalized)) {
    return false;
  }

  const genericWeakPhrases = [
    "scanner found a repeated quality risk",
    "fix the shown examples first",
    "review and fix",
    "quality issue",
    "improve maintainability",
    "reduces future debugging",
    "change the affected code",
    "satisfies the named rule",
    "apply the concrete repair required by this finding",
    "apply the concrete repair required by this recommendation",
  ];

  return genericWeakPhrases.some((phrase) => normalized.includes(phrase));
}

function isKnownRuleSpecificPublicGuidance(normalized: string): boolean {
  const ruleSpecificSignals = [
    "explicit parameter and return types",
    "exported function or public callback",
    "focused test beside the production file",
    "matching test directory",
    "accessible name",
    "aria-label",
    "aria-labelledby",
    "root readme",
    "root .gitignore",
    "package name",
    "project scripts",
    "split the file by responsibility",
    "extracting constants",
    "type definitions",
    "pure helper functions",
    "remove it if unused",
    "route it if it is an entry point",
    "import it from the intended feature boundary",
    "matching test file",
    "test coverage",
    "t-001",
    "e-001",
    "e-013",
    "g-009",
    "x-004",
    "affected typescript boundary",
    "source file should be linked",
    "typecheck",
    "package.json should expose a stable name",
    "root .gitignore should exclude",
    "root readme should document",
    "accessible name",
    "semantic control behavior",
    "configured size threshold",
  ];

  return ruleSpecificSignals.some((signal) => normalized.includes(signal));
}

function requireUsefulText(
  issues: PublicFindingExplanationIssue[],
  field: keyof PublicFindingExplanation,
  value: string,
): void {
  if (!isUsefulText(value)) {
    issues.push({
      field,
      message: `${field} must contain useful, specific text.`,
    });
  }
}

function requireUsefulTextList(
  issues: PublicFindingExplanationIssue[],
  field: keyof PublicFindingExplanation,
  value: string[],
): void {
  if (value.length === 0 || !value.every(isUsefulText)) {
    issues.push({
      field,
      message: `${field} must contain at least one useful, specific item.`,
    });
  }
}

function publicFindingExplanationTextEntries(
  explanation: PublicFindingExplanation,
): Array<[keyof PublicFindingExplanation, string]> {
  return [
    ["problem", explanation.problem],
    ["whyItMatters", explanation.whyItMatters],
    ["recommendedFix", explanation.recommendedFix],
    ["falsePositiveGuidance", explanation.falsePositiveGuidance],
    ...explanation.evidence.map((item): [keyof PublicFindingExplanation, string] => [
      "evidence",
      item,
    ]),
    ...explanation.doNotDo.map((item): [keyof PublicFindingExplanation, string] => [
      "doNotDo",
      item,
    ]),
  ];
}

function isUsefulText(value: string): boolean {
  return normalizeText(value).length >= MIN_USEFUL_TEXT_LENGTH;
}

function normalizeConfidence(
  value: unknown,
): PublicFindingExplanationConfidence {
  return isPublicFindingExplanationConfidence(value) ? value : "medium";
}

function normalizeText(value: unknown): string {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeTextList(value: unknown): string[] {
  const list = Array.isArray(value) ? value : [];

  return [
    ...new Set(
      list
        .map(normalizeText)
        .filter(Boolean),
    ),
  ];
}

function normalizeForComparison(value: string): string {
  return normalizeText(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}
