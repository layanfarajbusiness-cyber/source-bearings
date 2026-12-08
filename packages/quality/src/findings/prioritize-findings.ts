import type { Finding } from "./finding.types";
const CONFIDENCE_FIELD_2 = "confidence";
const SEVERITY_FIELD_2 = "severity";

const CONFIDENCE_FIELD = CONFIDENCE_FIELD_2;
const SEVERITY_FIELD = SEVERITY_FIELD_2;
const FILEPATH_LABEL = "filePath";
const THRESHOLD_12 = 12;
const THRESHOLD_16 = 16;
const THRESHOLD_18 = 18;
const THRESHOLD_25 = 25;
const THRESHOLD_30 = 30;
const THRESHOLD_75 = 75;
const THRESHOLD_80 = 80;
const THRESHOLD_90 = 90;
const THRESHOLD_100 = 100;
const THRESHOLD_120 = 120;
const THRESHOLD_150 = 150;

const PRIORITIZE_FINDINGS_45_THRESHOLD = 45;
const CRITICAL_TEXT = "critical";
const CONFIRMED_TEXT = "confirmed";
const POSSIBLE_TEXT = "possible";
const SEVERITY_TEXT = SEVERITY_FIELD;
const CONFIDENCE_TEXT = CONFIDENCE_FIELD;

export type FindingPriorityBand = "highest" | "high" | "medium" | "low";
export type LegacyPriorityBand = "critical" | "high" | "medium" | "low";

export type FindingPriority = Finding & {
  id: string;
  finding: Finding;
  fingerprint: string;
  ruleId: string;
  severity: Finding["severity"];
  confidence: Finding["confidence"];
  category: string;
  filePath: string;
  score: number;
  priorityScore: number;
  band: FindingPriorityBand;
  priorityBand: FindingPriorityBand | LegacyPriorityBand;
  severityWeight: number;
  confidenceWeight: number;
  impactWeight: number;
  locationWeight: number;
  reason: string;
  reasons: string[];
  priorityReasons: string[];
};

export type RankedFinding = FindingPriority;
export type PrioritizedFinding = FindingPriority;

type PriorityInput = {
  finding: Finding;
  score?: unknown;
  band?: unknown;
  severityWeight?: unknown;
  confidenceWeight?: unknown;
  impactWeight?: unknown;
  locationWeight?: unknown;
  reason?: unknown;
  reasons?: unknown;
};

export type PrioritizeOptions = {
  maxFindings?: number;
  maxItems?: number;
  includeInfo?: boolean;
  includePossible?: boolean;
  minConfidence?: "confirmed" | "likely" | "possible";
  criticalFirst?: boolean;
  preferConfirmed?: boolean;
  preferStableRules?: boolean;
  preferCrossFileImpact?: boolean;
};

type PrioritizeFindingsInput = {
  findings?: readonly Finding[];
  maxFindings?: number;
  maxItems?: number;
  options?: PrioritizeOptions;
};

function isPrioritizeFindingsInput(
  value: readonly Finding[] | PrioritizeFindingsInput,
): value is PrioritizeFindingsInput {
  return !Array.isArray(value);
}

const DEFAULT_REASON =
  "Priority calculated from severity, confidence, impact, and location.";

function normalizeText(value: unknown, fallback = "unknown"): string {
  const text = String(value ?? "").trim();
  return text.length > 0 ? text : fallback;
}

