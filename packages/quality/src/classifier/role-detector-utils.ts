import type {
  FileClassificationSignal,
  FileRole,
} from "./file-classification.types";
import type { RolePattern } from "./role-detector-patterns";

const THRESHOLD_11 = 11;
const THRESHOLD_12 = 12;
const THRESHOLD_13 = 13;
const THRESHOLD_14 = 14;
const THRESHOLD_15 = 15;
const THRESHOLD_16 = 16;
const THRESHOLD_17 = 17;
const THRESHOLD_18 = 18;
const THRESHOLD_19 = 19;
const THRESHOLD_20 = 20;
const THRESHOLD_160 = 160;
const THRESHOLD_220 = 220;
const THRESHOLD_300 = 300;

export function createSignal(input: {
  pattern: RolePattern;
  filePath: string;
  matchedText: string;
  line: number;
  column: number;
}): FileClassificationSignal {
  return {
    role: input.pattern.role,
    layer: input.pattern.layer,
    runtime: input.pattern.runtime,
    source: input.pattern.source ?? "path",
    confidence: input.pattern.confidence,
    filePath: input.filePath,
    line: input.line,
    column: input.column,
    reason: input.pattern.reason,
    matchedText: normalizeMatchedText(input.matchedText),
  };
}

export function isLikelyFalsePositive(
  pattern: RolePattern,
  source: string,
  index: number,
): boolean {
  const before = source.slice(Math.max(0, index - THRESHOLD_160), index);
  const currentLineStart = before.lastIndexOf("\n");
  const currentLineBefore = before.slice(currentLineStart + 1).trim();

  if (currentLineBefore.startsWith("//") || currentLineBefore.startsWith("*")) {
    return true;
  }

  if (pattern.role === "config") {
    const nearby = source.slice(Math.max(0, index - THRESHOLD_300), Math.min(source.length, index + THRESHOLD_300));

    return /React|JSX|component/i.test(nearby) && !/defineConfig|Config\b/.test(nearby);
  }

  return false;
}

export function dedupeClassificationSignals(
  signals: FileClassificationSignal[],
): FileClassificationSignal[] {
  const seen = new Set<string>();
  const output: FileClassificationSignal[] = [];

  for (const signal of signals) {
    const key = [
      signal.role,
      signal.layer ?? "",
      signal.runtime ?? "",
      signal.source,
      signal.filePath,
      signal.line,
      signal.column,
      signal.matchedText,
    ].join(":");

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    output.push(signal);
  }

  return output;
}

export function compareClassificationSignals(
  left: FileClassificationSignal,
  right: FileClassificationSignal,
): number {
  return (
    confidenceScore(right.confidence) - confidenceScore(left.confidence) ||
    roleRank(right.role) - roleRank(left.role) ||
    left.filePath.localeCompare(right.filePath) ||
    left.line - right.line ||
    left.column - right.column
  );
}

export function confidenceScore(confidence: FileClassificationSignal["confidence"]): number {
  const score: Record<FileClassificationSignal["confidence"], number> = {
    confirmed: 3,
    likely: 2,
    possible: 1,
  };

  return score[confidence];
}

export function roleRank(role: FileRole): number {
  const rank: Record<FileRole, number> = {
    route_handler: THRESHOLD_20,
    api_route: THRESHOLD_19,
    page: THRESHOLD_18,
    layout: THRESHOLD_17,
    component: THRESHOLD_16,
    hook: THRESHOLD_15,
    service: THRESHOLD_14,
    state: THRESHOLD_13,
    type: THRESHOLD_12,
    config: THRESHOLD_11,
    test: 10,
    fixture: 9,
    style: 8,
    script: 7,
    asset: 6,
    unknown: 0,
  };

  return rank[role];
}

export function addScore(map: Map<FileRole, number>, role: FileRole, score: number): void {
  map.set(role, (map.get(role) ?? 0) + score);
}

export function getLineColumn(
  source: string,
  offset: number,
): {
  line: number;
  column: number;
} {
  const safeOffset = Math.max(0, Math.min(offset, source.length));
  const before = source.slice(0, safeOffset);
  const lines = before.split("\n");

  return {
    line: lines.length,
    column: (lines[lines.length - 1] ?? "").length + 1,
  };
}

export function normalizeMatchedText(value: string): string {
  return value.replace(/\s+/g, " ").trim().slice(0, THRESHOLD_220);
}

export function normalizeRoleDetectorSource(source: string): string {
  return source
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
}

export function normalizePath(filePath: string): string {
  return filePath
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\.\//, "")
    .trim();
}
