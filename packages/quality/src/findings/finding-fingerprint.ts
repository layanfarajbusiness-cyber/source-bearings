import type { Finding } from "./finding.types";

export type FindingFingerprintInput = {
  ruleId?: unknown;
  filePath?: unknown;
  line?: unknown;
  column?: unknown;
  message?: unknown;
  title?: unknown;
  evidence?: unknown;
  fingerprint?: unknown;
};

export type FindingFingerprintOptions = {
  normalizeDynamicValues?: boolean;
};

export type FindingFingerprintParts = {
  ruleId: string;
  filePath: string;
  line: number;
  column: number;
  message: string;
};

export function createFindingFingerprint(
  input: FindingFingerprintInput | Finding,
  options: FindingFingerprintOptions = {},
): string {
  return createStableHash(createFindingFingerprintParts(input, options));
}

export function createRuleFingerprint(ruleId: unknown): string {
  return createStableHash(normalizeText(ruleId, "unknown"));
}

export function createLocationFingerprint(input: {
  filePath?: unknown;
  line?: unknown;
  column?: unknown;
}): string {
  return createStableHash({
    filePath: normalizeFingerprintPath(input.filePath),
    line: normalizePositiveLocation(input.line),
    column: normalizePositiveLocation(input.column),
  });
}

export function createContentFingerprint(
  value: unknown,
  options: FindingFingerprintOptions = {},
): string {
  const text = normalizeMessage(value);

  return createStableHash(
    options.normalizeDynamicValues ? normalizeDynamicText(text) : text,
  );
}

export function createFindingFingerprintParts(
  input: FindingFingerprintInput | Finding,
  options: FindingFingerprintOptions = {},
): FindingFingerprintParts {
  const normalized = normalizeFingerprintInput(input);
  return {
    ruleId: normalized.ruleId,
    filePath: normalized.filePath,
    line: normalized.line,
    column: normalized.column,
    message: options.normalizeDynamicValues
      ? normalizeDynamicText(normalized.message)
      : normalized.message,
  };
}

export function normalizeFingerprintInput(
  input: FindingFingerprintInput | Finding,
): FindingFingerprintParts {
  const record = input as Record<string, unknown>;

  return {
    ruleId: normalizeText(record.ruleId, "unknown"),
    filePath: normalizeFingerprintPath(record.filePath),
    line: normalizePositiveLocation(record.line),
    column: normalizePositiveLocation(record.column),
    message: normalizeMessage(record.message ?? record.title),
  };
}

export function normalizeFingerprintPath(filePath: unknown): string {
  const normalized = String(filePath ?? "")
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/\/+/g, "/")
    .trim();

  return normalized || "unknown";
}

export function createStableHash(value: unknown): string {
  const stable = stableStringify(value);
  let hash = 0x811c9dc5;

  for (let index = 0; index < stable.length; index += 1) {
    hash ^= stable.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }

  return (hash >>> 0).toString(16).padStart(8, "0").slice(0, 8);
}

export function createFindingDedupeKey(
  finding: FindingFingerprintInput | Finding,
): string {
  return createFindingFingerprint(finding);
}

export function createFindingLocationKey(
  finding: FindingFingerprintInput | Finding,
): string {
  const normalized = normalizeFingerprintInput(finding);
  return `${normalized.filePath}:${normalized.line}:${normalized.column}`;
}

export function createFindingRuleKey(
  finding: FindingFingerprintInput | Finding,
): string {
  return normalizeFingerprintInput(finding).ruleId;
}

export function createFindingGroupKey(
  finding: FindingFingerprintInput | Finding,
): string {
  const normalized = normalizeFingerprintInput(finding);
  return `${normalized.ruleId}:${normalized.filePath}`;
}

export function attachFindingFingerprint<T extends object>(finding: T): T {
  const record = finding as T & { fingerprint?: string };

  return {
    ...record,
    fingerprint: record.fingerprint || createFindingFingerprint(record),
  };
}

export function attachFindingFingerprints<T extends object>(findings: T[]): T[] {
  return findings.map((finding) => attachFindingFingerprint(finding));
}

export function areSameFinding(
  left: FindingFingerprintInput | Finding,
  right: FindingFingerprintInput | Finding,
): boolean {
  return createFindingFingerprint(left) === createFindingFingerprint(right);
}

export function findDuplicateFingerprints(findings: Array<FindingFingerprintInput | Finding>): string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();

  for (const finding of findings) {
    const record = finding as Record<string, unknown>;
    const fingerprint =
      typeof record.fingerprint === "string" && record.fingerprint.trim()
        ? record.fingerprint
        : createFindingFingerprint(finding);

    if (seen.has(fingerprint)) {
      duplicates.add(fingerprint);
    }

    seen.add(fingerprint);
  }

  return [...duplicates].sort();
}

export function normalizeFingerprintText(value: unknown): string {
  return normalizeText(value, "");
}

export function normalizePath(filePath: string): string {
  return normalizeFingerprintPath(filePath);
}

function normalizeText(value: unknown, fallback: string): string {
  const normalized = String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();

  return normalized || fallback;
}

function normalizeMessage(value: unknown): string {
  return normalizeText(value, "unknown finding");
}

function normalizePositiveLocation(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.trunc(number) : 1;
}

function normalizeDynamicText(value: string): string {
  return value
    .replace(/\b\d{4}-\d{2}-\d{2}(T[\d:.Z+-]+)?\b/g, "<date>")
    .replace(/\b\d+\b/g, "<number>")
    .replace(/\b[a-f0-9]{8,}\b/gi, "<hash>");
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
