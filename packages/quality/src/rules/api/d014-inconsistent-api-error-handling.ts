import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
import { createWave3Finding } from "../shared/wave3-detection-support";
const RETURN_NORMALIZED_ERROR_MESSAGE = "return-normalized-error";
const THROW_ERROR_MESSAGE = "throw-error";
const RULE_SCORE_12 = 12;
const RULE_SCORE_16 = 16;
const RULE_SCORE_20 = 20;
const RULE_SCORE_33 = 33;
const RULE_SCORE_5381 = 5381;

const SWALLOW_ERROR = "swallow-error";
const RETURN_NULL_TEXT = "return-null";

type MinimalParsedFile = {
  ok: boolean;
  filePath?: string;
  path?: string;
  source?: string;
  content?: string;
  language?: string;
  roles?: string[];
};

type MinimalRuleContext = {
  parsedFiles?: ParsedFileResult[] | MinimalParsedFile[];
  options?: {
    filePath?: string;
  };
};

type ErrorHandlingShape =
  | "throw-error"
  | "return-error-object"
  | "return-normalized-error"
  | "return-null"
  | "console-only"
  | "swallow-error"
  | "framework-error-response"
  | "custom-error-class"
  | "unknown";

type ErrorHandlingSignal = {
  filePath: string;
  line: number;
  column: number;
  shape: ErrorHandlingShape;
  statement: string;
  evidence: string;
};

type InconsistentErrorGroup = {
  scope: string;
  shapes: ErrorHandlingShape[];
  signals: ErrorHandlingSignal[];
};

const TEST_PATH_RE =
  /(\.test|\.spec)\.(ts|tsx|js|jsx)$|\/(__tests__|tests)\//i;

const GENERATED_PATH_RE =
  /\/(__generated__|generated)\//i;

