import type { Finding, FindingConfidence, FindingSeverity } from "./finding.types";
import { normalizeFingerprintPath } from "./finding-fingerprint";
const FINGERPRINT_TEXT = "fingerprint";
const LOCATION_TEXT = "location";

export type DedupeStrategy = "fingerprint" | "location" | "auto";

export type DedupeFindingsOptions = {
  strategy?: DedupeStrategy;
};

export type DedupeFindingsResult = {
  findings: Finding[];
  originalCount: number;
  dedupedCount: number;
  duplicateCount: number;
};

export type DuplicateFindingGroup = {
  key: string;
  findings: Finding[];
};

type FindingEvidenceList = Finding["evidence"];
type FindingRelatedFilesList = Finding["relatedFiles"];
type FindingTagsList = Finding["tags"];

export function dedupeFindings(
  findings: Finding[],
  options: DedupeFindingsOptions = {},
): Finding[] {
  const strategy = options.strategy ?? "auto";
  const byKey = new Map<string, Finding>();

  for (const finding of findings) {
    const normalizedFinding = normalizeFindingForDedupe(finding);
    const key =
      strategy === FINGERPRINT_TEXT
        ? createFingerprintKey(normalizedFinding)
        : createFindingLocationDedupeKey(normalizedFinding);

    const existing = byKey.get(key);

    if (!existing) {
      byKey.set(key, normalizedFinding);
      continue;
    }

    byKey.set(key, mergeDuplicateFindings(existing, normalizedFinding));
  }

  return sortDedupedFindings([...byKey.values()]);
}

export function dedupeFindingsWithResult(
  findings: Finding[],
  options: DedupeFindingsOptions = {},
): DedupeFindingsResult {
  const deduped = dedupeFindings(findings, options);

  return {
    findings: deduped,
    originalCount: findings.length,
    dedupedCount: deduped.length,
    duplicateCount: Math.max(0, findings.length - deduped.length),
  };
}

export function dedupeFindingsByFingerprint(findings: Finding[]): Finding[] {
  return dedupeFindings(findings, { strategy: FINGERPRINT_TEXT });
}

export function dedupeFindingsByLocation(findings: Finding[]): Finding[] {
  return dedupeFindings(findings, { strategy: LOCATION_TEXT });
}

export function groupFindingsForDedupe(
  findings: Finding[],
  options: DedupeFindingsOptions = {},
): Map<string, Finding[]> {
  const groups = new Map<string, Finding[]>();

  for (const finding of findings) {
    const key = getDedupeKeyForStrategy(finding, options.strategy ?? "auto");
    const group = groups.get(key) ?? [];
    group.push(finding);
    groups.set(key, group);
  }

  return groups;
}

export function getDedupeKeyForStrategy(
  finding: Finding,
  strategy: DedupeStrategy,
): string {
  if (strategy === FINGERPRINT_TEXT) {
    return createFingerprintKey(finding);
  }

  if (strategy === LOCATION_TEXT) {
    return createFindingLocationDedupeKey(finding);
  }

  return createFindingDedupeKey(finding);
}

export function createFindingDedupeKey(finding: Finding): string {
  const fingerprint = normalizeStringValue(
    (finding as { fingerprint?: unknown }).fingerprint,
  );

  if (fingerprint) return `fingerprint:${fingerprint}`;

  return createFindingLocationDedupeKey(finding);
}

export function isSameFindingIdentity(
  first: Finding,
  second: Finding,
  strategy: DedupeStrategy = "auto",
): boolean {
  if (strategy === FINGERPRINT_TEXT) {
    return createFingerprintKey(first) === createFingerprintKey(second);
  }

  if (strategy === LOCATION_TEXT) {
    return createFindingLocationDedupeKey(first) === createFindingLocationDedupeKey(second);
  }

  const firstFingerprint = normalizeStringValue(
    (first as { fingerprint?: unknown }).fingerprint,
  );
  const secondFingerprint = normalizeStringValue(
    (second as { fingerprint?: unknown }).fingerprint,
  );

  if (firstFingerprint && secondFingerprint && firstFingerprint === secondFingerprint) {
    return true;
  }

  return createFindingLocationDedupeKey(first) === createFindingLocationDedupeKey(second);
}

export function findDuplicateFindings(findings: Finding[]): DuplicateFindingGroup[] {
  const groups = new Map<string, Finding[]>();

  for (const finding of findings) {
    const key = createFindingDedupeKey(finding);
    const group = groups.get(key) ?? [];
    group.push(finding);
    groups.set(key, group);
  }

  return Array.from(groups.entries())
    .filter(([, group]) => group.length > 1)
    .map(([key, group]) => ({ key, findings: group }));
}

