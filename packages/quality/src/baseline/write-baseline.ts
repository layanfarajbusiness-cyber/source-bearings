import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Baseline } from "./baseline.types";

export type WriteBaselineStatus =
  | "written"
  | "unchanged"
  | "skipped"
  | "failed";

export type WriteBaselineInput = {
  baseline: Baseline;
  baselinePath?: string;
  rootPath?: string;
  enabled?: boolean;
  pretty?: boolean;
};

export type WriteBaselineResult = {
  ok?: boolean;
  status: WriteBaselineStatus;
  baselinePath: string;
  bytesWritten: number;
  findingCount: number;
  fingerprint?: string;
  error?: string;
  reason?: string;
};

export async function writeBaseline(
  input: WriteBaselineInput,
): Promise<WriteBaselineResult> {
  if (input.enabled === false) {
    return {
      ok: true,
      status: "skipped",
      baselinePath: normalizePath(resolveBaselinePath(input)),
      bytesWritten: 0,
      findingCount: getBaselineFindingCount(input.baseline),
      fingerprint: getBaselineFingerprint(input.baseline),
      reason: "disabled",
    };
  }

  return writeBaselineFile(resolveBaselinePath(input), input.baseline, {
    pretty: input.pretty,
  });
}

export async function writeBaselineIfEnabled(
  input: WriteBaselineInput,
): Promise<WriteBaselineResult> {
  return writeBaseline(input);
}

export async function writeBaselineFile(
  baselinePath: string,
  baseline: Baseline,
  options: {
    pretty?: boolean;
  } = {},
): Promise<WriteBaselineResult> {
  const resolvedPath = normalizePath(baselinePath);
  const source = serializeBaseline(baseline, options);

  try {
    await mkdir(dirname(resolvedPath), {
      recursive: true,
    });

    await writeFile(resolvedPath, source, "utf8");

    return {
      ok: true,
      status: "written",
      baselinePath: resolvedPath,
      bytesWritten: Buffer.byteLength(source, "utf8"),
      findingCount: getBaselineFindingCount(baseline),
      fingerprint: getBaselineFingerprint(baseline),
    };
  } catch (error) {
    return {
      ok: false,
      status: "failed",
      baselinePath: resolvedPath,
      bytesWritten: 0,
      findingCount: getBaselineFindingCount(baseline),
      fingerprint: getBaselineFingerprint(baseline),
      error: formatError(error),
    };
  }
}

export async function writeBaselineIfChanged(input: {
  baseline: Baseline;
  baselinePath?: string;
  rootPath?: string;
  pretty?: boolean;
}): Promise<WriteBaselineResult> {
  const resolvedPath = normalizePath(
    resolveBaselinePath({
      baseline: input.baseline,
      baselinePath: input.baselinePath,
      rootPath: input.rootPath,
    }),
  );

  const source = serializeBaseline(input.baseline, {
    pretty: input.pretty,
  });

  try {
    let existing: string | undefined;

    try {
      existing = await readFile(resolvedPath, "utf8");
    } catch {
      existing = undefined;
    }

    if (existing === source) {
      return {
        ok: true,
        status: "unchanged",
        baselinePath: resolvedPath,
        bytesWritten: 0,
        findingCount: getBaselineFindingCount(input.baseline),
        fingerprint: getBaselineFingerprint(input.baseline),
      };
    }

    await mkdir(dirname(resolvedPath), {
      recursive: true,
    });

    await writeFile(resolvedPath, source, "utf8");

    return {
      ok: true,
      status: "written",
      baselinePath: resolvedPath,
      bytesWritten: Buffer.byteLength(source, "utf8"),
      findingCount: getBaselineFindingCount(input.baseline),
      fingerprint: getBaselineFingerprint(input.baseline),
    };
  } catch (error) {
    return {
      ok: false,
      status: "failed",
      baselinePath: resolvedPath,
      bytesWritten: 0,
      findingCount: getBaselineFindingCount(input.baseline),
      fingerprint: getBaselineFingerprint(input.baseline),
      error: formatError(error),
    };
  }
}

export function serializeBaseline(
  baseline: Baseline,
  options: {
    pretty?: boolean;
  } = {},
): string {
  const normalized = normalizeBaselineForWrite(baseline);
  return `${JSON.stringify(normalized, null, options.pretty === false ? 0 : 2)}\n`;
}

export function normalizeBaselineForWrite(baseline: Baseline): Baseline {
  return {
    ...baseline,
    findings: normalizeBaselineFindings(baseline.findings),
  } as Baseline;
}

export function shouldWriteBaseline(baseline: Baseline): boolean {
  return getBaselineFindingCount(baseline) >= 0;
}

type BaselinePathHints = {
  baselinePath?: unknown;
  rootPath?: unknown;
  metadata?: {
    baselinePath?: unknown;
    rootPath?: unknown;
  };
};

function getBaselinePathHints(baseline: Baseline | undefined): BaselinePathHints {
  return baseline as BaselinePathHints;
}

export function resolveBaselinePath(input?: {
  baselinePath?: string;
  rootPath?: string;
  baseline?: Baseline;
}): string {
  const baselineHints = getBaselinePathHints(input?.baseline);

  const baselinePath =
    input?.baselinePath ||
    normalizeOptionalPath(baselineHints.baselinePath) ||
    normalizeOptionalPath(baselineHints.metadata?.baselinePath);

  if (baselinePath) {
    return normalizePath(baselinePath);
  }

  const rootPath =
    input?.rootPath ||
    normalizeOptionalPath(baselineHints.rootPath) ||
    normalizeOptionalPath(baselineHints.metadata?.rootPath) ||
    ".";

  return normalizePath(join(rootPath, ".procli/quality/baseline.json"));
}

export function getBaselineFindingCount(baseline: Baseline): number {
  return Array.isArray(baseline.findings) ? baseline.findings.length : 0;
}

export function getBaselineFingerprint(baseline: Baseline): string | undefined {
  return typeof baseline.fingerprint === "string"
    ? baseline.fingerprint
    : undefined;
}

function normalizeBaselineFindings(value: unknown): Baseline["findings"] {
  if (!Array.isArray(value)) return [];

  return [...value].sort(compareBaselineFindingLike);
}

function compareBaselineFindingLike(left: unknown, right: unknown): number {
  const leftRecord = toRecord(left);
  const rightRecord = toRecord(right);

  return (
    getStringValue(leftRecord, "fingerprint").localeCompare(
      getStringValue(rightRecord, "fingerprint"),
    ) ||
    getStringValue(leftRecord, "ruleId").localeCompare(
      getStringValue(rightRecord, "ruleId"),
    ) ||
    getStringValue(leftRecord, "filePath").localeCompare(
      getStringValue(rightRecord, "filePath"),
    ) ||
    getNumberValue(leftRecord, "line") - getNumberValue(rightRecord, "line") ||
    getNumberValue(leftRecord, "column") - getNumberValue(rightRecord, "column")
  );
}

function toRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {};
}

function getStringValue(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === "string" ? value : "";
}

function getNumberValue(record: Record<string, unknown>, key: string): number {
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function normalizeOptionalPath(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;

  const normalized = normalizePath(value);
  return normalized.length > 0 ? normalized : undefined;
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function normalizePath(filePath: string): string {
  return String(filePath ?? "")
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .trim();
}
