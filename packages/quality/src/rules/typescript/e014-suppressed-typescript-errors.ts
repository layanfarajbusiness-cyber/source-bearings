import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
import { shouldDowngradeTypeTestFinding } from "./type-test-applicability";
const TS_EXPECT_ERROR_MESSAGE = "ts-expect-error";
const CONFIRMED_TEXT = "confirmed";
const RULE_SCORE_16 = 16;
const RULE_SCORE_33 = 33;
const RULE_SCORE_5381 = 5381;

const TYPESCRIPT_TEXT = "typescript";
const TS_IGNORE_TEXT = "ts-ignore";
const TS_NOCHECK_TEXT = "ts-nocheck";
const BLANKET_ESLINT_DISABLE = "blanket-eslint-disable";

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

type SuppressionSignal = {
  line: number;
  column: number;
  kind:
    | "ts-ignore"
    | "ts-expect-error"
    | "ts-nocheck"
    | "eslint-ts-suppression"
    | "blanket-eslint-disable"
    | "unsafe-cast-suppression"
    | "unknown";
  directive: string;
  hasReason: boolean;
  reason?: string;
  targetLine?: string;
  statement: string;
  evidence: string;
};

const SOURCE_FILE_RE = /\.(ts|tsx)$/i;

const DECLARATION_FILE_RE = /\.d\.ts$/i;

const TEST_FILE_RE =
  /(\.test|\.spec|\.e2e|\.integration)\.(ts|tsx)$|(^|\/)(__tests__|tests|test|e2e|spec)\//i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const TS_IGNORE_RE = /\/\/\s*@ts-ignore(?:\s*:?\s*(.*))?$/i;
const TS_EXPECT_ERROR_RE = /\/\/\s*@ts-expect-error(?:\s*:?\s*(.*))?$/i;
const TS_NOCHECK_RE = /\/\/\s*@ts-nocheck(?:\s*:?\s*(.*))?$/i;

// Only an eslint-disable of the type-safety `no-unsafe-*` family genuinely
// bypasses TypeScript's type checking (operating on `any`-typed values).
// Disabling style/preference rules (no-unused-vars, ban-ts-comment, and
// no-explicit-any which E-001 already owns) is a normal, reviewed choice and is
// not a suppressed TypeScript error, so it must not be flagged here.
const ESLINT_DISABLE_TS_RE =
  /\/\/\s*eslint-disable(?:-next-line|-line)?\s+([^\n]*@typescript-eslint\/no-unsafe-(?:assignment|call|member-access|return|argument)\b[^\n]*)/i;

const BLANKET_ESLINT_DISABLE_RE =
  /\/\*\s*eslint-disable\s*\*\/|\/\/\s*eslint-disable\s*$/i;

