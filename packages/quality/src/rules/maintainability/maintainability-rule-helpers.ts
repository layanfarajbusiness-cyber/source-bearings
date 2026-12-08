import type { FileContext } from "../../context/file-context";
import { normalizeRuleIds } from "../shared/rule-selection-utils";
import type { Finding } from "../../findings/finding.types";
import type { QualityRule } from "../core/rule.types";
import {
  basename as sharedBasename,
  normalizePath as sharedNormalizePath,
} from "../shared/path-utils";
import { findLocation as sharedFindLocation } from "../shared/location-utils";
import { pathOf as sharedPathOf, sourceOf as sharedSourceOf } from "../shared/source-utils";
import { dedupeRuleFindings as sharedDedupeFindings } from "../shared/finding-utils";
import { countMatches as sharedCountMatches } from "../shared/text-match-utils";

export type MaintainabilityRuleContext = {
  rootPath?: string;
  files: FileContext[];
  enabledRuleIds?: string[];
  disabledRuleIds?: string[];
  includeGenerated?: boolean;
};

export type MaintainabilityDetector = {
  id: string;
  name: string;
  defaultConfidence?: Finding["confidence"];
  maturity?: Finding["maturity"];
  detect: (context: MaintainabilityRuleContext) => Finding[];
};

export type MaintainabilityRule = QualityRule & {
  run: (context: Partial<MaintainabilityRuleContext>) => Finding[];
};

const CATEGORY = "maintainability";

export function createMaintainabilityRule(
  detector: MaintainabilityDetector,
): MaintainabilityRule {
  return {
    id: detector.id,
    name: detector.name,
    category: CATEGORY,
    defaultSeverity: "warning",
    defaultConfidence: detector.defaultConfidence ?? "likely",
    maturity: detector.maturity ?? "stable",
    appliesTo: { filePatterns: ["**/*.{ts,tsx,js,jsx}"] },
    requiresAst: false,
    supportsSingleFile: true,
    supportsCrossFile: false,
    detect: ((context = {}) =>
      detector.detect(
        normalizeMaintainabilityRuleContext(
          context as Partial<MaintainabilityRuleContext>,
        ),
      )) satisfies QualityRule["detect"],
    run: (context: Partial<MaintainabilityRuleContext> = {}) =>
      detector.detect(normalizeMaintainabilityRuleContext(context)),
    docs: {
      whyItMatters:
        "Maintainability issues slow delivery, increase review risk, and make vibe-coded projects harder to evolve safely.",
      goodPattern: "Small focused modules with clear responsibilities and low branching.",
      badPattern: "Large files, mixed responsibilities, deep branches, and unclear flags.",
    },
  };
}

export function createMaintainabilityRuleContext(
  input: Partial<MaintainabilityRuleContext> = {},
): MaintainabilityRuleContext {
  return {
    rootPath: normalizeRootPath(input.rootPath),
    files: input.files ?? [],
    enabledRuleIds: normalizeRuleIds(input.enabledRuleIds),
    disabledRuleIds: normalizeRuleIds(input.disabledRuleIds),
    includeGenerated: input.includeGenerated === true,
  };
}

export function normalizeMaintainabilityRuleContext(
  input: Partial<MaintainabilityRuleContext> = {},
): MaintainabilityRuleContext {
  return createMaintainabilityRuleContext(input);
}

export function isMaintainabilitySourcePath(filePath: string): boolean {
  const path = normalizePath(filePath);
  if (isNodeOrBuildPath(path)) return false;
  if (isAssetPath(path)) return false;
  if (basename(path) === "package.json") return true;
  if (/README\.md$/i.test(path)) return true;
  return /\.(ts|tsx|js|jsx)$/i.test(path);
}

export function activeFiles(context: MaintainabilityRuleContext): FileContext[] {
  return (context.files ?? []).filter((file) => {
    if (file.isIgnored) return false;
    if (file.isGenerated && !context.includeGenerated) return false;
    return isMaintainabilitySourcePath(pathOf(file));
  });
}

