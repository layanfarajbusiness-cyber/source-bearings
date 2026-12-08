import type { Baseline, BaselineFinding } from "./baseline.types";
import type { Finding } from "../findings/finding.types";
import { createBaselineFromFindings } from "./create-baseline";
const THRESHOLD_16 = 16;
const THRESHOLD_99 = 99;
const THRESHOLD_16777619 = 16777619;
const THRESHOLD_2166136261 = 2166136261;

const CRITICAL_TEXT = "critical";

export type BaselineComparisonStatus = "new" | "resolved" | "unchanged" | "changed";
export type BaselineComparisonSeverity = "critical" | "warning" | "info";

export type BaselineComparisonFinding = BaselineFinding & {
  status: BaselineComparisonStatus;
  previous?: BaselineFinding;
  current?: BaselineFinding;
};

export type BaselineComparisonSummary = {
  previousFindingCount: number;
  currentFindingCount: number;
  newFindings: number;
  resolvedFindings: number;
  unchangedFindings: number;
  changedFindings: number;
  criticalNewFindings: number;
  warningNewFindings: number;
  infoNewFindings: number;
  hasRegression: boolean;
};

export type BaselineComparisonResult = {
  previousBaseline: Baseline;
  currentBaseline: Baseline;
  newFindings: BaselineComparisonFinding[];
  resolvedFindings: BaselineComparisonFinding[];
  unchangedFindings: BaselineComparisonFinding[];
  changedFindings: BaselineComparisonFinding[];
  findings: BaselineComparisonFinding[];
  summary: BaselineComparisonSummary;
  warnings: string[];
};

export type CompareBaselineInput = {
  previousBaseline?: Baseline;
  currentBaseline?: Baseline;
  previousFindings?: BaselineFinding[];
  currentFindings?: BaselineFinding[] | Finding[];
};

export type CompareBaselineOptions = {
  failOnNewCritical?: boolean;
};

export function compareBaseline(
  previous: Baseline | CompareBaselineInput,
  current?: Baseline,
  _options: CompareBaselineOptions = {},
): BaselineComparisonResult {
  const previousBaseline = isBaselineLike(previous)
    ? previous
    : previous.previousBaseline ?? createBaselineLike(previous.previousFindings ?? []);

  const currentBaseline = current
    ? current
    : isBaselineLike(previous)
      ? createBaselineLike([])
      : previous.currentBaseline ?? createCurrentBaselineFromFindings(previous.currentFindings ?? []);

  const result = compareBaselineFindings(
    previousBaseline.findings ?? [],
    currentBaseline.findings ?? [],
  );

  return {
    previousBaseline,
    currentBaseline,
    ...result,
  };
}

export function compareBaselineFindings(
  previousFindings: Array<BaselineFinding | Finding> = [],
  currentFindings: Array<BaselineFinding | Finding> = [],
): Omit<BaselineComparisonResult, "previousBaseline" | "currentBaseline"> {
  const previous = normalizeBaselineFindingList(previousFindings);
  const current = normalizeBaselineFindingList(currentFindings);

  const previousIndex = createBaselineFindingIndex(previous);
  const matchedPreviousKeys = new Set<string>();

  const newFindings: BaselineComparisonFinding[] = [];
  const resolvedFindings: BaselineComparisonFinding[] = [];
  const unchangedFindings: BaselineComparisonFinding[] = [];
  const changedFindings: BaselineComparisonFinding[] = [];

  for (const currentFinding of current) {
    const match = findBaselineFindingMatch(currentFinding, previousIndex, matchedPreviousKeys);

    if (!match) {
      newFindings.push(createComparisonFinding(currentFinding, "new", undefined, currentFinding));
      continue;
    }

    matchedPreviousKeys.add(match.key);

    if (hasBaselineFindingChanged(match.finding, currentFinding)) {
      changedFindings.push(
        createComparisonFinding(currentFinding, "changed", match.finding, currentFinding),
      );
    } else {
      unchangedFindings.push(
        createComparisonFinding(currentFinding, "unchanged", match.finding, currentFinding),
      );
    }
  }

  for (const previousFinding of previous) {
    const key = createComparisonKey(previousFinding);

    if (!matchedPreviousKeys.has(key)) {
      resolvedFindings.push(
        createComparisonFinding(previousFinding, "resolved", previousFinding, undefined),
      );
    }
  }

  const sortedNew = newFindings.sort(compareComparisonFindings);
  const sortedResolved = resolvedFindings.sort(compareComparisonFindings);
  const sortedUnchanged = unchangedFindings.sort(compareComparisonFindings);
  const sortedChanged = changedFindings.sort(compareComparisonFindings);
  const findings = [
    ...sortedNew,
    ...sortedChanged,
    ...sortedResolved,
    ...sortedUnchanged,
  ];

  const summary = getBaselineComparisonSummary({
    newFindings: sortedNew,
    resolvedFindings: sortedResolved,
    unchangedFindings: sortedUnchanged,
    changedFindings: sortedChanged,
    previousFindingCount: previous.length,
    currentFindingCount: current.length,
  });

  return {
    newFindings: sortedNew,
    resolvedFindings: sortedResolved,
    unchangedFindings: sortedUnchanged,
    changedFindings: sortedChanged,
    findings,
    summary,
    warnings: [],
  };
}