const ERROR_HANDLING_PATTERNS: Array<{
  shape: ErrorHandlingShape;
  pattern: RegExp;
  evidence: string;
}> = [
  {
    shape: THROW_ERROR_MESSAGE,
    pattern: /\bthrow\s+new\s+Error\s*\(|\bthrow\s+[a-zA-Z_$][\w$]*\b/,
    evidence: "Throws an error directly.",
  },
  {
    shape: "return-error-object",
    pattern: /\breturn\s+\{[\s\S]*(error|message|reason|cause)\s*:/i,
    evidence: "Returns a plain error/message object.",
  },
  {
    shape: RETURN_NORMALIZED_ERROR_MESSAGE,
    pattern: /\breturn\s+\{[\s\S]*(ok|success)\s*:\s*false[\s\S]*(error|message|reason|cause)\s*:/i,
    evidence: "Returns a normalized error result.",
  },
  {
    shape: RETURN_NULL_TEXT,
    pattern: /\breturn\s+(null|undefined)\b/,
    evidence: "Returns null/undefined on an error-like path.",
  },
  {
    shape: "console-only",
    pattern: /\bcatch\s*\([^)]*\)\s*\{[\s\S]{0,220}\bconsole\.(error|warn|log)\s*\(/i,
    evidence: "Catch block logs the error.",
  },
  {
    shape: SWALLOW_ERROR,
    pattern: /\bcatch\s*\([^)]*\)\s*\{\s*(?:\/\/[^\n]*)?\s*\}/i,
    evidence: "Catch block appears to swallow the error.",
  },
  {
    shape: "framework-error-response",
    pattern: /\b(?:NextResponse|Response)\s*\.\s*json\s*\([^)]*(error|message)[^)]*,\s*\{\s*status\s*:/i,
    evidence: "Returns a framework error response.",
  },
  {
    shape: "custom-error-class",
    pattern: /\bnew\s+[A-Z][A-Za-z0-9_]*(Error|Exception)\s*\(/,
    evidence: "Uses a custom error class.",
  },
];

const API_SCOPE_PATH_RE =
  /\/(api|services|service|repositories|repository|actions|server|data)\//i;

const API_CALL_RE =
  /\bfetch\s*\(|\baxios(?:\.[a-zA-Z]+)?\s*\(|\bprisma\b|\bdb\b|\bsupabase\b|\brepository\b/i;

export const d014InconsistentApiErrorHandling: QualityRule = {
  id: "D-014",
  name: "Inconsistent API error handling",
  category: "api",
  defaultSeverity: "warning",
  defaultConfidence: "likely",
  maturity: "heuristic",
  appliesTo: {
    languages: ["typescript", "javascript", "tsx", "jsx"],
    roles: ["api_route", "route_handler", "service", "repository", "utility"],
  },
  requiresAst: false,
  supportsSingleFile: false,
  supportsCrossFile: true,
  detect(context): Finding[] {
    const findings: Finding[] = [];
    const parsedFiles = getParsedFiles(context);

    const allSignals: ErrorHandlingSignal[] = [];

    for (const file of parsedFiles) {
      const source = getSource(file);
      const filePath = getFilePath(file);

      if (!source || !filePath) {
        continue;
      }

      if (shouldSkipFile(filePath, context)) {
        continue;
      }

      if (!isApiRelevantFile(filePath, source)) {
        continue;
      }

      allSignals.push(...findErrorHandlingSignals(filePath, source));
    }

    const inconsistentGroups = findInconsistentGroups(allSignals);

    for (const group of inconsistentGroups) {
      const firstSignal = group.signals[0];

      if (!firstSignal) {
        continue;
      }

      const finding = createWave3Finding({
          ruleId: d014InconsistentApiErrorHandling.id,
          ruleName: d014InconsistentApiErrorHandling.name,
          category: d014InconsistentApiErrorHandling.category,
          positiveSignals: [
            {
              id: "repeated_across_files",
              evidence: `API error handling shapes differ across ${uniqueSorted(group.signals.map((signal) => signal.filePath)).length} file(s).`,
            },
          ],
          severity: d014InconsistentApiErrorHandling.defaultSeverity,
          confidence: inferConfidence(group),
          maturity: d014InconsistentApiErrorHandling.maturity,
          filePath: firstSignal.filePath,
          startLine: firstSignal.line,
          startColumn: firstSignal.column,
          title: "API error handling is inconsistent",
          problem:
            "API/data-layer error paths appear to use multiple handling styles, such as throwing, returning null, returning plain objects, logging only, or returning normalized error results.",
          evidence: buildEvidence(group),
          whyItMatters: d014InconsistentApiErrorHandling.docs.whyItMatters,
          recommendation:
            "Choose one error-handling contract for API/data boundaries. Prefer a normalized result shape or a single shared error-response helper, then convert all failure paths into that convention.",
          impactAreas: ["maintainability", "testability", "data-integrity", "developer-experience"],
          dedupeKey: buildDedupeKey({
            ruleId: d014InconsistentApiErrorHandling.id,
            scope: group.scope,
            shapes: group.shapes,
          }),
          relatedFiles: uniqueSorted(group.signals.map((signal) => signal.filePath)).filter(
            (filePath) => filePath !== firstSignal.filePath,
          ),
          tags: ["api", "error-handling", "inconsistent-contract", "cross-file"],
        });

      if (finding) findings.push(finding);
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "If API errors are handled differently across routes and services, callers must guess whether a failure is thrown, returned, logged, converted to null, or wrapped in an object. That increases defensive code and makes error paths harder to test.",
    goodPattern:
      "Use one error boundary convention, such as a shared { ok: false, error } result or a shared error response helper.",
    badPattern:
      "Some API paths throw errors, others return null, others log and continue, and others return different error object shapes.",
  },
};

export default d014InconsistentApiErrorHandling;

function getParsedFiles(context: unknown): MinimalParsedFile[] {
  const value = context as MinimalRuleContext;

  if (!Array.isArray(value.parsedFiles)) {
    return [];
  }

  return value.parsedFiles.filter((file): file is MinimalParsedFile => {
    if (typeof file !== "object" || file === null) {
      return false;
    }

    return (file as MinimalParsedFile).ok === true;
  });
}

function getSource(file: MinimalParsedFile): string | undefined {
  if (typeof file.source === "string") {
    return file.source;
  }

  if (typeof file.content === "string") {
    return file.content;
  }

  return undefined;
}

function getFilePath(file: MinimalParsedFile): string | undefined {
  if (typeof file.filePath === "string") {
    return file.filePath;
  }

  if (typeof file.path === "string") {
    return file.path;
  }

  return undefined;
}

function shouldSkipFile(filePath: string, context: unknown): boolean {
  const value = context as MinimalRuleContext;
  const requestedFile = value.options?.filePath;

  if (requestedFile && requestedFile !== filePath) {
    return true;
  }

  const normalizedPath = filePath.replace(/\\/g, "/");

  return (
    TEST_PATH_RE.test(normalizedPath) ||
    GENERATED_PATH_RE.test(normalizedPath) ||
    normalizedPath.endsWith(".d.ts")
  );
}

function isApiRelevantFile(filePath: string, source: string): boolean {
  const normalizedPath = filePath.replace(/\\/g, "/");

  return API_SCOPE_PATH_RE.test(normalizedPath) || API_CALL_RE.test(source);
}

function findErrorHandlingSignals(
  filePath: string,
  source: string,
): ErrorHandlingSignal[] {
  const lines = source.split(/\r?\n/);
  const signals: ErrorHandlingSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);
    const statement = collectStatement(lines, index);

    for (const pattern of ERROR_HANDLING_PATTERNS) {
      const matchIndex = statement.search(pattern.pattern);

      if (matchIndex === -1) {
        continue;
      }

      signals.push({
        filePath,
        line: index + 1,
        column: Math.max(1, rawLine.search(/\S/) + 1),
        shape: pattern.shape,
        statement,
        evidence: pattern.evidence,
      });
    }
  }

  return reduceSignals(signals);
}

function findInconsistentGroups(
  signals: ErrorHandlingSignal[],
): InconsistentErrorGroup[] {
  const byScope = new Map<string, ErrorHandlingSignal[]>();

  for (const signal of signals) {
    const scope = scopeFromFilePath(signal.filePath);
    const existing = byScope.get(scope) ?? [];
    existing.push(signal);
    byScope.set(scope, existing);
  }

  return [...byScope.entries()]
    .map(([scope, scopeSignals]) => ({
      scope,
      signals: scopeSignals,
      shapes: uniqueShapes(scopeSignals),
    }))
    .filter((group) => {
      const uniqueFileCount = new Set(group.signals.map((signal) => signal.filePath)).size;

      if (group.shapes.length >= 3 && group.signals.length >= 4) {
        return true;
      }

      if (group.shapes.length >= 2 && uniqueFileCount >= 3) {
        return true;
      }

      if (
        group.shapes.includes(SWALLOW_ERROR) &&
        group.shapes.some((shape) => shape !== SWALLOW_ERROR) &&
        uniqueFileCount >= 2
      ) {
        return true;
      }

      if (
        group.shapes.includes(RETURN_NULL_TEXT) &&
        group.shapes.includes(RETURN_NORMALIZED_ERROR_MESSAGE)
      ) {
        return true;
      }

      return false;
    })
    .sort((left, right) => {
      if (right.shapes.length !== left.shapes.length) {
        return right.shapes.length - left.shapes.length;
      }

      return right.signals.length - left.signals.length;
    })
    .slice(0, RULE_SCORE_20);
}

function scopeFromFilePath(filePath: string): string {
  const normalizedPath = filePath.replace(/\\/g, "/");
  const parts = normalizedPath.split("/").filter(Boolean);

  const apiIndex = parts.findIndex((part) =>
    ["api", "services", "service", "repositories", "repository", "actions", "server", "data"].includes(
      part.toLowerCase(),
    ),
  );

  if (apiIndex === -1) {
    return "api-boundaries";
  }

  const scopeParts = parts.slice(0, Math.min(parts.length, apiIndex + 2));

  return scopeParts.join("/") || "api-boundaries";
}

function uniqueShapes(signals: ErrorHandlingSignal[]): ErrorHandlingShape[] {
  return [...new Set(signals.map((signal) => signal.shape))]
    .filter((shape) => shape !== "unknown")
    .sort((left, right) => left.localeCompare(right));
}

function inferConfidence(group: InconsistentErrorGroup): Finding["confidence"] {
  const uniqueFileCount = new Set(group.signals.map((signal) => signal.filePath)).size;

  if (
    group.shapes.includes(SWALLOW_ERROR) ||
    (group.shapes.includes(RETURN_NULL_TEXT) && group.shapes.includes(THROW_ERROR_MESSAGE))
  ) {
    return "confirmed";
  }

  if (group.shapes.length >= 3 || uniqueFileCount >= 4) {
    return "likely";
  }

  return "possible";
}

function buildEvidence(group: InconsistentErrorGroup): string[] {
  const uniqueFiles = uniqueSorted(group.signals.map((signal) => signal.filePath));

  const evidence = [
    `Scope "${group.scope}" uses ${group.shapes.length} error-handling shape(s): ${group.shapes.join(", ")}.`,
  ];

  for (const signal of group.signals.slice(0, 10)) {
    evidence.push(
      `${signal.filePath}:${signal.line} - ${signal.evidence} (${signal.shape}).`,
    );
  }

  if (uniqueFiles.length > 10) {
    evidence.push(`... ${uniqueFiles.length - 10} more file(s) with related error-handling signals.`);
  }

  return evidence;
}

function reduceSignals(signals: ErrorHandlingSignal[]): ErrorHandlingSignal[] {
  const seen = new Set<string>();
  const reduced: ErrorHandlingSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.filePath}:${signal.line}:${signal.shape}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    reduced.push(signal);
  }

  return reduced;
}

function collectStatement(lines: string[], startIndex: number): string {
  const collected: string[] = [];

  for (
    let index = startIndex;
    index < Math.min(lines.length, startIndex + RULE_SCORE_12);
    index += 1
  ) {
    const line = lines[index] ?? "";
    collected.push(line);

    if (
      line.includes(";") ||
      line.includes("});") ||
      line.includes("})") ||
      line.trim() === "}"
    ) {
      break;
    }
  }

  return collected.join("\n");
}

function buildDedupeKey(input: {
  ruleId: string;
  scope: string;
  shapes: ErrorHandlingShape[];
}): string {
  return [
    input.ruleId,
    input.scope,
    stableHash(input.shapes.join("|")),
  ].join(":");
}

function stripLineComment(line: string): string {
  const commentIndex = line.indexOf("//");

  if (commentIndex === -1) {
    return line;
  }

  return line.slice(0, commentIndex);
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))].sort((left, right) =>
    left.localeCompare(right),
  );
}

function stableHash(value: string): string {
  let hash = RULE_SCORE_5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * RULE_SCORE_33) ^ value.charCodeAt(index);
  }

  return (hash >>> 0).toString(RULE_SCORE_16).padStart(8, "0");
}
