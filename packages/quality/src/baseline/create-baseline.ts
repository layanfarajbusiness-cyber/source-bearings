import type { FileContext } from "../context/file-context";
import type { Finding } from "../findings/finding.types";
import type { ProjectProfile } from "../profiler/project-profile.types";
import {
  createProjectFingerprint,
  type ProjectFingerprint,
  type ProjectFingerprintOptions,
} from "./project-fingerprint";
import type {
  Baseline,
  BaselineFinding,
  BaselineMetadata,
} from "./baseline.types";
const CONFIDENCE_FIELD_2 = "confidence";
const SEVERITY_FIELD_2 = "severity";

const CONFIDENCE_FIELD = CONFIDENCE_FIELD_2;
const SEVERITY_FIELD = SEVERITY_FIELD_2;
const THRESHOLD_16 = 16;
const THRESHOLD_33 = 33;
const HTTP_STATUS_500 = 500;
const THRESHOLD_5381 = 5381;

const CRITICAL_TEXT = "critical";

export type CreateBaselineInput = {
  rootPath?: string;
  findings: Finding[];
  files?: FileContext[];
  profile?: ProjectProfile;
  packageManager?: string;
  command?: string;
  configPath?: string;
  baselinePath?: string;
  includeResolvedFindings?: boolean;
  metadata?: Record<string, unknown>;
};

export type CreateBaselineOptions = ProjectFingerprintOptions & {
  version?: string;
  sortFindings?: boolean;
  dedupeFindings?: boolean;
  includeEvidence?: boolean;
  includeRecommendations?: boolean;
};

export type CreateBaselineResult = {
  baseline: Baseline;
  fingerprint: ProjectFingerprint;
  findingCount: number;
  criticalFindings: number;
  warningFindings: number;
  infoFindings: number;
  summary: string;
};

const DEFAULT_BASELINE_VERSION = "1";

export function createBaseline(
  input: CreateBaselineInput,
  options: CreateBaselineOptions = {},
): CreateBaselineResult {
  const now = "1970-01-01T00:00:00.000Z";
  const rootPath = normalizePath(input.rootPath ?? ".");
  const findings = normalizeBaselineFindings(input.findings, {
    sortFindings: options.sortFindings ?? true,
    dedupeFindings: options.dedupeFindings ?? true,
    includeEvidence: options.includeEvidence ?? true,
    includeRecommendations: options.includeRecommendations ?? true,
  });

  const fingerprint = createProjectFingerprint(
    {
      rootPath,
      files: input.files,
      findings: input.findings,
      profile: input.profile,
      packageManager: input.packageManager,
      includeFindings: true,
    },
    {
      includeFindings: true,
      includeGeneratedFiles: options.includeGeneratedFiles,
      includeTestFiles: options.includeTestFiles,
      includeTimestamps: options.includeTimestamps,
    },
  );

  const baseline: Baseline = {
    version: options.version ?? DEFAULT_BASELINE_VERSION,
    createdAt: now,
    updatedAt: now,
    fingerprint: fingerprint.fingerprint,
    metadata: createBaselineMetadata({
      rootPath,
      packageManager: input.packageManager,
      command: input.command,
      configPath: input.configPath,
      baselinePath: input.baselinePath,
      findingCount: findings.length,
      files: input.files,
      profile: input.profile,
      metadata: input.metadata,
    }),
    findings,
  } as Baseline;

  return {
    baseline,
    fingerprint,
    findingCount: findings.length,
    criticalFindings: countBaselineSeverity(findings, CRITICAL_TEXT),
    warningFindings: countBaselineSeverity(findings, "warning"),
    infoFindings: countBaselineSeverity(findings, "info"),
    summary: buildCreateBaselineSummary({
      findingCount: findings.length,
      criticalFindings: countBaselineSeverity(findings, CRITICAL_TEXT),
      warningFindings: countBaselineSeverity(findings, "warning"),
      infoFindings: countBaselineSeverity(findings, "info"),
      fingerprint: fingerprint.fingerprint,
    }),
  };
}

