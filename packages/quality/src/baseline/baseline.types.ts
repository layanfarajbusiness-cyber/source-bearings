const CONFIRMED_TEXT = "confirmed";
const CRITICAL_TEXT = "critical";
const POSSIBLE_TEXT = "possible";
const THRESHOLD_16 = 16;
const THRESHOLD_33 = 33;
const HTTP_STATUS_500 = 500;
const THRESHOLD_5381 = 5381;

export type BaselineVersion = "1";

export type BaselineSeverity =
  | "critical"
  | "warning"
  | "info";

export type BaselineConfidence =
  | "confirmed"
  | "likely"
  | "possible";

export type BaselineFindingStatus =
  | "active"
  | "resolved"
  | "ignored"
  | "unknown";

export type BaselineMetadata = {
  rootPath: string;
  baselinePath?: string;
  configPath?: string;
  packageManager?: string;
  command?: string;
  generatedAt: string;
  findingCount: number;
  fileCount?: number;
  profile?: Record<string, unknown>;
  [key: string]: unknown;
};

export type BaselineEvidence =
  | string
  | {
      kind?: string;
      message?: string;
      filePath?: string;
      line?: number;
      column?: number;
      snippet?: string;
      [key: string]: unknown;
    };

export type BaselineFinding = {
  ruleId: string;
  ruleName?: string;
  severity: BaselineSeverity;
  confidence: BaselineConfidence;
  filePath: string;
  line: number;
  column: number;
  message: string;
  fingerprint: string;
  category?: string;
  status?: BaselineFindingStatus;
  createdAt?: string;
  updatedAt?: string;
  evidence?: BaselineEvidence[];
  recommendation?: string;
  [key: string]: unknown;
};

export type Baseline = {
  version: BaselineVersion | string;
  createdAt: string;
  updatedAt: string;
  fingerprint: string;
  metadata: BaselineMetadata;
  findings: BaselineFinding[];
};

export type BaselineSummary = {
  version: string;
  fingerprint: string;
  findingCount: number;
  criticalFindings: number;
  warningFindings: number;
  infoFindings: number;
  confirmedFindings: number;
  likelyFindings: number;
  possibleFindings: number;
  fileCount: number;
  ruleCount: number;
  createdAt: string;
  updatedAt: string;
};

export type BaselineFindingFilter = {
  ruleIds?: string[];
  severities?: BaselineSeverity[];
  confidences?: BaselineConfidence[];
  filePaths?: string[];
  statuses?: BaselineFindingStatus[];
};

export type BaselineValidationIssue = {
  path: string;
  message: string;
  severity: "error" | "warning";
  received?: unknown;
};

export type BaselineValidationResult = {
  ok: boolean;
  errors: BaselineValidationIssue[];
  warnings: BaselineValidationIssue[];
};

export const BASELINE_VERSION: BaselineVersion = "1";

export const BASELINE_SEVERITIES: BaselineSeverity[] = [
  CRITICAL_TEXT,
  "warning",
  "info",
];

export const BASELINE_CONFIDENCES: BaselineConfidence[] = [
  CONFIRMED_TEXT,
  "likely",
  POSSIBLE_TEXT,
];

export const BASELINE_FINDING_STATUSES: BaselineFindingStatus[] = [
  "active",
  "resolved",
  "ignored",
  "unknown",
];

export function createBaselineObject(input: {
  fingerprint: string;
  metadata: BaselineMetadata;
  findings?: BaselineFinding[];
  version?: string;
  createdAt?: string;
  updatedAt?: string;
}): Baseline {
  const now = new Date().toISOString();

  return {
    version: input.version ?? BASELINE_VERSION,
    createdAt: normalizeIsoDate(input.createdAt) ?? now,
    updatedAt: normalizeIsoDate(input.updatedAt) ?? now,
    fingerprint: normalizeText(input.fingerprint),
    metadata: normalizeBaselineMetadata(input.metadata),
    findings: normalizeBaselineFindingArray(input.findings ?? []),
  };
}

export function createBaselineFindingObject(
  input: BaselineFinding,
): BaselineFinding {
  return normalizeBaselineFinding(input);
}

export function createBaselineMetadataObject(
  input: BaselineMetadata,
): BaselineMetadata {
  return normalizeBaselineMetadata(input);
}

