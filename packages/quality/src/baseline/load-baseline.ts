import { readFile } from "node:fs/promises";
import { posix, resolve } from "node:path";
import type {
  Baseline,
  BaselineFinding,
  BaselineMetadata,
} from "./baseline.types";

const PARSE_ERROR_MESSAGE = "parse-error";
const NOT_FOUND_TEXT = "not-found";
const THRESHOLD_16 = 16;
const THRESHOLD_33 = 33;
const THRESHOLD_5381 = 5381;

export type LoadBaselineStatus =
  | "loaded"
  | "not-found"
  | "parse-error"
  | "invalid-shape"
  | "read-error";

export type LoadBaselineInput = {
  baselinePath: string;
  rootPath?: string;
};

export type LoadBaselineOptions = {
  encoding?: BufferEncoding;
  allowEmpty?: boolean;
};

export type LoadBaselineResult = {
  ok: boolean;
  status: LoadBaselineStatus;
  baselinePath: string;
  baseline?: Baseline;
  source?: string;
  findingCount: number;
  fingerprint?: string;
  error?: string;
  warnings: string[];
};

const DEFAULT_ENCODING: BufferEncoding = "utf8";

export async function loadBaseline(
  input: LoadBaselineInput,
  options: LoadBaselineOptions = {},
): Promise<LoadBaselineResult> {
  const baselinePath = resolveBaselinePath(input.baselinePath, input.rootPath);
  const encoding = options.encoding ?? DEFAULT_ENCODING;

  try {
    const source = await readFile(baselinePath, encoding);

    if (!source.trim()) {
      if (options.allowEmpty === true) {
        const emptyBaseline = createEmptyBaseline({
          baselinePath,
          rootPath: input.rootPath,
        });

        return {
          ok: true,
          status: "loaded",
          baselinePath,
          baseline: emptyBaseline,
          source,
          findingCount: 0,
          fingerprint: emptyBaseline.fingerprint,
          warnings: ["Baseline file is empty. Loaded an empty baseline."],
        };
      }

      return {
        ok: false,
        status: PARSE_ERROR_MESSAGE,
        baselinePath,
        source,
        findingCount: 0,
        error: "Baseline file is empty.",
        warnings: [],
      };
    }

    const parsed = parseBaselineSource(source);

    if (!parsed.ok) {
      return {
        ok: false,
        status: parsed.status,
        baselinePath,
        source,
        findingCount: 0,
        error: parsed.error,
        warnings: parsed.warnings,
      };
    }

    const validation = validateBaselineShape(parsed.value);

    if (!validation.ok) {
      return {
        ok: false,
        status: "invalid-shape",
        baselinePath,
        source,
        findingCount: 0,
        error: validation.error,
        warnings: parsed.warnings,
      };
    }

    const baseline = normalizeBaseline(parsed.value as Baseline, {
      baselinePath,
      rootPath: input.rootPath,
    });

    return {
      ok: true,
      status: "loaded",
      baselinePath,
      baseline,
      source,
      findingCount: baseline.findings.length,
      fingerprint: baseline.fingerprint,
      warnings: [...parsed.warnings, ...validation.warnings],
    };
  } catch (error) {
    return {
      ok: false,
      status: isFileNotFoundError(error) ? NOT_FOUND_TEXT : "read-error",
      baselinePath,
      findingCount: 0,
      error: formatError(error),
      warnings: [],
    };
  }
}

export async function loadBaselineIfExists(
  baselinePath: string | undefined,
  rootPath?: string,
  options: LoadBaselineOptions = {},
): Promise<LoadBaselineResult | undefined> {
  if (!baselinePath) {
    return undefined;
  }

  const result = await loadBaseline(
    {
      baselinePath,
      rootPath,
    },
    options,
  );

  return result.status === NOT_FOUND_TEXT ? undefined : result;
}

export function parseBaselineSource(source: string): {
  ok: boolean;
  status: LoadBaselineStatus;
  value?: unknown;
  error?: string;
  warnings: string[];
} {
  const warnings: string[] = [];

  try {
    const value = JSON.parse(stripBom(source));

    return {
      ok: true,
      status: "loaded",
      value,
      warnings,
    };
  } catch (error) {
    return {
      ok: false,
      status: PARSE_ERROR_MESSAGE,
      error: `Failed to parse baseline JSON: ${formatError(error)}`,
      warnings,
    };
  }
}

