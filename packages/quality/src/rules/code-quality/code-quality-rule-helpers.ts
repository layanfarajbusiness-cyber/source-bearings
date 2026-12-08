import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
import { countMatches as sharedCountMatches } from "../shared/text-match-utils";
import { collectStatement as collectSharedStatement } from "../shared/statement-utils";
import { optionalSourceOf as getSource, optionalPathOf as getFilePath } from "../shared/source-utils";
import {
  splitLines as splitSharedLines,
  countNonEmptyLines as countSharedNonEmptyLines,
} from "../../utils/text-utils";
import { getLine as getSharedLine } from "../../utils/line-column-utils";
import { stableHash as sharedStableHash } from "@procli/shared/stable-hash";
import { stripLineComment as sharedStripLineComment, stripBlockComments as sharedStripBlockComments, countCommentLines as sharedCountCommentLines, calculateCommentRatio as sharedCalculateCommentRatio, round as sharedRound } from "../shared/comment-utils";
import { buildEvidenceFromSignals as sharedBuildEvidenceFromSignals, firstSignalLocation as sharedFirstSignalLocation, uniqueSorted as sharedUniqueSorted } from "../shared/signal-utils";

const RULE_SCORE_12 = 12;
const RULE_SCORE_40 = 40;
const RULE_SCORE_160 = 160;

export type MinimalParsedFileForCodeQuality = {
  ok: boolean;
  filePath?: string;
  path?: string;
  source?: string;
  content?: string;
  language?: string;
  roles?: string[];
};

export type MinimalCodeQualityRuleContext = {
  parsedFiles?: ParsedFileResult[] | MinimalParsedFileForCodeQuality[];
  options?: {
    filePath?: string;
  };
};

export type CodeQualityRuleHelperInput = {
  rule: QualityRule;
  filePath: string;
  source: string;
};

export type CodeQualityFindingInput = CodeQualityRuleHelperInput & {
  title: string;
  problem: string;
  evidence: string[];
  recommendation: string;
  startLine?: number;
  endLine?: number;
  startColumn?: number;
  endColumn?: number;
  severity?: Finding["severity"];
  confidence?: Finding["confidence"];
  impactAreas?: Finding["impactAreas"];
  relatedFiles?: string[];
  tags?: string[];
  dedupeParts?: string[];
};

export type CodeBlock = {
  name: string;
  kind: "function" | "class" | "component" | "object" | "unknown";
  startLine: number;
  endLine: number;
  source: string;
};

export type CodeSignal = {
  line: number;
  column: number;
  kind: string;
  evidence: string;
  weight?: number;
};

const TEST_PATH_RE =
  /(\.test|\.spec)\.(ts|tsx|js|jsx)$|\/(__tests__|tests)\//i;

const GENERATED_PATH_RE =
  /\/(__generated__|generated)\//i;

const STORY_PATH_RE =
  /\.(stories|story)\.(ts|tsx|js|jsx)$/i;

const SOURCE_FILE_RE = /\.(ts|tsx|js|jsx|mjs|cjs)$/i;

