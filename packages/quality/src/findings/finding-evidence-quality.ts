import type { Finding } from "./finding.types";

export type TrustedEvidenceLocation = {
  filePath?: string;
  line?: number;
  column?: number;
};

export type TrustedFindingEvidence = {
  pattern: string;
  reason: string;
  affectedRole: string;
  recommendation: string;
  location?: TrustedEvidenceLocation;
  snippet?: string;
};

export type FindingWithEvidenceLike = Finding & {
  evidence?: unknown[];
  pattern?: unknown;
  detectedPattern?: unknown;
  reason?: unknown;
  affectedRole?: unknown;
  role?: unknown;
  whyItMatters?: unknown;
  recommendation?: unknown;
  suggestion?: unknown;
  fix?: unknown;
  message?: unknown;
  title?: unknown;
  problem?: unknown;
  filePath?: unknown;
  line?: unknown;
  startLine?: unknown;
  column?: unknown;
  category?: unknown;
};

const MAX_TEXT_LENGTH = 180;

export function enrichFindingEvidence<T extends Finding>(finding: T): T {
  const record = finding as FindingWithEvidenceLike;
  const existingEvidence = Array.isArray(record.evidence)
    ? record.evidence
    : [];

  const enrichedEvidence =
    existingEvidence.length > 0
      ? existingEvidence.map((item) =>
          normalizeTrustedEvidenceItem(item, record),
        )
      : [createTrustedEvidenceFromFinding(record)];

  return {
    ...finding,
    evidence: enrichedEvidence,
  } as T;
}

export function enrichFindingsEvidence<T extends Finding>(findings: T[]): T[] {
  return Array.isArray(findings)
    ? findings.map((finding) => enrichFindingEvidence(finding))
    : [];
}

export function createTrustedEvidenceFromFinding(
  finding: FindingWithEvidenceLike,
): TrustedFindingEvidence {
  return {
    pattern: firstText(
      finding.detectedPattern,
      finding.pattern,
      finding.title,
      finding.message,
      finding.problem,
      "Detected quality pattern",
    ),
    reason: firstText(
      finding.reason,
      finding.whyItMatters,
      finding.problem,
      finding.message,
      "This pattern can reduce maintainability, reliability, or delivery confidence.",
    ),
    affectedRole: firstText(
      finding.affectedRole,
      finding.role,
      inferAffectedRole(finding.category),
    ),
    recommendation: firstText(
      finding.recommendation,
      finding.suggestion,
      finding.fix,
      "Review the implementation and move toward the recommended design direction.",
    ),
    location: createEvidenceLocation(finding),
  };
}

function parseJsonEvidenceRecord(
  value: unknown,
): Record<string, unknown> | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const trimmed = value.trim();

  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) {
    return undefined;
  }

  try {
    const parsed = JSON.parse(trimmed);

    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    return undefined;
  }

  return undefined;
}

export function normalizeTrustedEvidenceItem(
  evidence: unknown,
  finding: Pick<
    Finding,
    "filePath" | "startLine" | "startColumn" | "recommendation" | "category"
  >,
): TrustedFindingEvidence {
  const parsedEvidence = parseJsonEvidenceRecord(evidence);

  if (parsedEvidence) {
    return normalizeTrustedEvidenceItem(parsedEvidence, finding);
  }

  if (evidence && typeof evidence === "object" && !Array.isArray(evidence)) {
    const record = evidence as Record<string, unknown>;

    const pattern =
      optionalText(record.pattern) ||
      optionalText(record.message) ||
      optionalText(record.description) ||
      optionalText(record.snippet) ||
      optionalText(record.text);

    if (pattern) {
      return removeEmptyTrustedEvidenceFields({
        pattern,
        reason:
          optionalText(record.reason) ||
          inferEvidenceReason(
            pattern,
            optionalText(record.snippet) || optionalText(record.text),
          ),
        affectedRole:
          optionalText(record.affectedRole) ||
          optionalText(record.role) ||
          inferEvidenceAffectedRole(
            pattern,
            optionalText(record.snippet) || optionalText(record.text),
            finding.category,
          ),
        recommendation:
          optionalText(record.recommendation) ||
          optionalText(record.suggestion) ||
          optionalText(record.fix) ||
          optionalText(finding.recommendation) ||
          "Review the finding and apply the rule-specific repair guidance.",
        location: normalizeTrustedEvidenceLocation(record, finding),
        snippet:
          optionalText(record.snippet) || optionalText(record.text) || pattern,
      });
    }
  }

  const text = compactText(String(evidence ?? ""));

  return removeEmptyTrustedEvidenceFields({
    pattern: text,
    reason: inferEvidenceReason(text, text),
    affectedRole: inferEvidenceAffectedRole(text, text, finding.category),
    recommendation:
      optionalText(finding.recommendation) ||
      "Review the finding and apply the rule-specific repair guidance.",
    location: {
      filePath: finding.filePath,
      line: finding.startLine,
      column: finding.startColumn,
    },
    snippet: text,
  });
}

export function hasTrustedEvidenceShape(evidence: unknown): boolean {
  if (!isRecord(evidence)) return false;

  return (
    hasText(evidence.pattern) &&
    hasText(evidence.reason) &&
    hasText(evidence.affectedRole) &&
    hasText(evidence.recommendation)
  );
}