export function compareFindingsToBaseline(
  findings: Finding[],
  baseline: Baseline,
): BaselineComparisonResult {
  return compareBaseline(baseline, createCurrentBaselineFromFindings(findings));
}

export function hasBaselineRegression(comparison: BaselineComparisonResult): boolean {
  return comparison.summary.hasRegression;
}

export const isBaselineRegression = hasBaselineRegression;

export function hasNewBaselineFindings(comparison: BaselineComparisonResult): boolean {
  return comparison.newFindings.length > 0;
}

export function hasResolvedBaselineFindings(comparison: BaselineComparisonResult): boolean {
  return comparison.resolvedFindings.length > 0;
}

export function getNewBaselineFindings(
  comparison: BaselineComparisonResult,
): BaselineComparisonFinding[] {
  return comparison.newFindings;
}

export function getResolvedBaselineFindings(
  comparison: BaselineComparisonResult,
): BaselineComparisonFinding[] {
  return comparison.resolvedFindings;
}

export function getChangedBaselineFindings(
  comparison: BaselineComparisonResult,
): BaselineComparisonFinding[] {
  return comparison.changedFindings;
}

export function getBaselineComparisonSummary(
  input:
    | BaselineComparisonResult
    | {
        newFindings?: BaselineComparisonFinding[];
        resolvedFindings?: BaselineComparisonFinding[];
        unchangedFindings?: BaselineComparisonFinding[];
        changedFindings?: BaselineComparisonFinding[];
        previousFindingCount?: number;
        currentFindingCount?: number;
      },
): BaselineComparisonSummary {
  const newFindings = input.newFindings ?? [];
  const resolvedFindings = input.resolvedFindings ?? [];
  const unchangedFindings = input.unchangedFindings ?? [];
  const changedFindings = input.changedFindings ?? [];

  const previousFindingCount =
    "previousFindingCount" in input && typeof input.previousFindingCount === "number"
      ? input.previousFindingCount
      : "previousBaseline" in input
        ? input.previousBaseline.findings.length
        : resolvedFindings.length + unchangedFindings.length + changedFindings.length;

  const currentFindingCount =
    "currentFindingCount" in input && typeof input.currentFindingCount === "number"
      ? input.currentFindingCount
      : "currentBaseline" in input
        ? input.currentBaseline.findings.length
        : newFindings.length + unchangedFindings.length + changedFindings.length;

  return {
    previousFindingCount,
    currentFindingCount,
    newFindings: newFindings.length,
    resolvedFindings: resolvedFindings.length,
    unchangedFindings: unchangedFindings.length,
    changedFindings: changedFindings.length,
    criticalNewFindings: newFindings.filter((finding) => finding.severity === CRITICAL_TEXT).length,
    warningNewFindings: newFindings.filter((finding) => finding.severity === "warning").length,
    infoNewFindings: newFindings.filter((finding) => finding.severity === "info").length,
    hasRegression: newFindings.length > 0 || changedFindings.length > 0,
  };
}

export const summarizeBaselineComparison = getBaselineComparisonSummary;

export function formatBaselineComparisonSummary(
  comparison: BaselineComparisonResult,
): string {
  const summary = comparison.summary;

  return [
    `previous=${summary.previousFindingCount}`,
    `current=${summary.currentFindingCount}`,
    `new=${summary.newFindings}`,
    `resolved=${summary.resolvedFindings}`,
    `unchanged=${summary.unchangedFindings}`,
    `changed=${summary.changedFindings}`,
  ].join(" ");
}

function createCurrentBaselineFromFindings(
  findings: Array<BaselineFinding | Finding>,
): Baseline {
  return createBaselineFromFindings(findings as Finding[]);
}

function createBaselineLike(findings: BaselineFinding[]): Baseline {
  return {
    version: "1",
    createdAt: "1970-01-01T00:00:00.000Z",
    updatedAt: "1970-01-01T00:00:00.000Z",
    rootPath: "",
    fingerprint: "",
    metadata: {},
    findings,
    summary: {
      findingCount: findings.length,
      criticalFindings: findings.filter((finding) => finding.severity === CRITICAL_TEXT).length,
      warningFindings: findings.filter((finding) => finding.severity === "warning").length,
      infoFindings: findings.filter((finding) => finding.severity === "info").length,
    },
  } as unknown as Baseline;
}