function normalizePath(value: unknown): string {
  const normalized = String(value ?? "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\//, "");

  return normalized.length > 0 ? normalized : "unknown";
}

function clampScore(value: unknown): number {
  const numberValue = Number(value);
  if (!Number.isFinite(numberValue)) return 0;
  return Math.max(0, Math.min(THRESHOLD_100, Math.round(numberValue)));
}

function normalizeSeverityValue(value: unknown): Finding["severity"] {
  if (value === CRITICAL_TEXT || value === "warning" || value === "info") {
    return value;
  }

  return "warning";
}

function normalizeConfidenceValue(value: unknown): Finding["confidence"] {
  if (value === CONFIRMED_TEXT || value === "likely" || value === POSSIBLE_TEXT) {
    return value;
  }

  return POSSIBLE_TEXT;
}

function getFindingValue(finding: Finding, key: string): unknown {
  if (!Object.prototype.hasOwnProperty.call(finding, key)) {
    return undefined;
  }

  return finding[key as keyof Finding];
}

function getFindingId(finding: Finding): string {
  const id = getFindingValue(finding, "id");
  if (typeof id === "string" && id.trim()) return id.trim();

  const fingerprint = getFindingValue(finding, "fingerprint");
  if (typeof fingerprint === "string" && fingerprint.trim()) return fingerprint.trim();

  return [
    normalizeText(getFindingValue(finding, "ruleId")),
    normalizePath(getFindingValue(finding, FILEPATH_LABEL)),
    String(getFindingValue(finding, "line") ?? getFindingValue(finding, "startLine") ?? "1"),
  ].join(":");
}

function findingFingerprint(finding: Finding): string {
  const fingerprint = getFindingValue(finding, "fingerprint");
  if (typeof fingerprint === "string" && fingerprint.trim()) {
    return fingerprint.trim();
  }

  const dedupeKey = (finding as { dedupeKey?: unknown }).dedupeKey;
  if (typeof dedupeKey === "string" && dedupeKey.trim()) {
    return dedupeKey.trim();
  }

  return getFindingId(finding);
}

function severityWeight(severity: unknown): number {
  switch (normalizeText(severity).toLowerCase()) {
    case CRITICAL_TEXT:
      return PRIORITIZE_FINDINGS_45_THRESHOLD;
    case "warning":
      return THRESHOLD_30;
    case "info":
      return THRESHOLD_12;
    default:
      return 10;
  }
}

function confidenceWeight(confidence: unknown): number {
  switch (normalizeText(confidence).toLowerCase()) {
    case CONFIRMED_TEXT:
      return THRESHOLD_25;
    case "likely":
      return THRESHOLD_18;
    case POSSIBLE_TEXT:
      return 8;
    default:
      return 8;
  }
}

function impactWeight(category: unknown): number {
  const normalized = normalizeText(category, "").toLowerCase();

  if (
    normalized.includes("api") ||
    normalized.includes("data") ||
    normalized.includes("boundary") ||
    normalized.includes("architecture")
  ) {
    return THRESHOLD_16;
  }

  if (
    normalized.includes("typescript") ||
    normalized.includes("testing") ||
    normalized.includes("state") ||
    normalized.includes("structure")
  ) {
    return 10;
  }

  if (normalized.includes("ui")) return 8;

  return 4;
}

function locationWeight(path: unknown): number {
  const normalized = normalizePath(path).toLowerCase();

  if (
    normalized.includes("/api/") ||
    normalized.endsWith("route.ts") ||
    normalized.endsWith("route.tsx") ||
    normalized.endsWith("middleware.ts") ||
    normalized.endsWith("middleware.tsx")
  ) {
    return 10;
  }

  if (
    normalized.includes("/app/") ||
    normalized.includes("/pages/") ||
    normalized.includes("/server/") ||
    normalized.includes("/services/") ||
    normalized.includes("/lib/")
  ) {
    return 9;
  }

  if (
    normalized.includes("/dist/") ||
    normalized.includes("/build/") ||
    normalized.includes("/coverage/") ||
    normalized.includes("/node_modules/")
  ) {
    return -15;
  }

  return 4;
}

export function getFindingPriorityBand(score: number): FindingPriorityBand {
  if (score >= THRESHOLD_90) return "highest";
  if (score >= THRESHOLD_75) return "high";
  if (score >= PRIORITIZE_FINDINGS_45_THRESHOLD) return "medium";
  return "low";
}

export function getPriorityBand(score: number): LegacyPriorityBand {
  if (score >= THRESHOLD_150) return CRITICAL_TEXT;
  if (score >= THRESHOLD_120) return "high";
  if (score >= THRESHOLD_80) return "medium";
  return "low";
}

export function normalizeFindingPriority(input: PriorityInput): FindingPriority {
  const finding = input.finding;
  const normalizedSeverity = normalizeSeverityValue(getFindingValue(finding, SEVERITY_TEXT));
  const normalizedConfidence = normalizeConfidenceValue(getFindingValue(finding, CONFIDENCE_TEXT));
  const normalizedCategory = normalizeText(getFindingValue(finding, "category"));
  const normalizedFilePath = normalizePath(getFindingValue(finding, FILEPATH_LABEL));

  const score = clampScore(input.score);
  const band = isFindingPriorityBand(input.band)
    ? input.band
    : getFindingPriorityBand(score);

  const severityScore = clampScore(input.severityWeight);
  const confidenceScore = clampScore(input.confidenceWeight);
  const impactScore = clampScore(input.impactWeight);
  const locationScore = clampScore(input.locationWeight);

  const reasons = Array.isArray(input.reasons)
    ? input.reasons.map(String).filter(Boolean)
    : [];

  const reason =
    typeof input.reason === "string" && input.reason.trim()
      ? input.reason.trim()
      : DEFAULT_REASON;

  const id = getFindingId(finding);

  return {
    ...finding,
    id,
    finding,
    fingerprint: findingFingerprint(finding),
    ruleId: normalizeText(getFindingValue(finding, "ruleId")),
    severity: normalizedSeverity,
    confidence: normalizedConfidence,
    category: normalizedCategory,
    filePath: normalizedFilePath,
    score,
    priorityScore: score,
    band,
    priorityBand: band,
    severityWeight: severityScore,
    confidenceWeight: confidenceScore,
    impactWeight: impactScore,
    locationWeight: locationScore,
    reason,
    reasons: reasons.length > 0 ? reasons : [reason],
    priorityReasons: reasons.length > 0 ? reasons : [reason],
  };
}

export function createFindingPriority(input: PriorityInput): FindingPriority {
  return normalizeFindingPriority(input);
}

export function calculateFindingPriority(finding: Finding): FindingPriority {
  const severityScore = severityWeight(getFindingValue(finding, SEVERITY_TEXT));
  const confidenceScore = confidenceWeight(getFindingValue(finding, CONFIDENCE_TEXT));
  const impactScore = impactWeight(getFindingValue(finding, "category"));
  const locationScore = locationWeight(getFindingValue(finding, FILEPATH_LABEL));

  const score = clampScore(
    severityScore + confidenceScore + impactScore + locationScore,
  );

  return createFindingPriority({
    finding,
    score,
    severityWeight: severityScore,
    confidenceWeight: confidenceScore,
    impactWeight: impactScore,
    locationWeight: Math.max(0, locationScore),
    reason: DEFAULT_REASON,
    reasons: [
      `severity:${normalizeText(getFindingValue(finding, SEVERITY_TEXT))}`,
      `confidence:${normalizeText(getFindingValue(finding, CONFIDENCE_TEXT))}`,
      `category:${normalizeText(getFindingValue(finding, "category"))}`,
      `location:${normalizePath(getFindingValue(finding, FILEPATH_LABEL))}`,
    ],
  });
}

export function rankFinding(finding: Finding): RankedFinding {
  const ranked = calculateFindingPriority(finding);
  return {
    ...ranked,
    priorityBand: getPriorityBand(toLegacyPriorityScore(ranked)),
  };
}

export function sortPrioritizedFindings(
  priorities: readonly FindingPriority[] = [],
): FindingPriority[] {
  return [...priorities].sort((left, right) => {
    if (right.priorityScore !== left.priorityScore) {
      return right.priorityScore - left.priorityScore;
    }

    const severityDelta =
      severityRank(right.severity) - severityRank(left.severity);
    if (severityDelta !== 0) return severityDelta;

    const confidenceDelta =
      confidenceRank(right.confidence) - confidenceRank(left.confidence);
    if (confidenceDelta !== 0) return confidenceDelta;

    return left.filePath.localeCompare(right.filePath);
  });
}

export function prioritizeFindings(
  input: readonly Finding[] | PrioritizeFindingsInput = [],
  options: PrioritizeOptions = {},
): FindingPriority[] {
  const findings: readonly Finding[] = isPrioritizeFindingsInput(input)
    ? input.findings ?? []
    : input;

  const mergedOptions: PrioritizeOptions = isPrioritizeFindingsInput(input)
    ? {
        ...options,
        ...(input.options ?? {}),
        maxFindings:
          input.maxFindings ??
          input.options?.maxFindings ??
          options.maxFindings,
        maxItems:
          input.maxItems ??
          input.options?.maxItems ??
          options.maxItems,
      }
    : options;

  const filtered = findings.filter((finding: Finding) => {
    if (mergedOptions.includeInfo === false && finding.severity === "info") {
      return false;
    }

    if (
      mergedOptions.includePossible === false &&
      finding.confidence === POSSIBLE_TEXT
    ) {
      return false;
    }

    if (
      mergedOptions.minConfidence &&
      confidenceRank(String(finding.confidence)) <
        confidenceRank(mergedOptions.minConfidence)
    ) {
      return false;
    }

    return true;
  });

  const limit = Math.max(
    0,
    Math.floor(
      Number(
        mergedOptions.maxFindings ??
          mergedOptions.maxItems ??
          filtered.length,
      ),
    ),
  );

  return sortPrioritizedFindings(filtered.map(rankFinding)).slice(0, limit);
}

export function prioritizeFindingsByImpact(
  input: readonly Finding[] | PrioritizeFindingsInput = [],
  options: PrioritizeOptions = {},
): FindingPriority[] {
  return prioritizeFindings(input, options);
}

export function isHighPriorityFinding(priority: FindingPriority): boolean {
  return priority.band === "highest" || priority.band === "high";
}

export function hasHighPriorityFindings(
  priorities: readonly FindingPriority[] = [],
): boolean {
  return priorities.some(isHighPriorityFinding);
}

export type FindingPrioritySummary = {
  totalFindings: number;
  highestPriority: number;
  highPriority: number;
  mediumPriority: number;
  lowPriority: number;
  highestPriorityFindings: number;
  highPriorityFindings: number;
  mediumPriorityFindings: number;
  lowPriorityFindings: number;
  topScore: number;
  averageScore: number;
  hasHighPriorityFindings: boolean;
};

export function getFindingPrioritySummary(
  priorities: readonly FindingPriority[] = [],
): FindingPrioritySummary {
  const totalScore = priorities.reduce(
    (sum, priority) => sum + priority.priorityScore,
    0,
  );

  const topScore = priorities.reduce(
    (highest, priority) => Math.max(highest, priority.priorityScore),
    0,
  );

  return {
    totalFindings: priorities.length,

    highestPriority: priorities.filter((priority) => priority.band === "highest").length,
    highPriority: priorities.filter((priority) => priority.band === "high").length,
    mediumPriority: priorities.filter((priority) => priority.band === "medium").length,
    lowPriority: priorities.filter((priority) => priority.band === "low").length,

    highestPriorityFindings: priorities.filter((priority) => priority.band === "highest").length,
    highPriorityFindings: priorities.filter((priority) => priority.band === "high").length,
    mediumPriorityFindings: priorities.filter((priority) => priority.band === "medium").length,
    lowPriorityFindings: priorities.filter((priority) => priority.band === "low").length,

    topScore,
    averageScore:
      priorities.length > 0 ? Math.round(totalScore / priorities.length) : 0,
    hasHighPriorityFindings: hasHighPriorityFindings(priorities),
  };
}

function isFindingPriorityBand(value: unknown): value is FindingPriorityBand {
  return (
    value === "highest" ||
    value === "high" ||
    value === "medium" ||
    value === "low"
  );
}

function severityRank(value: string): number {
  switch (value.toLowerCase()) {
    case CRITICAL_TEXT:
      return PRIORITIZE_FINDINGS_45_THRESHOLD;
    case "warning":
      return 2;
    case "info":
      return 1;
    default:
      return 0;
  }
}

function confidenceRank(value: string): number {
  switch (value.toLowerCase()) {
    case CONFIRMED_TEXT:
      return THRESHOLD_25;
    case "likely":
      return 2;
    case POSSIBLE_TEXT:
      return 1;
    default:
      return 0;
  }
}

function toLegacyPriorityScore(priority: FindingPriority): number {
  return (
    priority.severityWeight * 2 +
    priority.confidenceWeight * 2 +
    priority.impactWeight * 2 +
    priority.locationWeight
  );
}