export function normalizeLoadedBaseline(
  value: unknown,
  input: {
    baselinePath?: string;
    rootPath?: string;
  } = {},
): Baseline | undefined {
  const validation = validateBaselineShape(value);

  if (!validation.ok) {
    return undefined;
  }

  return normalizeBaseline(value as Baseline, input);
}

export function validateBaselineShape(value: unknown): {
  ok: boolean;
  error?: string;
  warnings: string[];
} {
  const warnings: string[] = [];

  if (!isRecord(value)) {
    return {
      ok: false,
      error: "Baseline must be a JSON object.",
      warnings,
    };
  }

  if (value.findings !== undefined && !Array.isArray(value.findings)) {
    return {
      ok: false,
      error: "Baseline findings must be an array.",
      warnings,
    };
  }

  if (value.metadata !== undefined && !isRecord(value.metadata)) {
    return {
      ok: false,
      error: "Baseline metadata must be an object when provided.",
      warnings,
    };
  }

  if (typeof value.version !== "string") {
    warnings.push("Baseline version is missing or not a string.");
  }

  if (typeof value.fingerprint !== "string") {
    warnings.push("Baseline fingerprint is missing or not a string.");
  }

  const findings = Array.isArray(value.findings) ? value.findings : [];

  findings.forEach((finding, index) => {
    if (!isRecord(finding)) {
      warnings.push(`Finding at index ${index} is not an object.`);
      return;
    }

    if (typeof finding.fingerprint !== "string") {
      warnings.push(`Finding at index ${index} has no fingerprint.`);
    }

    if (typeof finding.ruleId !== "string") {
      warnings.push(`Finding at index ${index} has no ruleId.`);
    }
  });

  return {
    ok: true,
    warnings,
  };
}

export function normalizeBaseline(
  value: Baseline,
  input: {
    baselinePath?: string;
    rootPath?: string;
  } = {},
): Baseline {
  const record = value as unknown as Record<string, unknown>;
  const findings = normalizeBaselineFindings(record.findings);
  const metadata = normalizeBaselineMetadata(record.metadata, {
    baselinePath: input.baselinePath,
    rootPath: input.rootPath,
  });

  return {
    ...value,
    version: getString(record, "version") || "1",
    createdAt: normalizeIsoDate(record.createdAt) ?? new Date().toISOString(),
    updatedAt: normalizeIsoDate(record.updatedAt) ?? new Date().toISOString(),
    fingerprint:
      getString(record, "fingerprint") ||
      createBaselineFingerprintFromFindings(findings),
    metadata,
    findings,
  } as Baseline;
}

export function createEmptyBaseline(input: {
  baselinePath?: string;
  rootPath?: string;
} = {}): Baseline {
  const now = new Date().toISOString();

  return {
    version: "1",
    createdAt: now,
    updatedAt: now,
    fingerprint: createBaselineFingerprintFromFindings([]),
    metadata: normalizeBaselineMetadata(undefined, input),
    findings: [],
  } as Baseline;
}

export function resolveBaselinePath(
  baselinePath: string,
  rootPath = process.cwd(),
): string {
  const normalizedBaselinePath = normalizePath(
    baselinePath || ".procli/quality/baseline.json",
  );

  if (isAbsoluteLikePath(normalizedBaselinePath)) {
    if (isPosixAbsolutePath(normalizedBaselinePath)) {
      return normalizePath(posix.normalize(normalizedBaselinePath));
    }

    return normalizePath(resolve(normalizedBaselinePath));
  }

  if (isPosixAbsolutePath(rootPath)) {
    return normalizePath(posix.resolve(rootPath, normalizedBaselinePath));
  }

  return normalizePath(resolve(rootPath, normalizedBaselinePath));
}

export function getLoadedBaselineFindingCount(
  result: LoadBaselineResult,
): number {
  return result.baseline?.findings.length ?? result.findingCount;
}

export function hasLoadedBaseline(result: LoadBaselineResult): boolean {
  return result.ok && result.status === "loaded" && Boolean(result.baseline);
}