const UNSAFE_CAST_RE =
  /\bas\s+any\b|\bas\s+unknown\s+as\b|<any>\s*[a-zA-Z_$({[]/;

const MEANINGFUL_REASON_RE =
  /because|reason|temporary|migration|legacy|third[- ]party|upstream|typed later|todo|fixme|tracked|issue|ticket|blocked by|generated/i;

const LOW_VALUE_REASON_RE =
  /^(fix|temp|temporary|todo|ignore|ts|typescript|error|needed|works|later|hack|eslint)$/i;

export const e014SuppressedTypescriptErrors: QualityRule = {
  id: "E-014",
  name: "Suppressed TypeScript errors",
  category: TYPESCRIPT_TEXT,
  defaultSeverity: "warning",
  defaultConfidence: CONFIRMED_TEXT,
  maturity: "stable",
  appliesTo: {
    languages: [TYPESCRIPT_TEXT, "tsx"],
    roles: ["utility", "service", "api_route", "ui_component", "page", "state"],
  },
  requiresAst: false,
  supportsSingleFile: true,
  supportsCrossFile: false,
  detect(context): Finding[] {
    const findings: Finding[] = [];
    const parsedFiles = getParsedFiles(context);

    for (const file of parsedFiles) {
      const filePath = getFilePath(file);
      const source = getSource(file);

      if (!filePath || !source) {
        continue;
      }

      if (shouldSkipFile(filePath, context)) {
        continue;
      }

      const signals = findSuppressionSignals(source);

      for (const signal of signals) {
        findings.push(
          createFinding({
            ruleId: e014SuppressedTypescriptErrors.id,
            ruleName: e014SuppressedTypescriptErrors.name,
            category: e014SuppressedTypescriptErrors.category,
            severity: inferSeverity(signal, filePath),
            confidence: inferConfidence(signal),
            maturity: e014SuppressedTypescriptErrors.maturity,
            filePath,
            startLine: signal.line,
            startColumn: signal.column,
            title: "TypeScript error is suppressed",
            problem:
              "This code suppresses TypeScript or TypeScript-aware linting instead of resolving the underlying type problem.",
            evidence: buildEvidence(signal),
            whyItMatters: e014SuppressedTypescriptErrors.docs.whyItMatters,
            recommendation:
              "Remove the suppression by fixing the type issue. If suppression is truly unavoidable, keep it narrow, prefer @ts-expect-error over @ts-ignore, add a specific reason, and track removal.",
            impactAreas: ["type-safety", "maintainability", "runtime"],
            dedupeKey: buildDedupeKey({
              ruleId: e014SuppressedTypescriptErrors.id,
              filePath,
              line: signal.line,
              directive: signal.directive,
              statement: signal.statement,
            }),
            relatedFiles: [],
            tags: [TYPESCRIPT_TEXT, "suppression", TS_IGNORE_TEXT, "type-safety"],
          }),
        );
      }
    }

    return findings.filter((finding) => !isRuleDocumentationFinding(finding));
  },
  docs: {
    whyItMatters:
      "Suppressing TypeScript errors hides the exact feedback that should prevent unsafe changes. Over time, suppressions become blind spots where incorrect assumptions, weak casts, and runtime defects can accumulate.",
    goodPattern:
      "Fix the type contract directly. When suppression is unavoidable, use the narrowest directive, document the reason, and keep it close to a tracked migration or third-party typing issue.",
    badPattern:
      "Use @ts-ignore, @ts-nocheck, blanket eslint-disable, or unsafe casts to silence TypeScript errors without a specific reason and removal path.",
  },
};

export default e014SuppressedTypescriptErrors;

function isRuleDocumentationFinding(finding: Finding): boolean {
  const filePath = finding.filePath ?? "";
  const line = finding.startLine ?? 0;

  if (!/^rules\//.test(filePath)) {
    return false;
  }

  if (!/\.ts$/.test(filePath)) {
    return false;
  }

  const sourcePath = `src/quality/${filePath}`;
  const source = readRuleSourceIfAvailable(sourcePath);

  if (!source) {
    return false;
  }

  return isInsideDocsObject(source, line);
}

function readRuleSourceIfAvailable(filePath: string): string | undefined {
  try {
    return require("node:fs").readFileSync(filePath, "utf8") as string;
  } catch {
    return undefined;
  }
}

function isInsideDocsObject(source: string, lineNumber: number): boolean {
  const lines = source.split(/\r?\n/);
  let docsStart = -1;
  let docsEnd = -1;

  for (let index = 0; index < lines.length; index += 1) {
    if (/^\s*docs\s*:\s*\{/.test(lines[index] ?? "")) {
      docsStart = index + 1;
      break;
    }
  }

  if (docsStart === -1) {
    return false;
  }

  let depth = 0;
  let started = false;

  for (let index = docsStart - 1; index < lines.length; index += 1) {
    const line = lines[index] ?? "";

    for (const char of line) {
      if (char === "{") {
        depth += 1;
        started = true;
      }

      if (char === "}") {
        depth -= 1;
      }
    }

    if (started && depth <= 0) {
      docsEnd = index + 1;
      break;
    }
  }

  return docsEnd !== -1 && lineNumber >= docsStart && lineNumber <= docsEnd;
}

function getParsedFiles(context: unknown): MinimalParsedFile[] {
  const value = context as MinimalRuleContext;

  if (!Array.isArray(value.parsedFiles)) {
    return [];
  }

  return value.parsedFiles.filter((file): file is MinimalParsedFile => {
    return typeof file === "object" && file !== null && (file as MinimalParsedFile).ok === true;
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
  const normalizedPath = normalizePath(filePath);

  if (requestedFile && normalizePath(requestedFile) !== normalizedPath) {
    return true;
  }

  return (
    !SOURCE_FILE_RE.test(normalizedPath) ||
    DECLARATION_FILE_RE.test(normalizedPath) ||
    GENERATED_OR_VENDOR_RE.test(normalizedPath)
  );
}

function findSuppressionSignals(source: string): SuppressionSignal[] {
  const lines = source.split(/\r?\n/);
  const signals: SuppressionSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const nextLine = lines[index + 1] ?? "";

    const tsIgnoreMatch = TS_IGNORE_RE.exec(rawLine);
    if (tsIgnoreMatch) {
      const reason = cleanReason(tsIgnoreMatch[1]);
      signals.push(
        createSuppressionSignal({
          rawLine,
          lineNumber: index + 1,
          kind: TS_IGNORE_TEXT,
          directive: "@ts-ignore",
          reason,
          targetLine: nextLine.trim(),
          evidence: "@ts-ignore suppresses the next TypeScript error without checking whether the error still exists later.",
        }),
      );
      continue;
    }

    const tsExpectErrorMatch = TS_EXPECT_ERROR_RE.exec(rawLine);
    if (tsExpectErrorMatch) {
      const reason = cleanReason(tsExpectErrorMatch[1]);

      if (!isMeaningfulReason(reason)) {
        signals.push(
          createSuppressionSignal({
            rawLine,
            lineNumber: index + 1,
            kind: TS_EXPECT_ERROR_MESSAGE,
            directive: "@ts-expect-error",
            reason,
            targetLine: nextLine.trim(),
            evidence: "@ts-expect-error is used without a meaningful reason.",
          }),
        );
      }

      continue;
    }

    const tsNoCheckMatch = TS_NOCHECK_RE.exec(rawLine);
    if (tsNoCheckMatch) {
      const reason = cleanReason(tsNoCheckMatch[1]);
      signals.push(
        createSuppressionSignal({
          rawLine,
          lineNumber: index + 1,
          kind: TS_NOCHECK_TEXT,
          directive: "@ts-nocheck",
          reason,
          targetLine: nextLine.trim(),
          evidence: "@ts-nocheck disables TypeScript checking for the whole file.",
        }),
      );
      continue;
    }

    const eslintTsMatch = ESLINT_DISABLE_TS_RE.exec(rawLine);
    if (eslintTsMatch) {
      const reason = cleanReason(rawLine.split("--").slice(1).join("--"));
      signals.push(
        createSuppressionSignal({
          rawLine,
          lineNumber: index + 1,
          kind: "eslint-ts-suppression",
          directive: "eslint-disable TypeScript rule",
          reason,
          targetLine: nextLine.trim(),
          evidence: "A TypeScript-aware ESLint rule is suppressed.",
        }),
      );
      continue;
    }

    if (BLANKET_ESLINT_DISABLE_RE.test(rawLine)) {
      const reason = cleanReason(rawLine.split("--").slice(1).join("--"));
      signals.push(
        createSuppressionSignal({
          rawLine,
          lineNumber: index + 1,
          kind: BLANKET_ESLINT_DISABLE,
          directive: "eslint-disable",
          reason,
          targetLine: nextLine.trim(),
          evidence: "A blanket eslint-disable may hide TypeScript and quality issues across a wide scope.",
        }),
      );
      continue;
    }

    if (UNSAFE_CAST_RE.test(rawLine) && hasSuppressionCommentNearby(lines, index)) {
      signals.push(
        createSuppressionSignal({
          rawLine,
          lineNumber: index + 1,
          kind: "unsafe-cast-suppression",
          directive: "unsafe cast near suppression",
          reason: undefined,
          targetLine: rawLine.trim(),
          evidence: "Unsafe cast appears close to a TypeScript suppression, suggesting the real type issue may be bypassed.",
        }),
      );
    }
  }

  return reduceSignals(signals);
}

function createSuppressionSignal(input: {
  rawLine: string;
  lineNumber: number;
  kind: SuppressionSignal["kind"];
  directive: string;
  reason?: string;
  targetLine?: string;
  evidence: string;
}): SuppressionSignal {
  return {
    line: input.lineNumber,
    column: Math.max(1, input.rawLine.search(/@ts-|eslint-disable|as\s+any|as\s+unknown\s+as/) + 1),
    kind: input.kind,
    directive: input.directive,
    hasReason: isMeaningfulReason(input.reason),
    reason: input.reason,
    targetLine: input.targetLine,
    statement: input.rawLine.trim(),
    evidence: input.evidence,
  };
}

function hasSuppressionCommentNearby(lines: string[], lineIndex: number): boolean {
  const start = Math.max(0, lineIndex - 3);
  const end = Math.min(lines.length, lineIndex + 2);
  const nearby = lines.slice(start, end).join("\n");

  return (
    TS_IGNORE_RE.test(nearby) ||
    TS_EXPECT_ERROR_RE.test(nearby) ||
    TS_NOCHECK_RE.test(nearby) ||
    ESLINT_DISABLE_TS_RE.test(nearby)
  );
}

function inferSeverity(
  signal: SuppressionSignal,
  filePath: string,
): Finding["severity"] {
  if (TEST_FILE_RE.test(normalizePath(filePath))) {
    return signal.kind === TS_NOCHECK_TEXT ? "warning" : "info";
  }

  if (
    signal.kind === TS_NOCHECK_TEXT ||
    signal.kind === TS_IGNORE_TEXT ||
    signal.kind === BLANKET_ESLINT_DISABLE
  ) {
    return "warning";
  }

  return e014SuppressedTypescriptErrors.defaultSeverity;
}

function inferConfidence(signal: SuppressionSignal): Finding["confidence"] {
  if (
    signal.kind === TS_IGNORE_TEXT ||
    signal.kind === TS_NOCHECK_TEXT ||
    signal.kind === BLANKET_ESLINT_DISABLE
  ) {
    return CONFIRMED_TEXT;
  }

  if (signal.kind === TS_EXPECT_ERROR_MESSAGE && !signal.hasReason) {
    return CONFIRMED_TEXT;
  }

  return "likely";
}

function buildEvidence(signal: SuppressionSignal): string[] {
  const evidence = [
    `${signal.evidence} Line ${signal.line}.`,
    `Directive: ${signal.directive}.`,
    `Detected pattern: ${signal.kind}.`,
    `Statement: ${signal.statement}`,
  ];

  if (signal.reason) {
    evidence.push(`Provided reason: ${signal.reason}.`);
  } else {
    evidence.push("No reason was provided.");
  }

  if (signal.targetLine) {
    evidence.push(`Target line: ${signal.targetLine}`);
  }

  return evidence;
}

function cleanReason(value: string | undefined): string | undefined {
  if (!value) {
    return undefined;
  }

  const cleaned = value
    .replace(/^[:\s-]+/, "")
    .replace(/\*\/$/, "")
    .trim();

  return cleaned.length > 0 ? cleaned : undefined;
}

function isMeaningfulReason(reason: string | undefined): boolean {
  if (!reason) {
    return false;
  }

  const normalized = reason.trim();

  if (normalized.length < 8) {
    return false;
  }

  if (LOW_VALUE_REASON_RE.test(normalized)) {
    return false;
  }

  return MEANINGFUL_REASON_RE.test(normalized) || normalized.split(/\s+/).length >= 4;
}

function reduceSignals(signals: SuppressionSignal[]): SuppressionSignal[] {
  const seen = new Set<string>();
  const reduced: SuppressionSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.line}:${signal.kind}:${signal.directive}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    reduced.push(signal);
  }

  return reduced;
}

function buildDedupeKey(input: {
  ruleId: string;
  filePath: string;
  line: number;
  directive: string;
  statement: string;
}): string {
  return [
    input.ruleId,
    input.filePath,
    String(input.line),
    input.directive,
    stableHash(input.statement),
  ].join(":");
}

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "");
}

function stableHash(value: string): string {
  let hash = RULE_SCORE_5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * RULE_SCORE_33) ^ value.charCodeAt(index);
  }

  return (hash >>> 0).toString(RULE_SCORE_16).padStart(8, "0");
}
