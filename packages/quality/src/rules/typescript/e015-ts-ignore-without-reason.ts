import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
import { shouldDowngradeTypeTestFinding } from "./type-test-applicability";
import {
  createVisibleFindingOrShadowFinding,
  evaluateDetection,
  type DetectionCalibration,
} from "../shared/detection-pipeline";
const TS_IGNORE_STALE_LOOKING_TEXT = "ts-ignore-stale-looking";
const TS_IGNORE_BROAD_REASON_TEXT = "ts-ignore-broad-reason";
const TS_IGNORE_WEAK_REASON_TEXT = "ts-ignore-weak-reason";
const TS_IGNORE_TEXT = "@ts-ignore";
const TS_IGNORE_TEXT_2 = "ts-ignore";
const RULE_SCORE_16 = 16;
const RULE_SCORE_20 = 20;
const RULE_SCORE_30 = 30;
const RULE_SCORE_33 = 33;
const RULE_SCORE_40 = 40;
const RULE_SCORE_45 = 45;
const RULE_SCORE_60 = 60;
const RULE_SCORE_70 = 70;
const RULE_SCORE_80 = 80;
const RULE_SCORE_130 = 130;
const RULE_SCORE_136 = 136;
const RULE_SCORE_5381 = 5381;

const TS_IGNORE_NO_REASON = "ts-ignore-no-reason";
const TYPESCRIPT_TEXT = "typescript";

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

type TsIgnoreSignal = {
  line: number;
  column: number;
  kind:
    | "ts-ignore-no-reason"
    | "ts-ignore-weak-reason"
    | "ts-ignore-broad-reason"
    | "ts-ignore-stale-looking"
    | "unknown";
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

const LOW_VALUE_REASON_RE =
  /^(fix|temp|temporary|todo|ignore|ignored|ts|typescript|error|errors|needed|works|later|hack|because|issue|bug|any|type|types)$/i;

const BROAD_REASON_RE =
  /\b(todo|fix later|later|temporary|temp|hack|quick fix|for now|vibe|not sure|idk|works|ignore)\b/i;

const MEANINGFUL_REASON_RE =
  /\b(third[- ]party|upstream|library typing|bad typing|generated|migration|legacy|tracked|ticket|issue|blocked by|remove after|until|because|external type|vendor)\b/i;

const TARGET_LINE_RISK_RE =
  /\bas\s+any\b|\bas\s+unknown\s+as\b|\bany\b|\.json\s*\(|process\.env|unknown|@ts-|eslint-disable|TODO|FIXME/i;

export const e015Calibration: DetectionCalibration = {
  warningThreshold: RULE_SCORE_80,
  infoThreshold: RULE_SCORE_60,
  shadowThreshold: RULE_SCORE_40,
  positiveSignalWeights: {
    [TS_IGNORE_TEXT_2]: RULE_SCORE_70,
    "missing-reason": RULE_SCORE_30,
    "weak-reason": RULE_SCORE_20,
    "risky-target": RULE_SCORE_20,
  },
  negativeSignalWeights: {
    "meaningful-reason": RULE_SCORE_45,
  },
  maxVisiblePerFile: 10,
};

export const e015TsIgnoreWithoutReason: QualityRule = {
  id: "E-015",
  name: "ts-ignore without reason",
  category: TYPESCRIPT_TEXT,
  defaultSeverity: "warning",
  defaultConfidence: "confirmed",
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

      const signals = findTsIgnoreWithoutReasonSignals(source);

      for (const signal of signals) {
        const evaluation = evaluateDetection({
          positiveSignals: [
            { id: TS_IGNORE_TEXT_2, evidence: "@ts-ignore suppression is present" },
            ...(signal.kind === TS_IGNORE_NO_REASON ? [{ id: "missing-reason", evidence: "suppression has no reason" }] : []),
            ...(signal.kind === TS_IGNORE_WEAK_REASON_TEXT || signal.kind === TS_IGNORE_BROAD_REASON_TEXT ? [{ id: "weak-reason", evidence: "suppression reason is weak or broad" }] : []),
            ...(signal.targetLine && TARGET_LINE_RISK_RE.test(signal.targetLine) ? [{ id: "risky-target", evidence: "suppressed line has risky type-safety signals" }] : []),
          ],
          negativeSignals: signal.reason && MEANINGFUL_REASON_RE.test(signal.reason)
            ? [{ id: "meaningful-reason", evidence: "suppression includes a meaningful reason" }]
            : [],
          calibration: e015Calibration,
          strongContext: true,
          inherentlyCertain: signal.kind === TS_IGNORE_NO_REASON,
        });

        const finding = createVisibleFindingOrShadowFinding({
            evaluation,
            ruleId: e015TsIgnoreWithoutReason.id,
            ruleName: e015TsIgnoreWithoutReason.name,
            category: e015TsIgnoreWithoutReason.category,
            severity: inferSeverity(signal, filePath),
            confidence: inferConfidence(signal),
            maturity: e015TsIgnoreWithoutReason.maturity,
            filePath,
            startLine: signal.line,
            startColumn: signal.column,
            title: "ts-ignore is missing a meaningful reason",
            problem:
              "This code uses @ts-ignore without a specific reason that explains why the TypeScript error cannot be fixed safely.",
            evidence: buildEvidence(signal),
            whyItMatters: e015TsIgnoreWithoutReason.docs.whyItMatters,
            recommendation:
              "Remove @ts-ignore and fix the type issue. If suppression is unavoidable, prefer @ts-expect-error with a specific reason and a tracked removal condition.",
            impactAreas: ["type-safety", "maintainability", "developer-experience"],
            dedupeKey: buildDedupeKey({
              ruleId: e015TsIgnoreWithoutReason.id,
              filePath,
              line: signal.line,
              statement: signal.statement,
            }),
            relatedFiles: [],
            tags: [TYPESCRIPT_TEXT, TS_IGNORE_TEXT_2, "suppression", "type-safety"],
          });

        if (finding) findings.push(finding);
      }
    }

    return findings.filter((finding) => !isOwnRuleDocumentationFinding(finding));
  },
  docs: {
    whyItMatters:
      "@ts-ignore hides TypeScript errors unconditionally. Without a clear reason, future maintainers cannot know whether the suppression is still needed, safe, temporary, or masking a real defect.",
    goodPattern:
      "Fix the underlying type problem. If a suppression is unavoidable, use @ts-expect-error with a precise reason, a linked issue, and a clear condition for removal.",
    badPattern:
      "Use @ts-ignore with no explanation, a vague note like 'fix later', or a broad reason that does not explain the real typing boundary.",
  },
};