export function summarizeBaselineObject(baseline: Baseline): BaselineSummary {
  const findings = normalizeBaselineFindingArray(baseline.findings);

  return {
    version: normalizeText(baseline.version),
    fingerprint: normalizeText(baseline.fingerprint),
    findingCount: findings.length,
    criticalFindings: countSeverity(findings, CRITICAL_TEXT),
    warningFindings: countSeverity(findings, "warning"),
    infoFindings: countSeverity(findings, "info"),
    confirmedFindings: countConfidence(findings, CONFIRMED_TEXT),
    likelyFindings: countConfidence(findings, "likely"),
    possibleFindings: countConfidence(findings, POSSIBLE_TEXT),
    fileCount: new Set(findings.map((finding) => finding.filePath)).size,
    ruleCount: new Set(findings.map((finding) => finding.ruleId)).size,
    createdAt: baseline.createdAt,
    updatedAt: baseline.updatedAt,
  };
}

export function validateBaselineObject(
  value: unknown,
): BaselineValidationResult {
  const issues: BaselineValidationIssue[] = [];

  if (!isRecord(value)) {
    return {
      ok: false,
      errors: [
        {
          path: "$",
          message: "Baseline must be an object.",
          severity: "error",
          received: value,
        },
      ],
      warnings: [],
    };
  }

  if (typeof value.version !== "string") {
    issues.push({
      path: "version",
      message: "Baseline version must be a string.",
      severity: "warning",
      received: value.version,
    });
  }

  if (typeof value.createdAt !== "string") {
    issues.push({
      path: "createdAt",
      message: "Baseline createdAt must be a string.",
      severity: "warning",
      received: value.createdAt,
    });
  }

  if (typeof value.updatedAt !== "string") {
    issues.push({
      path: "updatedAt",
      message: "Baseline updatedAt must be a string.",
      severity: "warning",
      received: value.updatedAt,
    });
  }

  if (typeof value.fingerprint !== "string") {
    issues.push({
      path: "fingerprint",
      message: "Baseline fingerprint must be a string.",
      severity: "warning",
      received: value.fingerprint,
    });
  }

  if (!isRecord(value.metadata)) {
    issues.push({
      path: "metadata",
      message: "Baseline metadata must be an object.",
      severity: "error",
      received: value.metadata,
    });
  }

  if (!Array.isArray(value.findings)) {
    issues.push({
      path: "findings",
      message: "Baseline findings must be an array.",
      severity: "error",
      received: value.findings,
    });
  } else {
    value.findings.forEach((finding, index) => {
      validateBaselineFindingShape(finding, `findings.${index}`, issues);
    });
  }

  const errors = issues.filter((issue) => issue.severity === "error");
  const warnings = issues.filter((issue) => issue.severity === "warning");

  return {
    ok: errors.length === 0,
    errors,
    warnings,
  };
}

export function isBaseline(value: unknown): value is Baseline {
  return validateBaselineObject(value).ok;
}

export function isBaselineFinding(value: unknown): value is BaselineFinding {
  const issues: BaselineValidationIssue[] = [];

  validateBaselineFindingShape(value, "$", issues);

  return issues.filter((issue) => issue.severity === "error").length === 0;
}

export function isBaselineSeverity(value: unknown): value is BaselineSeverity {
  return (
    typeof value === "string" &&
    BASELINE_SEVERITIES.includes(value as BaselineSeverity)
  );
}

export function isBaselineConfidence(value: unknown): value is BaselineConfidence {
  return (
    typeof value === "string" &&
    BASELINE_CONFIDENCES.includes(value as BaselineConfidence)
  );
}

export function isBaselineFindingStatus(
  value: unknown,
): value is BaselineFindingStatus {
  return (
    typeof value === "string" &&
    BASELINE_FINDING_STATUSES.includes(value as BaselineFindingStatus)
  );
}

export function normalizeBaselineSeverity(
  value: unknown,
  fallback: BaselineSeverity = "warning",
): BaselineSeverity {
  return isBaselineSeverity(value) ? value : fallback;
}

export function normalizeBaselineConfidence(
  value: unknown,
  fallback: BaselineConfidence = POSSIBLE_TEXT,
): BaselineConfidence {
  return isBaselineConfidence(value) ? value : fallback;
}

export function normalizeBaselineFindingStatus(
  value: unknown,
  fallback: BaselineFindingStatus = "active",
): BaselineFindingStatus {
  return isBaselineFindingStatus(value) ? value : fallback;
}