export function createFinding(input: {
  ruleId: string;
  filePath: string;
  source?: string;
  token?: string;
  title: string;
  message: string;
  recommendation: string;
  confidence?: Finding["confidence"];
  maturity?: Finding["maturity"];
}): Finding {
  const filePath = normalizePath(input.filePath);
  const location = findLocation(input.source ?? "", input.token ?? "");
  const key = `${input.ruleId}:${filePath}:${location.line}:${input.title}`;

  const finding: Finding & {
    message: string;
    line: number;
    column: number;
    startLine: number;
    startColumn: number;
    fingerprint: string;
    createdAt: string;
  } = {
    id: key,
    ruleId: input.ruleId,
    ruleName: input.title,
    category: CATEGORY,
    severity: "warning",
    confidence: "confirmed",
    maturity: "stable",
    filePath,
    line: location.line,
    column: location.column,
    startLine: location.line,
    startColumn: location.column,
    title: input.title,
    message: input.message,
    problem: input.message,
    evidence: [input.message],
    whyItMatters:
      "Maintainability problems make the codebase harder to understand, review, test, and safely change.",
    recommendation: input.recommendation,
    impactAreas: ["maintainability", "reliability"],
    relatedFiles: [],
    tags: [CATEGORY],
    fingerprint: key,
    dedupeKey: key,
    createdAt: "2026-01-01T00:00:00.000Z",
  };

  return finding;
}

export function dedupeFindings(findings: Finding[]): Finding[] {
  return sharedDedupeFindings(findings);
}

export function sourceOf(file: FileContext): string {
  return sharedSourceOf(file);
}

export function pathOf(file: FileContext): string {
  return sharedPathOf(file);
}

export function normalizePath(filePath: string): string {
  return sharedNormalizePath(filePath);
}

export function normalizeRootPath(value: string | undefined): string {
  return normalizePath(value ?? "repo").replace(/^\.\//, "");
}

export function isJsxPath(filePath: string): boolean {
  return /\.(tsx|jsx)$/i.test(normalizePath(filePath));
}

export function isNodeOrBuildPath(filePath: string): boolean {
  return /(^|\/)(node_modules|dist|build|coverage|\.next|out)\//i.test(
    normalizePath(filePath),
  );
}

export function isAssetPath(filePath: string): boolean {
  return /\.(png|jpg|jpeg|gif|svg|webp|ico|woff2?|ttf|eot|mp4|mp3|pdf)$/i.test(
    normalizePath(filePath),
  );
}

export function lineCount(source: string): number {
  if (source.length === 0) return 0;
  return source.split(/\r?\n/).length;
}

export function nonEmptyLineCount(source: string): number {
  return source.split(/\r?\n/).filter((line) => line.trim().length > 0).length;
}

export function countMatches(source: string, pattern: RegExp): number {
  return sharedCountMatches(source, pattern);
}

export function repeatedStringLiteral(source: string): string | undefined {
  const counts = new Map<string, number>();
  const regex = /(["'`])([^"'`\n]{8,})\1/g;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(source)) !== null) {
    const literal = match[2].trim();
    if (literal.length < 8) continue;
    counts.set(literal, (counts.get(literal) ?? 0) + 1);
  }

  for (const [literal, count] of counts) {
    if (count >= 3) return literal;
  }

  return undefined;
}

export function maxBraceDepth(source: string): number {
  let depth = 0;
  let max = 0;

  for (const char of source) {
    if (char === "{") {
      depth += 1;
      max = Math.max(max, depth);
    } else if (char === "}") {
      depth = Math.max(0, depth - 1);
    }
  }

  return max;
}

export function findLocation(source: string, token: string): {
  line: number;
  column: number;
} {
  return sharedFindLocation(source, token);
}

export function basename(filePath: string): string {
  return sharedBasename(filePath);
}