export function createEmptyBaseline(input: {
  rootPath?: string;
  packageManager?: string;
  command?: string;
  configPath?: string;
  baselinePath?: string;
  metadata?: Record<string, unknown>;
} = {}): Baseline {
  const now = "1970-01-01T00:00:00.000Z";
  const rootPath = normalizePath(input.rootPath ?? ".");
  const fingerprint = createProjectFingerprint({
    rootPath,
    findings: [],
    packageManager: input.packageManager,
  });

  return {
    version: DEFAULT_BASELINE_VERSION,
    createdAt: now,
    updatedAt: now,
    fingerprint: fingerprint.fingerprint,
    metadata: createBaselineMetadata({
      rootPath,
      packageManager: input.packageManager,
      command: input.command,
      configPath: input.configPath,
      baselinePath: input.baselinePath,
      findingCount: 0,
      metadata: input.metadata,
    }),
    findings: [],
  } as Baseline;
}

export function createBaselineFinding(
  finding: Finding,
  options: Pick<
    CreateBaselineOptions,
    "includeEvidence" | "includeRecommendations"
  > = {},
): BaselineFinding {
  const record = finding as unknown as Record<string, unknown>;

  const baselineFinding: Record<string, unknown> = {
    ruleId: getString(record, "ruleId") || getString(record, "id") || "unknown",
    ruleName: getString(record, "ruleName"),
    severity: normalizeSeverity(getString(record, SEVERITY_FIELD)),
    confidence: normalizeConfidence(getString(record, CONFIDENCE_FIELD)),
    filePath: normalizePath(getString(record, "filePath") || getString(record, "path")),
    line: getNumber(record, "line"),
    column: getNumber(record, "column"),
    message: getString(record, "message") || getString(record, "title"),
    fingerprint:
      getString(record, "fingerprint") ||
      createBaselineFindingFingerprint(record),
    category: getString(record, "category"),
    createdAt: getString(record, "createdAt") || new Date().toISOString(),
  };

  if (options.includeEvidence !== false) {
    const evidence = normalizeEvidence(record.evidence);

    if (evidence.length > 0) {
      baselineFinding.evidence = evidence;
    }
  }

  if (options.includeRecommendations !== false) {
    const recommendation =
      getString(record, "recommendation") ||
      getString(record, "suggestion") ||
      getString(record, "fix");

    if (recommendation) {
      baselineFinding.recommendation = recommendation;
    }
  }

  return removeEmptyBaselineFindingFields(baselineFinding) as BaselineFinding;
}

export function createBaselineFromFindings(
  findings: Finding[],
  input: Omit<CreateBaselineInput, "findings"> = {},
  options: CreateBaselineOptions = {},
): Baseline {
  return createBaseline(
    {
      ...input,
      findings,
    },
    options,
  ).baseline;
}

export function normalizeBaselineFindings(
  findings: Finding[],
  options: Pick<
    CreateBaselineOptions,
    | "sortFindings"
    | "dedupeFindings"
    | "includeEvidence"
    | "includeRecommendations"
  > = {},
): BaselineFinding[] {
  const baselineFindings = findings.map((finding) =>
    createBaselineFinding(finding, {
      includeEvidence: options.includeEvidence,
      includeRecommendations: options.includeRecommendations,
    }),
  );

  const deduped =
    options.dedupeFindings === false
      ? baselineFindings
      : dedupeBaselineFindings(baselineFindings);

  return options.sortFindings === false
    ? deduped
    : deduped.sort(compareBaselineFindingOrder);
}

export function dedupeBaselineFindings(
  findings: BaselineFinding[],
): BaselineFinding[] {
  const seen = new Set<string>();
  const output: BaselineFinding[] = [];

  for (const finding of findings) {
    const key = createBaselineFindingDedupeKey(finding);

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    output.push(finding);
  }

  return output;
}

function compareBaselineFindingOrder(
  left: Partial<BaselineFinding>,
  right: Partial<BaselineFinding>,
): number {
  const severityRank = (value: unknown): number => {
    if (value === CRITICAL_TEXT) return 4;
    if (value === "error") return 3;
    if (value === "warning") return 2;
    if (value === "info") return 1;
    return 0;
  };

  const confidenceRank = (value: unknown): number => {
    if (value === "high") return 3;
    if (value === "medium") return 2;
    if (value === "low") return 1;
    return 0;
  };

  return (
    severityRank(right.severity) - severityRank(left.severity) ||
    confidenceRank(right.confidence) - confidenceRank(left.confidence) ||
    String(left.ruleId ?? "").localeCompare(String(right.ruleId ?? "")) ||
    String(left.filePath ?? "").localeCompare(String(right.filePath ?? "")) ||
    Number(left.line ?? 0) - Number(right.line ?? 0) ||
    String(left.message ?? "").localeCompare(String(right.message ?? ""))
  );
}