export function normalizeBaselineFinding(
  finding: BaselineFinding,
): BaselineFinding {
  const record = finding as unknown as Record<string, unknown>;

  return {
    ...finding,
    ruleId: normalizeText(record.ruleId).trim() || "unknown",
    ruleName: normalizeOptionalText(record.ruleName),
    severity: normalizeBaselineSeverity(record.severity),
    confidence: normalizeBaselineConfidence(record.confidence),
    filePath: normalizePath(normalizeText(record.filePath)),
    line: normalizeNonNegativeInteger(record.line, 0),
    column: normalizeNonNegativeInteger(record.column, 0),
    message: normalizeText(record.message),
    fingerprint: normalizeText(record.fingerprint).trim() || createFallbackFindingFingerprint(record),
    category: normalizeOptionalText(record.category),
    status:
      record.status === undefined
        ? undefined
        : normalizeBaselineFindingStatus(record.status),
    createdAt: normalizeIsoDate(record.createdAt),
    updatedAt: normalizeIsoDate(record.updatedAt),
    evidence:
      record.evidence === undefined
        ? undefined
        : normalizeBaselineEvidenceArray(record.evidence),
    recommendation: normalizeOptionalText(record.recommendation),
  };
}

export function normalizeBaselineFindingArray(
  findings: BaselineFinding[],
): BaselineFinding[] {
  return findings
    .filter((finding): finding is BaselineFinding => isRecord(finding))
    .map((finding) => normalizeBaselineFinding(finding))
    .sort(compareBaselineFindingObjects);
}

export function normalizeBaselineMetadata(
  metadata: BaselineMetadata,
): BaselineMetadata {
  const record: Record<string, unknown> = isRecord(metadata) ? metadata : {};

  return {
    ...record,
    rootPath: normalizePath(normalizeText(record.rootPath) || "."),
    baselinePath: normalizeOptionalPath(record.baselinePath),
    configPath: normalizeOptionalPath(record.configPath),
    packageManager: normalizeOptionalText(record.packageManager),
    command: normalizeOptionalText(record.command),
    generatedAt: normalizeIsoDate(record.generatedAt) ?? new Date().toISOString(),
    findingCount: normalizeNonNegativeInteger(record.findingCount, 0),
    fileCount:
      record.fileCount === undefined
        ? undefined
        : normalizeNonNegativeInteger(record.fileCount, 0),
    profile: isRecord(record.profile)
      ? record.profile
      : undefined,
  };
}

export function filterBaselineFindings(
  findings: BaselineFinding[],
  filter: BaselineFindingFilter = {},
): BaselineFinding[] {
  return normalizeBaselineFindingArray(findings).filter((finding) => {
    if (filter.ruleIds?.length && !filter.ruleIds.includes(finding.ruleId)) {
      return false;
    }

    if (
      filter.severities?.length &&
      !filter.severities.includes(finding.severity)
    ) {
      return false;
    }

    if (
      filter.confidences?.length &&
      !filter.confidences.includes(finding.confidence)
    ) {
      return false;
    }

    if (
      filter.filePaths?.length &&
      !filter.filePaths.map(normalizePath).includes(finding.filePath)
    ) {
      return false;
    }

    if (
      filter.statuses?.length &&
      (!finding.status || !filter.statuses.includes(finding.status))
    ) {
      return false;
    }

    return true;
  });
}

export function compareBaselineFindingObjects(
  left: BaselineFinding,
  right: BaselineFinding,
): number {
  return (
    baselineSeverityRank(right.severity) - baselineSeverityRank(left.severity) ||
    baselineConfidenceRank(right.confidence) -
      baselineConfidenceRank(left.confidence) ||
    left.ruleId.localeCompare(right.ruleId) ||
    left.filePath.localeCompare(right.filePath) ||
    left.line - right.line ||
    left.column - right.column ||
    left.fingerprint.localeCompare(right.fingerprint)
  );
}

export function baselineSeverityRank(severity: BaselineSeverity): number {
  const rank: Record<BaselineSeverity, number> = { critical: 3, warning: 2, info: 1 };

  return rank[severity];
}

export function baselineConfidenceRank(confidence: BaselineConfidence): number {
  const rank: Record<BaselineConfidence, number> = {
    confirmed: 3,
    likely: 2,
    possible: 1,
  };

  return rank[confidence];
}