export function hasDuplicateFindings(findings: Finding[]): boolean {
  return findDuplicateFindings(findings).length > 0;
}

export function getDedupeFindingsSummary(findings: Finding[]): {
  originalCount: number;
  dedupedCount: number;
  duplicateCount: number;
  duplicateGroups: number;
  duplicateGroupCount: number;
  hasDuplicates: boolean;
} {
  const deduped = dedupeFindings(findings);
  const duplicates = findDuplicateFindings(findings);

  return {
    originalCount: findings.length,
    dedupedCount: deduped.length,
    duplicateCount: Math.max(0, findings.length - deduped.length),
    duplicateGroups: duplicates.length,
    duplicateGroupCount: duplicates.length,
    hasDuplicates: duplicates.length > 0,
  };
}

export function mergeDuplicateFindings(first: Finding, second: Finding): Finding {
  const strongest = chooseStrongestFinding(first, second);
  const other = strongest === first ? second : first;

  const evidence = mergeArrays(
    (strongest as { evidence?: unknown }).evidence,
    (other as { evidence?: unknown }).evidence,
  ) as FindingEvidenceList;

  const relatedFiles = mergeArrays(
    (strongest as { relatedFiles?: unknown }).relatedFiles,
    (other as { relatedFiles?: unknown }).relatedFiles,
  ).map((file) => normalizeFingerprintPath(file)) as FindingRelatedFilesList;

  const tags = mergeArrays(
    (strongest as { tags?: unknown }).tags,
    (other as { tags?: unknown }).tags,
  ) as FindingTagsList;

  return {
    ...strongest,
    filePath: normalizeFingerprintPath(strongest.filePath),
    evidence,
    relatedFiles,
    tags,
  };
}

function createFingerprintKey(finding: Finding): string {
  const fingerprint = normalizeStringValue(
    (finding as { fingerprint?: unknown }).fingerprint,
  );

  return fingerprint
    ? `fingerprint:${fingerprint}`
    : createFindingLocationDedupeKey(finding);
}

function createFindingLocationDedupeKey(finding: Finding): string {
  const ruleId = normalizeStringValue(finding.ruleId) || "unknown";
  const filePath = normalizeFingerprintPath(finding.filePath);
  const line = normalizeLine((finding as { line?: unknown }).line ?? finding.startLine);
  const column = normalizeLine(
    (finding as { column?: unknown }).column ?? finding.startColumn,
  );

  return `location:${ruleId}:${filePath}:${line}:${column}`;
}

function normalizeFindingForDedupe(finding: Finding): Finding {
  return {
    ...finding,
    filePath: normalizeFingerprintPath(finding.filePath),
  };
}

function chooseStrongestFinding(first: Finding, second: Finding): Finding {
  const severityDiff =
    severityRank(second.severity) - severityRank(first.severity);

  if (severityDiff > 0) return second;
  if (severityDiff < 0) return first;

  const confidenceDiff =
    confidenceRank(second.confidence) - confidenceRank(first.confidence);

  if (confidenceDiff > 0) return second;
  if (confidenceDiff < 0) return first;

  return evidenceScore(second) > evidenceScore(first) ? second : first;
}

function evidenceScore(finding: Finding): number {
  const evidence = (finding as { evidence?: unknown }).evidence;
  return Array.isArray(evidence) ? evidence.length : 0;
}

function sortDedupedFindings(findings: Finding[]): Finding[] {
  return [...findings].sort((left, right) => {
    const severity = severityRank(right.severity) - severityRank(left.severity);
    if (severity !== 0) return severity;

    return normalizeStringValue(left.ruleId).localeCompare(
      normalizeStringValue(right.ruleId),
    );
  });
}

function mergeArrays(left: unknown, right: unknown): string[] {
  const values = [
    ...(Array.isArray(left) ? left : []),
    ...(Array.isArray(right) ? right : []),
  ];

  return Array.from(
    new Set(
      values
        .map((value) =>
          typeof value === "string"
            ? value
            : normalizeStringValue((value as { message?: unknown })?.message),
        )
        .filter(Boolean),
    ),
  );
}

function severityRank(value: FindingSeverity): number {
  if (value === "critical") return 3;
  if (value === "warning") return 2;
  return 1;
}

function confidenceRank(value: FindingConfidence): number {
  if (value === "confirmed") return 3;
  if (value === "likely") return 2;
  return 1;
}

function normalizeLine(value: unknown): number {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) && numberValue > 0
    ? Math.floor(numberValue)
    : 1;
}

function normalizeStringValue(value: unknown): string {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}