function normalizeBaselineFindingList(
  findings: Array<BaselineFinding | Finding>,
): BaselineFinding[] {
  return findings.map(normalizeBaselineFindingForComparison).sort(compareBaselineFindingLike);
}

function normalizeBaselineFindingForComparison(
  finding: BaselineFinding | Finding,
): BaselineFinding {
  const record = finding as Record<string, unknown>;

  return {
    fingerprint: getBaselineFingerprint(record),
    ruleId: getString(record, "ruleId"),
    ruleName: getString(record, "ruleName"),
    category: getString(record, "category"),
    severity: normalizeSeverity(record.severity),
    confidence: getString(record, "confidence") || "possible",
    filePath: normalizePath(getString(record, "filePath")),
    line: getNumber(record, "line"),
    column: getNumber(record, "column"),
    title: getString(record, "title"),
    message: getString(record, "message"),
    evidence: Array.isArray(record.evidence) ? record.evidence : [],
    recommendation: getString(record, "recommendation"),
    createdAt: getString(record, "createdAt"),
  } as BaselineFinding;
}

type BaselineFindingIndex = {
  byFingerprint: Map<string, BaselineFinding>;
  byStableIdentity: Map<string, BaselineFinding[]>;
  byLooseIdentity: Map<string, BaselineFinding[]>;
};

function createBaselineFindingIndex(findings: BaselineFinding[]): BaselineFindingIndex {
  const index: BaselineFindingIndex = {
    byFingerprint: new Map<string, BaselineFinding>(),
    byStableIdentity: new Map<string, BaselineFinding[]>(),
    byLooseIdentity: new Map<string, BaselineFinding[]>(),
  };

  for (const finding of findings) {
    index.byFingerprint.set(createComparisonKey(finding), finding);
    addIndexedFinding(index.byStableIdentity, createStableComparisonIdentity(finding), finding);
    addIndexedFinding(index.byLooseIdentity, createLooseComparisonIdentity(finding), finding);
  }

  return index;
}

function addIndexedFinding(
  map: Map<string, BaselineFinding[]>,
  key: string,
  finding: BaselineFinding,
): void {
  const existing = map.get(key) ?? [];
  existing.push(finding);
  map.set(key, existing);
}

function findBaselineFindingMatch(
  currentFinding: BaselineFinding,
  index: BaselineFindingIndex,
  matchedPreviousKeys: Set<string>,
): { key: string; finding: BaselineFinding } | undefined {
  const exactKey = createComparisonKey(currentFinding);
  const exactMatch = index.byFingerprint.get(exactKey);

  if (exactMatch && !matchedPreviousKeys.has(exactKey)) {
    return { key: exactKey, finding: exactMatch };
  }

  const stableMatch = findFirstUnmatchedFinding(
    index.byStableIdentity.get(createStableComparisonIdentity(currentFinding)) ?? [],
    matchedPreviousKeys,
  );

  if (stableMatch) {
    return {
      key: createComparisonKey(stableMatch),
      finding: stableMatch,
    };
  }

  const looseMatch = findFirstUnmatchedFinding(
    index.byLooseIdentity.get(createLooseComparisonIdentity(currentFinding)) ?? [],
    matchedPreviousKeys,
  );

  if (looseMatch) {
    return {
      key: createComparisonKey(looseMatch),
      finding: looseMatch,
    };
  }

  return undefined;
}

function findFirstUnmatchedFinding(
  findings: BaselineFinding[],
  matchedPreviousKeys: Set<string>,
): BaselineFinding | undefined {
  return findings.find((finding) => !matchedPreviousKeys.has(createComparisonKey(finding)));
}

function createComparisonKey(finding: BaselineFinding): string {
  return finding.fingerprint || stableHash(createStableComparisonIdentity(finding));
}

function createStableComparisonIdentity(finding: BaselineFinding): string {
  return stableIdentityHash({
    ruleId: normalizeIdentityText(finding.ruleId),
    filePath: normalizePath(finding.filePath),
    title: normalizeIdentityText(finding.title),
    message: normalizeIdentityText(finding.message),
    evidence: normalizeEvidenceIdentity(finding.evidence),
  });
}

function createLooseComparisonIdentity(finding: BaselineFinding): string {
  return stableIdentityHash({
    ruleId: normalizeIdentityText(finding.ruleId),
    title: normalizeIdentityText(finding.title),
    message: normalizeIdentityText(finding.message),
    evidence: normalizeEvidenceIdentity(finding.evidence),
  });
}

