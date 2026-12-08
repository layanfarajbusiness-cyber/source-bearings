import type { FileContext } from "../../context/file-context";
import type { Finding } from "../../findings/finding.types";
import type { QualityRule } from "../core/rule.types";
import { normalizePath as sharedNormalizePath } from "../shared/path-utils";
import { findLocation as sharedFindLocation } from "../shared/location-utils";
import { pathOf as sharedPathOf, sourceOf as sharedSourceOf } from "../shared/source-utils";
import { dedupeRuleFindings as sharedDedupeFindings } from "../shared/finding-utils";
import { countMatches as sharedCountMatches } from "../shared/text-match-utils";
const PERFORMANCE_TEXT = "performance";

export type PerformanceRuleContext = {
  rootPath?: string;
  files: FileContext[];
  enabledRuleIds?: string[];
  disabledRuleIds?: string[];
  includeGenerated?: boolean;
};

export type PerformanceDetector = {
  id: string;
  name: string;
  detect: (context: PerformanceRuleContext) => Finding[];
};

export type PerformanceRule = QualityRule & {
  run: (context: Partial<PerformanceRuleContext>) => Finding[];
};


export function createPerformanceRule(
  detector: PerformanceDetector,
): PerformanceRule {
  return {
    id: detector.id,
    name: detector.name,
    category: PERFORMANCE_TEXT,
    defaultImpact: "low",
    defaultScope: "component",
    defaultSeverity: "info",
    defaultConfidence: "likely",
    maturity: "stable",
    appliesTo: {
      languages: ["typescript", "javascript"],
      filePatterns: ["**/*.ts", "**/*.tsx", "**/*.js", "**/*.jsx"],
    },
    requiresAst: false,
    supportsSingleFile: true,
    supportsCrossFile: false,
    detect: ((context = {}) =>
      detector.detect(
        normalizePerformanceRuleContext(context as Partial<PerformanceRuleContext>),
      )) satisfies QualityRule["detect"],
    run: (context: Partial<PerformanceRuleContext> = {}) =>
      detector.detect(normalizePerformanceRuleContext(context)),
    docs: {
      whyItMatters:
        "Performance issues create slower page loads, render waterfalls, unnecessary rerenders, and poor user experience.",
      goodPattern:
        "Load data at the right boundary, parallelize independent async work, memoize expensive work, and optimize large UI lists.",
      badPattern:
        "Client fetch waterfalls, unbounded lists, unstable list keys, eager heavy imports, and repeated expensive render work.",
    },
  };
}

export function createPerformanceRuleContext(
  input: Partial<PerformanceRuleContext> = {},
): PerformanceRuleContext {
  return {
    rootPath: normalizeRootPath(input.rootPath),
    files: input.files ?? [],
    enabledRuleIds: normalizeRuleIds(input.enabledRuleIds),
    disabledRuleIds: normalizeRuleIds(input.disabledRuleIds),
    includeGenerated: input.includeGenerated === true,
  };
}

export function normalizePerformanceRuleContext(
  input: Partial<PerformanceRuleContext> = {},
): PerformanceRuleContext {
  return createPerformanceRuleContext(input);
}

export function isPerformanceSourcePath(filePath: string): boolean {
  const normalized = normalizePath(filePath);

  if (/(^|\/)(node_modules|dist|build|coverage|\.next)\//i.test(normalized)) {
    return false;
  }

  if (normalized === "package.json" || normalized === "README.md") {
    return true;
  }

  if (/\.(png|jpg|jpeg|gif|svg|webp|ico|lock|css)$/i.test(normalized)) {
    return false;
  }

  return /\.(ts|tsx|js|jsx|md)$/i.test(normalized);
}

export function activeFiles(context: PerformanceRuleContext): FileContext[] {
  return (context.files ?? []).filter((file) => {
    if (file.isIgnored) return false;
    if (file.isGenerated && !context.includeGenerated) return false;
    return isPerformanceSourcePath(pathOf(file));
  });
}

export function createFinding(input: {
  ruleId: string;
  filePath: string;
  source: string;
  token: string;
  title: string;
  message: string;
  recommendation: string;
}): Finding {
  const location = findLocation(input.source, input.token);
  const normalizedPath = normalizePath(input.filePath);
  const key = `${input.ruleId}:${normalizedPath}:${location.line}:${input.title}`;

  const finding: Finding & {
    message: string;
    line: number;
    column: number;
    startLine: number;
    startColumn: number;
    problem: string;
    impactAreas: string[];
    relatedFiles: string[];
    tags: string[];
    fingerprint: string;
    createdAt: string;
  } = {
    id: key,
    ruleId: input.ruleId,
    ruleName: input.title,
    category: PERFORMANCE_TEXT,
    severity: "info",
    confidence: "likely",
    maturity: "stable",
    filePath: normalizedPath,
    line: location.line,
    column: location.column,
    startLine: location.line,
    startColumn: location.column,
    title: input.title,
    message: input.message,
    problem: input.message,
    evidence: [input.message],
    whyItMatters:
      "Performance problems slow down loading, rendering, interaction, and perceived product quality.",
    recommendation: input.recommendation,
    impactAreas: [PERFORMANCE_TEXT, "user-experience", "scalability"],
    relatedFiles: [],
    tags: [PERFORMANCE_TEXT],
    fingerprint: key,
    dedupeKey: key,
    createdAt: "2026-01-01T00:00:00.000Z",
  };

  return finding;
}

export function dedupeFindings(findings: Finding[]): Finding[] {
  return sharedDedupeFindings(findings);
}

export function isClientLike(file: FileContext, source: string): boolean {
  return (
    file.isClientFile === true ||
    /["']use client["']/.test(source) ||
    (/\.(tsx|jsx)$/i.test(pathOf(file)) && file.isServerFile !== true)
  );
}

export function isReactRenderSurface(file: FileContext, source: string): boolean {
  const normalized = normalizePath(pathOf(file));

  if (/\.(tsx|jsx)$/i.test(normalized)) {
    return true;
  }

  if (/\bReact\.createElement\s*\(/.test(source)) {
    return true;
  }

  return false;
}

function findLocation(source: string, token: string): { line: number; column: number } {
  return sharedFindLocation(source, token);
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

function normalizeRootPath(value: string | undefined): string {
  return normalizePath(value ?? "repo");
}

function normalizeRuleIds(values: readonly string[] | undefined): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const value of values ?? []) {
    const trimmed = value.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }

  return result;
}

export function countMatches(source: string, pattern: RegExp): number {
  return sharedCountMatches(source, pattern);
}
