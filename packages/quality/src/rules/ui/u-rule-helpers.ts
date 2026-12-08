import type { FileContext } from "../../context/file-context";
import type { Finding } from "../../findings/finding.types";
import type { QualityRule } from "../core/rule.types";
import { normalizePath as sharedNormalizePath } from "../shared/path-utils";
import { findLocation as sharedFindLocation } from "../shared/location-utils";
import { pathOf as sharedPathOf, sourceOf as sharedSourceOf } from "../shared/source-utils";
import { dedupeRuleFindings as sharedDedupeFindings } from "../shared/finding-utils";
import { countMatches as sharedCountMatches } from "../shared/text-match-utils";
import { normalizeRuleIds } from "../shared/rule-selection-utils";

export type UiRuleContext = {
  rootPath?: string;
  files: FileContext[];
  enabledRuleIds?: string[];
  disabledRuleIds?: string[];
  includeGenerated?: boolean;
};

export type UiDetector = {
  id: string;
  name: string;
  detect: (context: UiRuleContext) => Finding[];
};

export type UiQualityRule = QualityRule & {
  run: (context: Partial<UiRuleContext>) => Finding[];
};

export function createUiRule(detector: UiDetector): UiQualityRule {
  return {
    id: detector.id,
    name: detector.name,
    category: "ui",
    defaultSeverity: "warning",
    defaultConfidence: "likely",
    maturity: "stable",
    appliesTo: {
      languages: ["typescript", "javascript"],
      filePatterns: ["**/*.tsx", "**/*.jsx"],
    },
    requiresAst: false,
    supportsSingleFile: true,
    supportsCrossFile: false,
    detect: ((context = {}) =>
      detector.detect(normalizeUiRuleContext(context as Partial<UiRuleContext>))) satisfies QualityRule["detect"],
    run: (context: Partial<UiRuleContext> = {}) =>
      detector.detect(normalizeUiRuleContext(context)),
    docs: {
      whyItMatters:
        "UI issues reduce accessibility, responsiveness, usability, and component maintainability.",
      goodPattern:
        "Use semantic elements, accessible labels, responsive layout, explicit async states, and smaller reusable components.",
      badPattern:
        "Unlabelled controls, missing alt text, clickable divs, hardcoded styling, deep JSX, and async views without loading or error states.",
    },
  };
}

export function createUiRuleContext(input: Partial<UiRuleContext> = {}): UiRuleContext {
  return {
    rootPath: normalizeRootPath(input.rootPath),
    files: input.files ?? [],
    enabledRuleIds: normalizeRuleIds(input.enabledRuleIds),
    disabledRuleIds: normalizeRuleIds(input.disabledRuleIds),
    includeGenerated: input.includeGenerated === true,
  };
}

export function normalizeUiRuleContext(input: Partial<UiRuleContext> = {}): UiRuleContext {
  return createUiRuleContext(input);
}


export function isUiSourcePath(filePath: string): boolean {
  const normalized = normalizePath(filePath);

  if (/(^|\/)(node_modules|dist|build|coverage|\.next)\//i.test(normalized)) {
    return false;
  }

  if (/\.(png|jpg|jpeg|gif|svg|webp|ico|lock|css|json|md)$/i.test(normalized)) {
    return false;
  }

  return /\.(tsx|jsx)$/i.test(normalized);
}

export function activeFiles(context: UiRuleContext): FileContext[] {
  return (context.files ?? []).filter((file) => {
    if (file.isIgnored) return false;
    if (file.isGenerated && !context.includeGenerated) return false;
    return isUiSourcePath(pathOf(file));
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

  return {
    id: key,
    ruleId: input.ruleId,
    ruleName: input.title,
    category: "ui",
    severity: "warning",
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
      "UI quality issues can make the product harder to use, less accessible, and harder to maintain.",
    recommendation: input.recommendation,
    impactAreas: ["accessibility", "usability", "maintainability"],
    relatedFiles: [],
    tags: ["ui", "accessibility"],
    fingerprint: key,
    dedupeKey: key,
    createdAt: "2026-01-01T00:00:00.000Z",
  } as Finding;
}

export function dedupeFindings(findings: Finding[]): Finding[] {
  return sharedDedupeFindings(findings);
}

export function extractTagBlocks(source: string, tag: string): string[] {
  const pattern = new RegExp(`<${tag}\\b[\\s\\S]*?<\\/${tag}>`, "gi");
  return source.match(pattern) ?? [];
}

export function stripTags(value: string): string {
  return value
    .replace(/<svg[\s\S]*?<\/svg>/gi, "")
    .replace(/<[^>]+>/g, "")
    .replace(/\{[\s\S]*?\}/g, "")
    .trim();
}

export function maxJsxDepth(source: string): number {
  const tagPattern = /<\/?([A-Za-z][A-Za-z0-9.:-]*)\b[^>]*\/?>/g;
  const voidTags = new Set(["img", "input", "br", "hr", "meta", "link"]);
  const stack: string[] = [];
  let maxDepth = 0;
  let match: RegExpExecArray | null;

  while ((match = tagPattern.exec(source)) !== null) {
    const full = match[0];
    const tag = match[1];

    if (full.startsWith("</")) {
      const last = stack.lastIndexOf(tag);
      if (last >= 0) stack.splice(last);
      continue;
    }

    if (full.endsWith("/>") || voidTags.has(tag.toLowerCase())) {
      maxDepth = Math.max(maxDepth, stack.length + 1);
      continue;
    }

    stack.push(tag);
    maxDepth = Math.max(maxDepth, stack.length);
  }

  return maxDepth;
}

export function findLocation(source: string, token: string): { line: number; column: number } {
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

export function normalizeRootPath(value: string | undefined): string {
  return normalizePath(value ?? "repo");
}

export function countMatches(source: string, pattern: RegExp): number {
  return sharedCountMatches(source, pattern);
}