function hasBaselineFindingChanged(
  previous: BaselineFinding,
  current: BaselineFinding,
): boolean {
  return (
    previous.severity !== current.severity ||
    previous.confidence !== current.confidence ||
    normalizeIdentityText(previous.message) !== normalizeIdentityText(current.message) ||
    normalizeIdentityText(previous.recommendation) !== normalizeIdentityText(current.recommendation)
  );
}

function createComparisonFinding(
  finding: BaselineFinding,
  status: BaselineComparisonStatus,
  previous?: BaselineFinding,
  current?: BaselineFinding,
): BaselineComparisonFinding {
  return {
    ...finding,
    status: status as never,
    previous,
    current,
  };
}

function compareComparisonFindings(
  left: BaselineComparisonFinding,
  right: BaselineComparisonFinding,
): number {
  return (
    severityRank(left.severity) - severityRank(right.severity) ||
    left.filePath.localeCompare(right.filePath) ||
    (left.line ?? 0) - (right.line ?? 0) ||
    (left.column ?? 0) - (right.column ?? 0) ||
    left.ruleId.localeCompare(right.ruleId) ||
    left.fingerprint.localeCompare(right.fingerprint)
  );
}

function compareBaselineFindingLike(left: BaselineFinding, right: BaselineFinding): number {
  return (
    left.fingerprint.localeCompare(right.fingerprint) ||
    left.ruleId.localeCompare(right.ruleId) ||
    left.filePath.localeCompare(right.filePath)
  );
}

function severityRank(severity: unknown): number {
  if (severity === CRITICAL_TEXT) return 0;
  if (severity === "warning") return 1;
  if (severity === "info") return 2;

  return THRESHOLD_99;
}

function normalizeSeverity(value: unknown): BaselineComparisonSeverity {
  if (value === CRITICAL_TEXT || value === "warning" || value === "info") {
    return value;
  }

  return "info";
}

function getBaselineFingerprint(record: Record<string, unknown>): string {
  const fingerprint = getString(record, "fingerprint");

  if (fingerprint) return fingerprint;

  return stableHash(
    stableIdentityHash({
      ruleId: normalizeIdentityText(getString(record, "ruleId")),
      filePath: normalizePath(getString(record, "filePath")),
      title: normalizeIdentityText(getString(record, "title")),
      message: normalizeIdentityText(getString(record, "message")),
      evidence: normalizeEvidenceIdentity(record.evidence),
    }),
  );
}

function getString(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === "string" ? value : "";
}

function getNumber(record: Record<string, unknown>, key: string): number | undefined {
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function normalizePath(filePath: string): string {
  return String(filePath ?? "")
    .replace(/\\/g, "/")
    .replace(/^\.\/+/, "")
    .replace(/\/+/g, "/")
    .trim();
}

function normalizeIdentityText(value: unknown): string {
  return String(value ?? "")
    .replace(/\\/g, "/")
    .replace(/\b\d{4}-\d{2}-\d{2}(T[\d:.Z+-]+)?\b/g, "<date>")
    .replace(/\b\d+\b/g, "<number>")
    .replace(/\b[a-f0-9]{8,}\b/gi, "<hash>")
    .replace(/[\s,;:()[\]{}"'`]+/g, " ")
    .trim()
    .toLowerCase();
}

function normalizeEvidenceIdentity(value: unknown): unknown {
  if (!Array.isArray(value)) return [];

  return value
    .map((item) => normalizeEvidenceItemIdentity(item))
    .filter((item) => stableIdentityHash(item) !== stableIdentityHash({}))
    .sort((left, right) => stableIdentityHash(left).localeCompare(stableIdentityHash(right)));
}

function normalizeEvidenceItemIdentity(value: unknown): unknown {
  if (!value || typeof value !== "object") {
    return normalizeIdentityText(value);
  }

  const record = value as Record<string, unknown>;

  return {
    snippet: normalizeIdentityText(record.snippet ?? record.text ?? record.message),
    symbol: normalizeIdentityText(record.symbol ?? record.name),
    kind: normalizeIdentityText(record.kind ?? record.type),
  };
}

function stableIdentityHash(value: unknown): string {
  return stableStringify(value);
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }

  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }

  const record = value as Record<string, unknown>;

  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
    .join(",")}}`;
}

function stableHash(value: string): string {
  let hash = THRESHOLD_2166136261;

  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, THRESHOLD_16777619);
  }

  return (hash >>> 0).toString(THRESHOLD_16).padStart(8, "0").slice(0, 8);
}

function isBaselineLike(value: unknown): value is Baseline {
  return Boolean(
    value &&
      typeof value === "object" &&
      Array.isArray((value as { findings?: unknown }).findings),
  );
}
