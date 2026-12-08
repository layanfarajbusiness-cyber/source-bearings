import type { FileContext } from "../../context/file-context";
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

const BLOCK_COMMENT_TEXT = "block-comment";
const PACKAGE_JSON_TEXT = "package.json";
const LINE_COMMENT_TEXT = "line-comment";
const SINGLE_QUOTE_TEXT = "single-quote";
const DOUBLE_QUOTE_TEXT = "double-quote";
const TEMPLATE_TEXT = "template";

export type TestingRuleContext = {
  rootPath?: string;
  files: FileContext[];
  enabledRuleIds?: string[];
  disabledRuleIds?: string[];
  includeGenerated?: boolean;
};

export type TestingDetector = {
  id: string;
  name: string;
  detect: (context: TestingRuleContext) => Finding[];
};

export function defineTestingRule(detector: TestingDetector): QualityRule {
  return {
    id: detector.id,
    name: detector.name,
    category: "testing",
    defaultImpact: "low",
    defaultScope: "project",
    defaultSeverity: "info",
    defaultConfidence: "likely",
    maturity: "stable",
    appliesTo: {
      filePatterns: ["**/*.test.ts", "**/*.spec.ts", "**/src/**/*.ts", PACKAGE_JSON_TEXT],
    },
    requiresAst: false,
    supportsSingleFile: true,
    supportsCrossFile: true,
    detect: (context = {}) =>
      detector.detect(normalizeTestingRuleContext(context as Partial<TestingRuleContext>)),
    docs: {
      whyItMatters: "Testing rules protect the project from regressions and false confidence.",
      goodPattern: "Meaningful tests assert behavior, errors, and important route responses.",
      badPattern: "Missing, skipped, placeholder, or assertion-free tests create weak quality signals.",
    },
  };
}

export function createTestingRuleContext(
  input: Partial<TestingRuleContext> = {},
): TestingRuleContext {
  return {
    rootPath: normalizeRootPath(input.rootPath),
    files: input.files ?? [],
    enabledRuleIds: normalizeRuleIds(input.enabledRuleIds),
    disabledRuleIds: normalizeRuleIds(input.disabledRuleIds),
    includeGenerated: input.includeGenerated === true,
  };
}

export function normalizeTestingRuleContext(
  input: Partial<TestingRuleContext> = {},
): TestingRuleContext {
  return createTestingRuleContext(input);
}

export function activeFiles(context: TestingRuleContext): FileContext[] {
  return (context.files ?? []).filter((file) => {
    if (file.isIgnored) return false;
    if (file.isGenerated && !context.includeGenerated) return false;
    return isTestingSourcePath(pathOf(file));
  });
}

export function testFiles(context: TestingRuleContext): FileContext[] {
  return activeFiles(context).filter(isTestFile);
}

export function isTestFile(file: FileContext): boolean {
  return file.isTestFile === true || isTestFilePath(file);
}

export function isTestFilePath(file: FileContext): boolean {
  return /\.(test|spec)\.(ts|tsx|js|jsx)$/i.test(pathOf(file)) || /(^|\/)tests?\//i.test(pathOf(file));
}