export function compareBaselineFindings(
  previous: BaselineFinding[] | { findings?: BaselineFinding[] },
  current: BaselineFinding[] | { findings?: BaselineFinding[] },
): {
  unchanged: BaselineFinding[];
  added: BaselineFinding[];
  removed: BaselineFinding[];
  summary: {
    previousFindingCount: number;
    currentFindingCount: number;
    unchangedFindings: number;
    newFindings: number;
    resolvedFindings: number;
    hasRegression: boolean;
  };
} {
  const previousFindings = Array.isArray(previous)
    ? [...previous]
    : [...(previous.findings ?? [])];

  const currentFindings = Array.isArray(current)
    ? [...current]
    : [...(current.findings ?? [])];

  const keyOf = (finding: Partial<BaselineFinding>): string =>
    String(
      finding.fingerprint ??
        `${finding.ruleId ?? ""}:${finding.filePath ?? ""}:${finding.line ?? 0}:${finding.message ?? ""}`,
    );

  const previousByKey = new Map(
    previousFindings.map((finding) => [keyOf(finding), finding]),
  );

  const currentByKey = new Map(
    currentFindings.map((finding) => [keyOf(finding), finding]),
  );

  const unchanged = currentFindings.filter((finding) =>
    previousByKey.has(keyOf(finding)),
  );

  const added = currentFindings.filter((finding) =>
    !previousByKey.has(keyOf(finding)),
  );

  const removed = previousFindings.filter((finding) =>
    !currentByKey.has(keyOf(finding)),
  );

  return {
    unchanged,
    added,
    removed,
    summary: {
      previousFindingCount: previousFindings.length,
      currentFindingCount: currentFindings.length,
      unchangedFindings: unchanged.length,
      newFindings: added.length,
      resolvedFindings: removed.length,
      hasRegression: added.length > 0,
    },
  };
}

export function createBaselineMetadata(input: {
  rootPath: string;
  packageManager?: string;
  command?: string;
  configPath?: string;
  baselinePath?: string;
  findingCount: number;
  files?: FileContext[];
  profile?: ProjectProfile;
  metadata?: Record<string, unknown>;
}): BaselineMetadata {
  const fileCount = input.files?.length ?? 0;

  return {
    ...(input.metadata ?? {}),
    rootPath: normalizePath(input.rootPath),
    packageManager: normalizeOptionalText(input.packageManager),
    command: normalizeOptionalText(input.command),
    configPath: normalizeOptionalPath(input.configPath),
    baselinePath: normalizeOptionalPath(input.baselinePath),
    findingCount: input.findingCount,
    fileCount,
    generatedAt: new Date().toISOString(),
    profile: summarizeProfileForMetadata(input.profile),
  } as BaselineMetadata;
}

export function createBaselineFindingFingerprint(
  finding: Record<string, unknown>,
): string {
  return stableHash(
    [
      getString(finding, "ruleId") || getString(finding, "id") || "unknown",
      normalizePath(getString(finding, "filePath") || getString(finding, "path")),
      String(getNumber(finding, "line")),
      String(getNumber(finding, "column")),
      getString(finding, "message") || getString(finding, "title"),
    ].join(":"),
  );
}

export function createBaselineFindingDedupeKey(
  finding: BaselineFinding,
): string {
  return [
    finding.ruleId,
    normalizePath(finding.filePath),
    String(finding.line),
    String(finding.column),
    finding.fingerprint,
  ].join(":");
}

export function summarizeBaseline(
  baseline: Baseline,
): {
  version: string;
  fingerprint: string;
  findingCount: number;
  criticalFindings: number;
  warningFindings: number;
  infoFindings: number;
  createdAt: string;
  updatedAt: string;
} {
  return {
    version: baseline.version,
    fingerprint: baseline.fingerprint,
    findingCount: baseline.findings.length,
    criticalFindings: countBaselineSeverity(baseline.findings, CRITICAL_TEXT),
    warningFindings: countBaselineSeverity(baseline.findings, "warning"),
    infoFindings: countBaselineSeverity(baseline.findings, "info"),
    createdAt: baseline.createdAt,
    updatedAt: baseline.updatedAt,
  };
}