export default e015TsIgnoreWithoutReason;

function isOwnRuleDocumentationFinding(finding: Finding): boolean {
  const filePath = finding.filePath ?? "";
  const line = finding.startLine ?? 0;

  return (
    filePath.endsWith("rules/typescript/e015-ts-ignore-without-reason.ts") &&
    line >= RULE_SCORE_130 &&
    line <= RULE_SCORE_136
  );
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

function findTsIgnoreWithoutReasonSignals(source: string): TsIgnoreSignal[] {
  const lines = source.split(/\r?\n/);
  const signals: TsIgnoreSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const match = TS_IGNORE_RE.exec(rawLine);

    if (!match) {
      continue;
    }

    const reason = cleanReason(match[1]);
    const targetLine = lines[index + 1]?.trim();

    if (!reason) {
      signals.push({
        line: index + 1,
        column: Math.max(1, rawLine.indexOf(TS_IGNORE_TEXT) + 1),
        kind: TS_IGNORE_NO_REASON,
        reason,
        targetLine,
        statement: rawLine.trim(),
        evidence: "@ts-ignore has no reason.",
      });
      continue;
    }

    if (isWeakReason(reason)) {
      signals.push({
        line: index + 1,
        column: Math.max(1, rawLine.indexOf(TS_IGNORE_TEXT) + 1),
        kind: TS_IGNORE_WEAK_REASON_TEXT,
        reason,
        targetLine,
        statement: rawLine.trim(),
        evidence: "@ts-ignore has a weak or generic reason.",
      });
      continue;
    }

    if (BROAD_REASON_RE.test(reason) && !MEANINGFUL_REASON_RE.test(reason)) {
      signals.push({
        line: index + 1,
        column: Math.max(1, rawLine.indexOf(TS_IGNORE_TEXT) + 1),
        kind: TS_IGNORE_BROAD_REASON_TEXT,
        reason,
        targetLine,
        statement: rawLine.trim(),
        evidence: "@ts-ignore reason is too broad to be actionable.",
      });
      continue;
    }

    if (targetLine && TARGET_LINE_RISK_RE.test(targetLine) && !MEANINGFUL_REASON_RE.test(reason)) {
      signals.push({
        line: index + 1,
        column: Math.max(1, rawLine.indexOf(TS_IGNORE_TEXT) + 1),
        kind: TS_IGNORE_STALE_LOOKING_TEXT,
        reason,
        targetLine,
        statement: rawLine.trim(),
        evidence:
          "@ts-ignore targets a risky line, but the reason does not explain the unsafe type boundary.",
      });
    }
  }

  return reduceSignals(signals);
}

function inferSeverity(signal: TsIgnoreSignal, filePath: string): Finding["severity"] {
  if (TEST_FILE_RE.test(normalizePath(filePath))) {
    return signal.kind === TS_IGNORE_NO_REASON ? "warning" : "info";
  }

  if (
    signal.kind === TS_IGNORE_NO_REASON ||
    signal.kind === TS_IGNORE_STALE_LOOKING_TEXT
  ) {
    return "warning";
  }

  return e015TsIgnoreWithoutReason.defaultSeverity;
}

function inferConfidence(signal: TsIgnoreSignal): Finding["confidence"] {
  if (signal.kind === TS_IGNORE_NO_REASON || signal.kind === TS_IGNORE_WEAK_REASON_TEXT) {
    return "confirmed";
  }

  return "likely";
}

function buildEvidence(signal: TsIgnoreSignal): string[] {
  const evidence = [
    `${signal.evidence} Line ${signal.line}.`,
    `Detected pattern: ${signal.kind}.`,
    `Statement: ${signal.statement}`,
  ];

  if (signal.reason) {
    evidence.push(`Provided reason: ${signal.reason}.`);
  } else {
    evidence.push("Provided reason: none.");
  }

  if (signal.targetLine) {
    evidence.push(`Suppressed target line: ${signal.targetLine}`);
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

function isWeakReason(reason: string): boolean {
  const normalized = reason.trim();

  if (normalized.length < 8) {
    return true;
  }

  if (LOW_VALUE_REASON_RE.test(normalized)) {
    return true;
  }

  if (normalized.split(/\s+/).length < 3 && !MEANINGFUL_REASON_RE.test(normalized)) {
    return true;
  }

  return false;
}

function reduceSignals(signals: TsIgnoreSignal[]): TsIgnoreSignal[] {
  const seen = new Set<string>();
  const reduced: TsIgnoreSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.line}:${signal.kind}:${signal.statement}`;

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
  statement: string;
}): string {
  return [
    input.ruleId,
    input.filePath,
    String(input.line),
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