export function getBaselineFindingsByRuleId(
  baseline: Baseline,
  ruleId: string,
): BaselineFinding[] {
  return baseline.findings.filter((finding) => finding.ruleId === ruleId);
}

export function getBaselineFindingByFingerprint(
  baseline: Baseline,
  fingerprint: string,
): BaselineFinding | undefined {
  return baseline.findings.find(
    (finding) => finding.fingerprint === fingerprint,
  );
}

function compareLoadedBaselineFindings(
  left: { ruleId?: unknown; filePath?: unknown; line?: unknown; message?: unknown },
  right: { ruleId?: unknown; filePath?: unknown; line?: unknown; message?: unknown },
): number {
  return (
    String(right.ruleId ?? "").localeCompare(String(left.ruleId ?? "")) ||
    String(left.filePath ?? "").localeCompare(String(right.filePath ?? "")) ||
    Number(left.line ?? 0) - Number(right.line ?? 0) ||
    String(left.message ?? "").localeCompare(String(right.message ?? ""))
  );
}

function normalizeBaselineFindings(value: unknown): BaselineFinding[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .filter(isRecord)
    .map(normalizeBaselineFinding)
    .sort(compareLoadedBaselineFindings);
}

function normalizeBaselineFinding(value: Record<string, unknown>): BaselineFinding {
  return {
    ...value,
    ruleId: getString(value, "ruleId") || "unknown",
    fingerprint:
      getString(value, "fingerprint") ||
      createFindingFallbackFingerprint(value),
    severity: getString(value, "severity") || "warning",
    confidence: getString(value, "confidence") || "possible",
    filePath: normalizePath(getString(value, "filePath")),
    line: getNumber(value, "line"),
    column: getNumber(value, "column"),
    message: getString(value, "message"),
  } as BaselineFinding;
}

function normalizeBaselineMetadata(
  value: unknown,
  input: {
    baselinePath?: string;
    rootPath?: string;
  },
): BaselineMetadata {
  const record = isRecord(value) ? value : {};

  return {
    ...record,
    rootPath: normalizePath(getString(record, "rootPath") || input.rootPath || "."),
    baselinePath: input.baselinePath
      ? normalizePath(input.baselinePath)
      : getString(record, "baselinePath"),
  } as BaselineMetadata;
}

function compareBaselineFindings(
  left: BaselineFinding,
  right: BaselineFinding,
): number {
  return (
    left.ruleId.localeCompare(right.ruleId) ||
    left.filePath.localeCompare(right.filePath) ||
    left.line - right.line ||
    left.column - right.column ||
    left.fingerprint.localeCompare(right.fingerprint)
  );
}

function createBaselineFingerprintFromFindings(
  findings: BaselineFinding[],
): string {
  return stableHash(
    findings
      .map((finding) =>
        [
          finding.ruleId,
          finding.filePath,
          finding.line,
          finding.column,
          finding.fingerprint,
        ].join(":"),
      )
      .sort((left, right) => left.localeCompare(right))
      .join("\n"),
  );
}

function createFindingFallbackFingerprint(
  finding: Record<string, unknown>,
): string {
  return stableHash(
    [
      getString(finding, "ruleId"),
      getString(finding, "filePath"),
      String(getNumber(finding, "line")),
      String(getNumber(finding, "column")),
      getString(finding, "message"),
    ].join(":"),
  );
}

function stripBom(source: string): string {
  return source.replace(/^\uFEFF/, "");
}

function stableHash(value: string): string {
  let hash = THRESHOLD_5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * THRESHOLD_33) ^ value.charCodeAt(index);
  }

  return (hash >>> 0).toString(THRESHOLD_16).padStart(8, "0");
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

function isFileNotFoundError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "ENOENT"
  );
}

function isAbsoluteLikePath(filePath: string): boolean {
  return /^([A-Za-z]:\/|\/)/.test(filePath);
}

function isPosixAbsolutePath(filePath: string): boolean {
  return filePath.startsWith("/") && !/^\/[A-Za-z]:\//.test(filePath);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function formatError(error: unknown): string {
  if (error instanceof Error) {
    return `${error.name}: ${error.message}`;
  }

  return String(error);
}

function normalizePath(filePath: string): string {
  return filePath
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\.\//, "")
    .trim();
}