function normalizeEvidence(value: unknown): unknown[] {
  if (Array.isArray(value)) {
    return value
      .map(normalizeEvidenceItem)
      .filter((item) => item !== undefined);
  }

  const item = normalizeEvidenceItem(value);

  return item === undefined ? [] : [item];
}

function normalizeEvidenceItem(value: unknown): unknown | undefined {
  if (typeof value === "string") {
    const normalized = value.replace(/\s+/g, " ").trim();

    return normalized ? normalized.slice(0, HTTP_STATUS_500) : undefined;
  }

  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return removeEmptyBaselineFindingFields(value as Record<string, unknown>);
  }

  return undefined;
}

function removeEmptyBaselineFindingFields(
  value: Record<string, unknown>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => {
      if (entry === undefined || entry === null) {
        return false;
      }

      if (typeof entry === "string" && entry.trim() === "") {
        return false;
      }

      if (Array.isArray(entry) && entry.length === 0) {
        return false;
      }

      return true;
    }),
  );
}

function summarizeProfileForMetadata(
  profile: ProjectProfile | undefined,
): Record<string, unknown> | undefined {
  if (!profile) {
    return undefined;
  }

  const record = profile as unknown as Record<string, unknown>;

  return removeEmptyBaselineFindingFields({
    ecosystem: record.ecosystem,
    framework: record.framework,
    frameworks: record.frameworks,
    architectureStyle: record.architectureStyle,
    packageManager: record.packageManager,
    typescript: record.typescript,
    monorepo: record.monorepo,
  });
}

function countBaselineSeverity(
  findings: BaselineFinding[],
  severity: string,
): number {
  return findings.filter((finding) => finding.severity === severity).length;
}

function buildCreateBaselineSummary(input: {
  findingCount: number;
  criticalFindings: number;
  warningFindings: number;
  infoFindings: number;
  fingerprint: string;
}): string {
  return [
    `Created baseline.`,
    `Findings: ${input.findingCount}.`,
    `Critical: ${input.criticalFindings}.`,
    `Warnings: ${input.warningFindings}.`,
    `Info: ${input.infoFindings}.`,
    `Fingerprint: ${input.fingerprint}.`,
  ].join(" ");
}

function normalizeSeverity(value: string): BaselineFinding["severity"] {
  if (value === CRITICAL_TEXT || value === "warning" || value === "info") {
    return value as BaselineFinding["severity"];
  }

  return "warning" as BaselineFinding["severity"];
}

function normalizeConfidence(value: string): BaselineFinding["confidence"] {
  if (value === "confirmed" || value === "likely" || value === "possible") {
    return value as BaselineFinding["confidence"];
  }

  return "possible" as BaselineFinding["confidence"];
}

function severityRank(severity: unknown): number {
  if (severity === CRITICAL_TEXT) return 3;
  if (severity === "warning") return 2;
  if (severity === "info") return 1;

  return 0;
}

function confidenceRank(confidence: unknown): number {
  if (confidence === "confirmed") return 3;
  if (confidence === "likely") return 2;
  if (confidence === "possible") return 1;

  return 0;
}

function stableHash(value: string): string {
  let hash = THRESHOLD_5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * THRESHOLD_33) ^ value.charCodeAt(index);
  }

  return (hash >>> 0).toString(THRESHOLD_16).padStart(8, "0");
}

function getString(record: Record<string, unknown>, key: string): string {
  const value = record[key];

  return typeof value === "string" ? value.trim() : "";
}

function getNumber(record: Record<string, unknown>, key: string): number {
  const value = record[key];

  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.floor(value))
    : 0;
}

function normalizeOptionalText(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const normalized = value.replace(/\s+/g, " ").trim();

  return normalized || undefined;
}

function normalizeOptionalPath(value: unknown): string | undefined {
  const normalized = normalizeOptionalText(value);

  return normalized ? normalizePath(normalized) : undefined;
}

function normalizePath(filePath: string): string {
  return filePath
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\.\//, "")
    .trim();
}