export function isProductionSource(file: FileContext): boolean {
  const path = pathOf(file);
  const normalized = normalizePath(path);
  const source = sourceOf(file);

  if (isTestFile(file)) return false;
  if (basename(path) === PACKAGE_JSON_TEXT) return false;
  if (isNodeOrBuildPath(path)) return false;
  if (isLowValueCoveragePath(normalized)) return false;
  if (!/\.(ts|tsx|js|jsx)$/i.test(path)) return false;

  if (!/(^|\/)(src|server\/src)\//i.test(normalized)) return false;

  return hasMeaningfulProductionBehavior(normalized, source);
}

export function hasMatchingTest(sourceFile: FileContext, tests: FileContext[]): boolean {
  const sourcePath = pathOf(sourceFile);
  const stem = basename(sourcePath).replace(/\.(tsx?|jsx?)$/, "");
  const compactSource = sourcePath
    .replace(/^src\//, "")
    .replace(/\.(tsx?|jsx?)$/, "")
    .replace(/\/route$/, "");

  return tests.some((testFile) => {
    const testPath = pathOf(testFile);
    const testSource = sourceOf(testFile);

    return (
      testPath.includes(stem) ||
      testPath.includes(compactSource) ||
      testSource.includes(stem) ||
      testSource.includes(sourcePath.replace(/^src\//, "../src/")) ||
      testSource.includes(sourcePath)
    );
  });
}


export function describeMatchingTestSignals(sourceFile: FileContext): {
  sourcePath: string;
  sourceStem: string;
  compactSourcePath: string;
  expectedNearbyTestPaths: string[];
  importReferenceCandidates: string[];
} {
  const sourcePath = pathOf(sourceFile);
  const sourceStem = basename(sourcePath).replace(/\.(tsx?|jsx?)$/, "");
  const compactSourcePath = sourcePath
    .replace(/^src\//, "")
    .replace(/\.(tsx?|jsx?)$/, "")
    .replace(/\/route$/, "");

  const extension = sourcePath.match(/\.(tsx?|jsx?)$/i)?.[0] ?? ".ts";
  const sourceWithoutExtension = sourcePath.replace(/\.(tsx?|jsx?)$/i, "");

  return {
    sourcePath,
    sourceStem,
    compactSourcePath,
    expectedNearbyTestPaths: [
      `${sourceWithoutExtension}.test${extension}`,
      `${sourceWithoutExtension}.spec${extension}`,
      `${sourceWithoutExtension.replace(/\/([^/]+)$/, "/__tests__/$1")}.test${extension}`,
      `${sourceWithoutExtension.replace(/\/([^/]+)$/, "/__tests__/$1")}.spec${extension}`,
    ],
    importReferenceCandidates: [
      sourcePath,
      sourcePath.replace(/^src\//, "../src/"),
    ],
  };
}

export function hasErrorPathTest(sourceFile: FileContext, tests: FileContext[]): boolean {
  const matching = tests.filter((testFile) => hasMatchingTest(sourceFile, [testFile]));
  return matching.some((testFile) =>
    /toThrow|rejects\.toThrow|throws|invalid|error/i.test(sourceOf(testFile)),
  );
}

export function hasAssertion(source: string): boolean {
  return /\bexpect\s*\(|\bassert\.|\bshould\.|\btoBe\s*\(|\btoEqual\s*\(|\btoThrow\s*\(/.test(source);
}

export function isApiRoutePath(filePath: string): boolean {
  const normalized = normalizePath(filePath);
  return /(^|\/)app\/api\/.*\/route\.(ts|tsx|js|jsx)$/i.test(normalized);
}


function normalizeTestingEvidence(
  evidence: Finding["evidence"] | undefined,
  fallbackMessage: string,
): Finding["evidence"] {
  if (Array.isArray(evidence) && evidence.length > 0) {
    return evidence;
  }

  if (evidence && !Array.isArray(evidence)) {
    return [evidence];
  }

  return [fallbackMessage];
}

export function createFinding(input: {
  ruleId: string;
  title: string;
  message: string;
  recommendation: string;
  filePath: string;
  source?: string;
  token?: string;
  evidence?: Finding["evidence"];
}): Finding {
  const location = findLocation(input.source ?? "", input.token ?? input.title);
  const normalizedFilePath = normalizePath(input.filePath);
  const key = `${input.ruleId}:${normalizedFilePath}:${location.line}:${input.title}`;

  return {
    id: key,
    ruleId: input.ruleId,
    ruleName: input.title,
    category: "testing",
    severity: "info",
    confidence: "confirmed",
    maturity: "stable",
    filePath: normalizedFilePath,
    line: location.line,
    column: location.column,
    startLine: location.line,
    startColumn: location.column,
    title: input.title,
    message: input.message,
    problem: input.message,
    evidence: normalizeTestingEvidence(input.evidence, input.message),
    whyItMatters: "Weak or missing tests allow regressions to reach users without being caught early.",
    recommendation: input.recommendation,
    impactAreas: ["maintainability", "reliability"],
    relatedFiles: [],
    tags: ["testing"],
    fingerprint: key,
    dedupeKey: key,
    createdAt: "2026-01-01T00:00:00.000Z",
  } as Finding;
}

export function dedupeFindings(findings: Finding[]): Finding[] {
  return sharedDedupeFindings(findings);
}

export function isTestingSourcePath(filePath: string): boolean {
  const normalized = normalizePath(filePath);

  if (isNodeOrBuildPath(normalized)) return false;
  if (/\.(png|jpg|jpeg|gif|svg|webp|ico|lock)$/i.test(normalized)) return false;

  return (
    /(^|\/)tests?\//i.test(normalized) ||
    /\.(test|spec)\.(ts|tsx|js|jsx)$/i.test(normalized) ||
    /(^|\/)src\/.+\.(ts|tsx|js|jsx)$/i.test(normalized) ||
    basename(normalized) === PACKAGE_JSON_TEXT ||
    isReadmePath(normalized)
  );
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

export function basename(filePath: string): string {
  return sharedBasename(filePath);
}

export function normalizePath(filePath: string): string {
  return sharedNormalizePath(filePath);
}

export function normalizeRootPath(value: string | undefined): string {
  return normalizePath(value ?? "repo");
}

export function normalizeRuleIds(values: readonly string[] | undefined): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const value of values ?? []) {
    const ruleId = value.trim();
    if (ruleId.length === 0 || seen.has(ruleId)) continue;
    seen.add(ruleId);
    result.push(ruleId);
  }

  return result;
}

export function countMatches(source: string, regex: RegExp): number {
  return sharedCountMatches(source, regex);
}

export function isReadmePath(filePath: string): boolean {
  return /^readme(\.md|\.markdown)?$/i.test(basename(filePath));
}

export function isNodeOrBuildPath(filePath: string): boolean {
  return /(^|\/)(node_modules|dist|build|coverage|\.next)\//i.test(normalizePath(filePath));
}

function isLowValueCoveragePath(filePath: string): boolean {
  return (
    /(^|\/)(fixtures?|__fixtures__|mocks?|__mocks__|stories?|storybook|demos?|examples?|benchmarks?|quality-evaluation)\//i.test(filePath) ||
    /\.(stories|story|test|spec|test-d)\.(ts|tsx|js|jsx|d\.ts)$/i.test(filePath) ||
    /\.d\.ts$/i.test(filePath) ||
    /(^|\/)(types?|contracts?|schemas?)\/[^/]+\.(ts|tsx)$/i.test(filePath)
  );
}

function hasMeaningfulProductionBehavior(filePath: string, source: string): boolean {
  const meaningfulLines = source
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("//"));

  if (meaningfulLines.length === 0) return false;

  const joined = meaningfulLines.join("\n");

  if (isSimpleBarrelLikeSource(filePath, joined)) {
    return false;
  }

  const codeOnlySource = maskCommentsAndStrings(joined);

  if (isConstantsOnlyModule(codeOnlySource)) {
    return false;
  }

  return /\b(export\s+)?(async\s+)?function\b|\bclass\b|=>|\bif\s*\(|\bswitch\s*\(|\btry\s*\{|\bcatch\s*\(|\bthrow\b|\bawait\b|\bfetch\s*\(|\breturn\b|\.(map|filter|reduce|sort)\s*\(|\b(?:parse|validate|normalize|transform|render|run|execute|load|read|write|create|update|delete)[A-Z_a-z0-9]*\s*\(/.test(codeOnlySource);
}

function isSimpleBarrelLikeSource(filePath: string, source: string): boolean {
  if (!/(^|\/)index\.(ts|tsx|js|jsx)$/i.test(filePath)) {
    return false;
  }

  return source
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .every((line) =>
      /^export\s+(\*|\{[^}]*\})\s+from\s+["'][^"']+["'];?$/.test(line) ||
      /^export\s+type\s+\{[^}]*\}\s+from\s+["'][^"']+["'];?$/.test(line),
    );
}

function isConstantsOnlyModule(source: string): boolean {
  const withoutImportsAndTypes = source
    .replace(/^\s*import\s+[\s\S]*?;\s*$/gm, "")
    .replace(/^\s*export\s+type\s+[\s\S]*?;\s*$/gm, "")
    .replace(/^\s*export\s+interface\s+[A-Za-z_$][\w$]*\s*\{[\s\S]*?^\}\s*$/gm, "")
    .trim();

  if (!withoutImportsAndTypes) {
    return true;
  }

  return withoutImportsAndTypes
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .every((line) =>
      /^export\s+const\s+[A-Z0-9_]+\s*=/.test(line) ||
      /^const\s+[A-Z0-9_]+\s*=/.test(line) ||
      /^[}\]),;]+$/.test(line),
    );
}

function maskCommentsAndStrings(source: string): string {
  let output = "";
  let index = 0;
  let state:
    | "code"
    | "line-comment"
    | "block-comment"
    | "single-quote"
    | "double-quote"
    | "template"
    | "regex";
  state = "code";

  while (index < source.length) {
    const char = source[index] ?? "";
    const next = source[index + 1] ?? "";

    if (state === "code") {
      if (char === "/" && next === "/") {
        output += "  ";
        index += 2;
        state = LINE_COMMENT_TEXT;
        continue;
      }

      if (char === "/" && next === "*") {
        output += "  ";
        index += 2;
        state = BLOCK_COMMENT_TEXT;
        continue;
      }

      if (char === "'") {
        output += " ";
        index += 1;
        state = SINGLE_QUOTE_TEXT;
        continue;
      }

      if (char === '"') {
        output += " ";
        index += 1;
        state = DOUBLE_QUOTE_TEXT;
        continue;
      }

      if (char === "`") {
        output += " ";
        index += 1;
        state = TEMPLATE_TEXT;
        continue;
      }

      if (char === "/" && looksLikeRegexStart(source, index)) {
        output += " ";
        index += 1;
        state = "regex";
        continue;
      }

      output += char;
      index += 1;
      continue;
    }

    if (state === LINE_COMMENT_TEXT) {
      output += char === "\n" ? "\n" : " ";
      if (char === "\n") state = "code";
      index += 1;
      continue;
    }

    if (state === BLOCK_COMMENT_TEXT) {
      if (char === "*" && next === "/") {
        output += "  ";
        index += 2;
        state = "code";
        continue;
      }

      output += char === "\n" ? "\n" : " ";
      index += 1;
      continue;
    }

    if (char === "\\" && index + 1 < source.length) {
      output += "  ";
      index += 2;
      continue;
    }

    const end =
      state === SINGLE_QUOTE_TEXT ? "'" :
      state === DOUBLE_QUOTE_TEXT ? '"' :
      state === TEMPLATE_TEXT ? "`" :
      "/";

    if (char === end) {
      output += " ";
      index += 1;
      state = "code";
      continue;
    }

    output += char === "\n" ? "\n" : " ";
    index += 1;
  }

  return output;
}

function looksLikeRegexStart(source: string, index: number): boolean {
  const previous = source.slice(Math.max(0, index - 40), index).trimEnd();
  const previousChar = previous.at(-1) ?? "";

  return (
    previous.length === 0 ||
    "([{=,:;!&|?".includes(previousChar) ||
    /\b(?:return|case|throw|typeof|instanceof|new)$/.test(previous)
  );
}