function validateBaselineFindingShape(
  value: unknown,
  path: string,
  issues: BaselineValidationIssue[],
): void {
  if (!isRecord(value)) {
    issues.push({
      path,
      message: "Baseline finding must be an object.",
      severity: "error",
      received: value,
    });
    return;
  }

  if (typeof value.ruleId !== "string") {
    issues.push({
      path: `${path}.ruleId`,
      message: "Finding ruleId must be a string.",
      severity: "error",
      received: value.ruleId,
    });
  }

  if (typeof value.fingerprint !== "string") {
    issues.push({
      path: `${path}.fingerprint`,
      message: "Finding fingerprint must be a string.",
      severity: "warning",
      received: value.fingerprint,
    });
  }

  if (value.severity !== undefined && !isBaselineSeverity(value.severity)) {
    issues.push({
      path: `${path}.severity`,
      message: "Finding severity must be critical, warning, or info.",
      severity: "warning",
      received: value.severity,
    });
  }

  if (value.confidence !== undefined && !isBaselineConfidence(value.confidence)) {
    issues.push({
      path: `${path}.confidence`,
      message: "Finding confidence must be confirmed, likely, or possible.",
      severity: "warning",
      received: value.confidence,
    });
  }

  if (value.filePath !== undefined && typeof value.filePath !== "string") {
    issues.push({
      path: `${path}.filePath`,
      message: "Finding filePath must be a string.",
      severity: "warning",
      received: value.filePath,
    });
  }

  if (value.message !== undefined && typeof value.message !== "string") {
    issues.push({
      path: `${path}.message`,
      message: "Finding message must be a string.",
      severity: "warning",
      received: value.message,
    });
  }
}

function normalizeBaselineEvidenceArray(value: unknown): BaselineEvidence[] {
  const values = Array.isArray(value) ? value : [value];

  return values
    .map(normalizeBaselineEvidence)
    .filter((item): item is BaselineEvidence => item !== undefined);
}

function normalizeBaselineEvidence(value: unknown): BaselineEvidence | undefined {
  if (typeof value === "string") {
    const normalized = normalizeText(value);

    return normalized ? normalized.slice(0, HTTP_STATUS_500) : undefined;
  }

  if (isRecord(value)) {
    const output = removeEmptyFields({
      ...value,
      kind: normalizeOptionalText(value.kind),
      message: normalizeOptionalText(value.message),
      filePath: normalizeOptionalPath(value.filePath),
      line:
        value.line === undefined
          ? undefined
          : normalizeNonNegativeInteger(value.line, 0),
      column:
        value.column === undefined
          ? undefined
          : normalizeNonNegativeInteger(value.column, 0),
      snippet: normalizeOptionalText(value.snippet)?.slice(0, HTTP_STATUS_500),
    });

    return Object.keys(output).length > 0 ? output : undefined;
  }

  return undefined;
}

function createFallbackFindingFingerprint(
  record: Record<string, unknown>,
): string {
  return stableHash(
    [
      normalizeText(record.ruleId) || "unknown",
      normalizePath(normalizeText(record.filePath)),
      String(normalizeNonNegativeInteger(record.line, 0)),
      String(normalizeNonNegativeInteger(record.column, 0)),
      normalizeText(record.message),
    ].join(":"),
  );
}

function countSeverity(
  findings: BaselineFinding[],
  severity: BaselineSeverity,
): number {
  return findings.filter((finding) => finding.severity === severity).length;
}

function countConfidence(
  findings: BaselineFinding[],
  confidence: BaselineConfidence,
): number {
  return findings.filter((finding) => finding.confidence === confidence).length;
}

function removeEmptyFields(
  record: Record<string, unknown>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(record).filter(([, value]) => {
      if (value === undefined || value === null) {
        return false;
      }

      if (typeof value === "string" && value.trim() === "") {
        return false;
      }

      if (Array.isArray(value) && value.length === 0) {
        return false;
      }

      return true;
    }),
  );
}

function normalizeOptionalText(value: unknown): string | undefined {
  const normalized = normalizeText(value);

  return normalized ? normalized : undefined;
}

function normalizeOptionalPath(value: unknown): string | undefined {
  const normalized = normalizeOptionalText(value);

  return normalized ? normalizePath(normalized) : undefined;
}

function normalizeIsoDate(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const parsed = Date.parse(value);

  if (!Number.isFinite(parsed)) {
    return undefined;
  }

  return new Date(parsed).toISOString();
}

function normalizeNonNegativeInteger(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }

  return Math.max(0, Math.floor(value));
}

function normalizeText(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }

  return value.replace(/\s+/g, " ").trim();
}

function normalizePath(filePath: string): string {
  return filePath
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\.\//, "")
    .trim();
}

function stableHash(value: string): string {
  let hash = THRESHOLD_5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * THRESHOLD_33) ^ value.charCodeAt(index);
  }

  return (hash >>> 0).toString(THRESHOLD_16).padStart(8, "0");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export type BaselineComparison = {
  baselineFound?: boolean;
  newFindings?: string[];
  resolvedFindings?: string[];
  unchangedFindings?: string[];
  summary?: Record<string, unknown>;
};