function normalizeTrustedEvidenceLocation(
  record: Record<string, unknown>,
  finding: Pick<Finding, "filePath" | "startLine" | "startColumn">,
): TrustedFindingEvidence["location"] {
  const nested =
    record.location &&
    typeof record.location === "object" &&
    !Array.isArray(record.location)
      ? (record.location as Record<string, unknown>)
      : undefined;

  return {
    filePath:
      optionalText(nested?.filePath) ||
      optionalText(nested?.path) ||
      optionalText(record.filePath) ||
      optionalText(record.path) ||
      finding.filePath,
    line:
      normalizeNumber(nested?.line) ??
      normalizeNumber(record.line) ??
      finding.startLine,
    column:
      normalizeNumber(nested?.column) ??
      normalizeNumber(record.column) ??
      finding.startColumn,
  };
}

function inferEvidenceReason(pattern: string, snippet?: string): string {
  const searchable = `${pattern} ${snippet ?? ""}`;

  if (
    /\bfetch\s*\(|\baxios\b|\brequest\s*\.|\bresponse\s*\.|\bResponse\.json\b|\bNextResponse\b/i.test(
      searchable,
    )
  ) {
    return "A fetch call found in this evidence should be reviewed for clear API handling.";
  }

  if (
    /\b(test|tests|testing|spec|specification)\b|\bexpect\s*\(|\bassert\s*\(/i.test(
      searchable,
    )
  ) {
    return "A test-related pattern found in this evidence should be reviewed for meaningful coverage.";
  }

  if (
    /\buseState\b|\buseReducer\b|\bcreateContext\b|\bstate management\b|\bstate store\b|\breducer\b/i.test(
      searchable,
    )
  ) {
    return "A state-management pattern found in this evidence should be reviewed for clear ownership and update behavior.";
  }

  return "The rule captured concrete evidence for this finding.";
}

function inferEvidenceAffectedRole(
  pattern: string,
  snippet?: string,
  category?: unknown,
): string {
  const searchable = `${pattern} ${snippet ?? ""}`;

  if (
    /\bfetch\s*\(|\baxios\b|\brequest\s*\.|\bresponse\s*\.|\bResponse\.json\b|\bNextResponse\b/i.test(
      searchable,
    )
  ) {
    return "API owner / backend developer";
  }

  if (
    /\b(test|tests|testing|spec|specification)\b|\bexpect\s*\(|\bassert\s*\(/i.test(
      searchable,
    )
  ) {
    return "Test owner / quality reviewer";
  }

  if (
    /\buseState\b|\buseReducer\b|\bcreateContext\b|\bstate management\b|\bstate store\b|\breducer\b/i.test(
      searchable,
    )
  ) {
    return "Frontend owner / component maintainer";
  }

  return inferAffectedRole(category);
}

function removeEmptyTrustedEvidenceFields(
  evidence: TrustedFindingEvidence,
): TrustedFindingEvidence {
  const cleaned: TrustedFindingEvidence = {
    pattern: evidence.pattern,
    reason: evidence.reason,
    affectedRole: evidence.affectedRole,
    recommendation: evidence.recommendation,
  };

  if (hasText(evidence.snippet)) {
    cleaned.snippet = evidence.snippet;
  }

  const location = evidence.location;
  const cleanedLocation: TrustedEvidenceLocation = {};

  if (hasText(location?.filePath)) {
    cleanedLocation.filePath = location?.filePath;
  }

  if (typeof location?.line === "number" && Number.isFinite(location.line)) {
    cleanedLocation.line = location.line;
  }

  if (
    typeof location?.column === "number" &&
    Number.isFinite(location.column)
  ) {
    cleanedLocation.column = location.column;
  }

  if (Object.keys(cleanedLocation).length > 0) {
    cleaned.location = cleanedLocation;
  }

  return cleaned;
}

function normalizeNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }

  return undefined;
}

export function hasTrustedFindingEvidence(finding: Finding): boolean {
  const record = finding as FindingWithEvidenceLike;
  const evidence = Array.isArray(record.evidence) ? record.evidence : [];

  return evidence.length > 0 && evidence.every(hasTrustedEvidenceShape);
}

function createEvidenceLocation(
  value: FindingWithEvidenceLike | Record<string, unknown>,
): TrustedEvidenceLocation | undefined {
  const filePath = optionalText(value.filePath);
  const line = normalizePositiveNumber(value.line ?? value.startLine);
  const column = normalizePositiveNumber(value.column);

  if (!filePath && line === undefined && column === undefined) return undefined;

  return {
    ...(filePath ? { filePath } : {}),
    ...(line !== undefined ? { line } : {}),
    ...(column !== undefined ? { column } : {}),
  };
}

function inferAffectedRole(category: unknown): string {
  const normalized = String(category ?? "").trim();

  switch (normalized) {
    case "ui":
      return "Frontend developer / user experience owner";
    case "api":
      return "API owner / backend developer";
    case "typescript":
      return "TypeScript maintainer";
    case "performance":
      return "Performance owner";
    case "testing":
      return "Test owner / reviewer";
    case "configuration":
      return "Project maintainer";
    case "structure":
      return "Repository maintainer";
    case "state":
      return "Frontend state owner";
    case "crossFile":
      return "Architecture reviewer";
    case "maintainability":
      return "Code maintainer";
    default:
      return "Code reviewer";
  }
}

function firstText(...values: unknown[]): string {
  for (const value of values) {
    const normalized = optionalText(value);
    if (normalized) return normalized;
  }

  return "Review this finding.";
}

function optionalText(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;

  const normalized = compactText(value);
  return normalized.length > 0 ? normalized : undefined;
}

function compactText(value: string): string {
  return value.replace(/\s+/g, " ").trim().slice(0, MAX_TEXT_LENGTH);
}

function hasText(value: unknown): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

function normalizePositiveNumber(value: unknown): number | undefined {
  const number = Number(value);

  if (!Number.isFinite(number) || number <= 0) return undefined;
  return Math.trunc(number);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}