const FUNCTION_DECLARATION_RE =
  /^\s*(?:export\s+)?(?:async\s+)?function\s+([a-zA-Z_$][\w$]*)\s*\(/;

const ARROW_FUNCTION_RE =
  /^\s*(?:export\s+)?(?:const|let|var)\s+([a-zA-Z_$][\w$]*)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>/;

const CLASS_DECLARATION_RE =
  /^\s*(?:export\s+)?class\s+([a-zA-Z_$][\w$]*)\b/;

const COMPONENT_NAME_RE = /^[A-Z][A-Za-z0-9_]*$/;

export function createCodeQualityFinding(
  input: CodeQualityFindingInput,
): Finding {
  return createFinding({
    ruleId: input.rule.id,
    ruleName: input.rule.name,
    category: input.rule.category,
    severity: input.severity ?? input.rule.defaultSeverity,
    confidence: input.confidence ?? input.rule.defaultConfidence,
    maturity: input.rule.maturity,
    filePath: input.filePath,
    startLine: input.startLine,
    endLine: input.endLine,
    startColumn: input.startColumn,
    endColumn: input.endColumn,
    title: input.title,
    problem: input.problem,
    evidence: input.evidence,
    whyItMatters: input.rule.docs.whyItMatters,
    recommendation: input.recommendation,
    impactAreas: input.impactAreas ?? ["maintainability", "testability"],
    relatedFiles: input.relatedFiles ?? [],
    tags: uniqueSorted(["code-quality", ...(input.tags ?? [])]),
    dedupeKey: buildCodeQualityDedupeKey({
      ruleId: input.rule.id,
      filePath: input.filePath,
      startLine: input.startLine,
      dedupeParts: input.dedupeParts ?? input.evidence,
    }),
  });
}

export function getParsedSourceFiles(
  context: unknown,
): MinimalParsedFileForCodeQuality[] {
  const value = context as MinimalCodeQualityRuleContext;

  if (!Array.isArray(value.parsedFiles)) {
    return [];
  }

  return value.parsedFiles.filter(
    (file): file is MinimalParsedFileForCodeQuality => {
      if (typeof file !== "object" || file === null) {
        return false;
      }

      const candidate = file as MinimalParsedFileForCodeQuality;

      return candidate.ok === true;
    },
  );
}

export { getSource, getFilePath };

export function shouldSkipCodeQualityFile(
  filePath: string,
  context?: unknown,
): boolean {
  const requestedFile = (context as MinimalCodeQualityRuleContext | undefined)
    ?.options?.filePath;

  if (requestedFile && requestedFile !== filePath) {
    return true;
  }

  const normalizedPath = filePath.replace(/\\/g, "/");

  return (
    !SOURCE_FILE_RE.test(normalizedPath) ||
    TEST_PATH_RE.test(normalizedPath) ||
    GENERATED_PATH_RE.test(normalizedPath) ||
    STORY_PATH_RE.test(normalizedPath) ||
    normalizedPath.endsWith(".d.ts")
  );
}

export function isLikelySourceFile(filePath: string): boolean {
  const normalizedPath = filePath.replace(/\\/g, "/");

  return SOURCE_FILE_RE.test(normalizedPath) && !shouldSkipCodeQualityFile(filePath);
}

export function splitLines(source: string): string[] {
  return splitSharedLines(source);
}

export function stripLineComment(line: string): string {
  return sharedStripLineComment(line);
}

export function stripBlockComments(source: string): string {
  return sharedStripBlockComments(source);
}

export function normalizeCodeForFingerprint(source: string): string {
  return stripBlockComments(source)
    .replace(/\/\/.*$/gm, "")
    .replace(/['"`][^'"`]*['"`]/g, "<string>")
    .replace(/\b\d+(?:\.\d+)?\b/g, "<number>")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function countNonEmptyLines(source: string): number {
  return countSharedNonEmptyLines(source);
}

export function countCommentLines(source: string): number {
  return sharedCountCommentLines(source);
}

export function calculateCommentRatio(source: string): number {
  return sharedCalculateCommentRatio(source);
}

export function findCodeBlocks(source: string): CodeBlock[] {
  const lines = splitLines(source);
  const blocks: CodeBlock[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";

    const functionMatch = FUNCTION_DECLARATION_RE.exec(line);
    const arrowMatch = ARROW_FUNCTION_RE.exec(line);
    const classMatch = CLASS_DECLARATION_RE.exec(line);

    const name = functionMatch?.[1] ?? arrowMatch?.[1] ?? classMatch?.[1];

    if (!name) {
      continue;
    }

    const endIndex = findBlockEndLine(lines, index);
    const blockSource = lines.slice(index, endIndex + 1).join("\n");

    blocks.push({
      name,
      kind: classMatch
        ? "class"
        : COMPONENT_NAME_RE.test(name) && blockSource.includes("return")
          ? "component"
          : "function",
      startLine: index + 1,
      endLine: endIndex + 1,
      source: blockSource,
    });

    index = endIndex;
  }

  return blocks;
}

export function findBlockEndLine(lines: string[], startIndex: number): number {
  let depth = 0;
  let started = false;

  for (let index = startIndex; index < lines.length; index += 1) {
    const line = stripLineComment(lines[index] ?? "");

    for (const char of line) {
      if (char === "{") {
        depth += 1;
        started = true;
      } else if (char === "}") {
        depth -= 1;

        if (started && depth <= 0) {
          return index;
        }
      }
    }

    if (started && depth <= 0) {
      return index;
    }
  }

  return Math.min(lines.length - 1, startIndex + RULE_SCORE_160);
}

export function getLine(source: string, lineNumber: number): string {
  return getSharedLine(source, lineNumber) ?? "";
}

export function collectStatement(
  lines: string[],
  startIndex: number,
  maxLines = RULE_SCORE_12,
): string {
  return collectSharedStatement(lines, startIndex, {
    maxLines,
    stopPatterns: [";", "});", "})"],
  });
}

export function countMatches(source: string, pattern: RegExp): number {
  return sharedCountMatches(source, pattern);
}

export function calculateSimpleCyclomaticComplexity(source: string): number {
  const cleaned = stripBlockComments(source);

  return (
    1 +
    countMatches(cleaned, /\bif\s*\(/g) +
    countMatches(cleaned, /\belse\s+if\s*\(/g) +
    countMatches(cleaned, /\bfor\s*\(/g) +
    countMatches(cleaned, /\bwhile\s*\(/g) +
    countMatches(cleaned, /\bswitch\s*\(/g) +
    countMatches(cleaned, /\bcase\b/g) +
    countMatches(cleaned, /\bcatch\s*\(/g) +
    countMatches(cleaned, /&&|\|\|/g) +
    countMatches(cleaned, /\?/g)
  );
}

export function calculateNestingDepth(source: string): number {
  let depth = 0;
  let maxDepth = 0;

  for (const char of stripBlockComments(source)) {
    if (char === "{") {
      depth += 1;
      maxDepth = Math.max(maxDepth, depth);
    } else if (char === "}") {
      depth = Math.max(0, depth - 1);
    }
  }

  return maxDepth;
}

export function detectDuplicateLineGroups(input: {
  source: string;
  minLines?: number;
  minOccurrences?: number;
}): Array<{
  fingerprint: string;
  occurrences: Array<{
    startLine: number;
    endLine: number;
    text: string;
  }>;
}> {
  const minLines = Math.max(2, input.minLines ?? 4);
  const minOccurrences = Math.max(2, input.minOccurrences ?? 2);
  const lines = splitLines(input.source);
  const byFingerprint = new Map<
    string,
    Array<{
      startLine: number;
      endLine: number;
      text: string;
    }>
  >();

  for (let index = 0; index <= lines.length - minLines; index += 1) {
    const chunk = lines.slice(index, index + minLines).join("\n");

    if (chunk.trim().length < RULE_SCORE_40) {
      continue;
    }

    const fingerprint = stableHash(normalizeCodeForFingerprint(chunk));
    const existing = byFingerprint.get(fingerprint) ?? [];

    existing.push({
      startLine: index + 1,
      endLine: index + minLines,
      text: chunk,
    });

    byFingerprint.set(fingerprint, existing);
  }

  return [...byFingerprint.entries()]
    .filter(([, occurrences]) => occurrences.length >= minOccurrences)
    .map(([fingerprint, occurrences]) => ({
      fingerprint,
      occurrences,
    }));
}

export function buildEvidenceFromSignals(
  signals: CodeSignal[],
  limit = 6,
): string[] {
  return sharedBuildEvidenceFromSignals(signals, limit);
}

export function firstSignalLocation(
  signals: CodeSignal[],
): Pick<Finding, "startLine" | "startColumn"> {
  return sharedFirstSignalLocation(signals);
}

export function reduceSignals<T extends { line: number; kind: string }>(
  signals: T[],
): T[] {
  const seen = new Set<string>();
  const reduced: T[] = [];

  for (const signal of signals) {
    const key = `${signal.kind}:${signal.line}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    reduced.push(signal);
  }

  return reduced;
}

export function uniqueSorted(values: string[]): string[] {
  return sharedUniqueSorted(values);
}

export function buildCodeQualityDedupeKey(input: {
  ruleId: string;
  filePath: string;
  startLine?: number;
  dedupeParts: string[];
}): string {
  return [
    input.ruleId,
    input.filePath,
    String(input.startLine ?? "file"),
    stableHash(input.dedupeParts.join("|")),
  ].join(":");
}

export function stableHash(value: string): string {
  return sharedStableHash(value);
}

export function round(value: number, digits: number): number {
  return sharedRound(value, digits);
}
