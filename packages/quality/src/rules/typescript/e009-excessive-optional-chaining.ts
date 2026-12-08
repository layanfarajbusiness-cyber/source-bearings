import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
import {
  createVisibleFindingOrShadowFinding,
  evaluateDetection,
  type DetectionCalibration,
  type DetectionSignal,
} from "../shared/detection-pipeline";
const RULE_SCORE_16 = 16;
const RULE_SCORE_20 = 20;
const RULE_SCORE_22 = 22;
const RULE_SCORE_24 = 24;
const RULE_SCORE_26 = 26;
const RULE_SCORE_32 = 32;
const RULE_SCORE_33 = 33;
const RULE_SCORE_42 = 42;
const RULE_SCORE_50 = 50;
const RULE_SCORE_62 = 62;
const RULE_SCORE_84 = 84;
const RULE_SCORE_180 = 180;
const RULE_SCORE_5381 = 5381;

const TYPESCRIPT_TEXT = "typescript";
const FALLBACK_MASK = "fallback-mask";
const MANY_CHAINS_FUNCTION = "many-chains-function";
const DEEP_CHAIN_TEXT = "deep-chain";
const MANY_CHAINS_LINE = "many-chains-line";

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

type OptionalChainSignal = {
  line: number;
  column: number;
  kind:
    | "deep-chain"
    | "many-chains-line"
    | "many-chains-function"
    | "optional-call-chain"
    | "fallback-mask"
    | "unknown";
  chainCount: number;
  statement: string;
  evidence: string;
};

type FunctionBlock = {
  name: string;
  startLine: number;
  endLine: number;
  source: string;
};

const SOURCE_FILE_RE = /\.(ts|tsx)$/i;

const DECLARATION_FILE_RE = /\.d\.ts$/i;

const TEST_FILE_RE =
  /(\.test|\.spec|\.e2e|\.integration)\.(ts|tsx)$|(^|\/)(__tests__|tests|test|e2e|spec)\//i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const OPTIONAL_CHAIN_RE = /\?\./g;

const OPTIONAL_CALL_RE = /\?\.\s*\(/;

const FALLBACK_MASK_RE =
  /\?\.[^;\n]+(?:\?\?|&&|\|\|)\s*(?:["'`]\s*["'`]|0|false|null|\[\]|\{\})/;

const FUNCTION_DECLARATION_RE =
  /^\s*(?:export\s+)?(?:async\s+)?function\s+([a-zA-Z_$][\w$]*)\s*\(|^\s*(?:export\s+)?(?:const|let|var)\s+([a-zA-Z_$][\w$]*)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>|^\s*(?:export\s+)?(?:const|let|var)\s+([A-Z][A-Za-z0-9_]*)\s*=\s*(?:memo\s*\()?[\s\S]*=>/;

const SAFE_OPTIONAL_CHAIN_CONTEXT_RE =
  /\b(logger|log|console|debug|trace|analytics|telemetry)\b|\/\/\s*optional-ok|\/\/\s*nullable-boundary-ok/i;

const COMMENT_ONLY_RE = /^\s*(\/\/|\/\*|\*)/;

const VALIDATION_OR_NARROWING_RE =
  /\b(safeParse|parse|validate|assert|invariant|typeof|Array\.isArray|if\s*\([^)]*==\s*null|if\s*\([^)]*!)/i;

const UI_OPTIONAL_RENDER_RE =
  /(<[^>]+>|return\s*\(|className|children|props|aria-|data-testid)/i;

export const e009Calibration: DetectionCalibration = {
  warningThreshold: RULE_SCORE_84,
  infoThreshold: RULE_SCORE_62,
  shadowThreshold: RULE_SCORE_42,
  positiveSignalWeights: {
    optional_chain_signal: RULE_SCORE_20,
    deep_optional_chain: RULE_SCORE_24,
    repeated_optional_chain: RULE_SCORE_24,
    fallback_masks_contract: RULE_SCORE_22,
    api_data_result_path: RULE_SCORE_20,
  },
  negativeSignalWeights: {
    optional_ui_rendering: RULE_SCORE_26,
    validated_or_narrowed_path: RULE_SCORE_32,
    test_or_generated: RULE_SCORE_50,
    safe_optional_comment: RULE_SCORE_50,
  },
  maxVisiblePerFile: 2,
};

export const e009ExcessiveOptionalChaining: QualityRule = {
  id: "E-009",
  name: "Excessive optional chaining",
  category: TYPESCRIPT_TEXT,
  defaultSeverity: "info",
  defaultConfidence: "possible",
  maturity: "heuristic",
  appliesTo: {
    languages: [TYPESCRIPT_TEXT, "tsx"],
    roles: ["utility", "service", "ui_component", "page", "state"],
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

      const signals = findOptionalChainSignals(source);

      for (const signal of signals) {
        const evaluation = evaluateDetection({
          positiveSignals: collectPositiveSignals(signal, source),
          negativeSignals: collectNegativeSignals(signal, source, filePath),
          calibration: e009Calibration,
          strongContext: signal.chainCount >= 5 || signal.kind === FALLBACK_MASK || signal.kind === MANY_CHAINS_FUNCTION,
          baseScore: 8,
        });
        const finding = createVisibleFindingOrShadowFinding({
            evaluation,
            ruleId: e009ExcessiveOptionalChaining.id,
            ruleName: e009ExcessiveOptionalChaining.name,
            category: e009ExcessiveOptionalChaining.category,
            severity: inferSeverity(signal, filePath),
            confidence: inferConfidence(signal),
            maturity: e009ExcessiveOptionalChaining.maturity,
            filePath,
            startLine: signal.line,
            startColumn: signal.column,
            title: "Optional chaining may be masking an unclear data contract",
            problem:
              "This code uses optional chaining heavily, which may hide missing required data, weak response typing, or unclear nullable boundaries.",
            evidence: buildEvidence(signal),
            whyItMatters: e009ExcessiveOptionalChaining.docs.whyItMatters,
            recommendation:
              "Clarify which values are truly optional. Validate external data at the boundary, use explicit nullable types, return early for missing required data, and avoid chaining through required domain fields.",
            impactAreas: ["type-safety", "maintainability", "runtime"],
            dedupeKey: buildDedupeKey({
              ruleId: e009ExcessiveOptionalChaining.id,
              line: signal.line,
              column: signal.column,
              kind: signal.kind,
              statement: signal.statement,
              filePath,
            }),
            relatedFiles: [],
            tags: [TYPESCRIPT_TEXT, "optional-chaining", "null-safety", "data-contract"],
          });

        if (finding) findings.push(finding);
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Optional chaining is useful at real nullable boundaries, but excessive use often means the code does not know which data is required. This can silently turn broken data into empty UI, missing calculations, or skipped behavior.",
    goodPattern:
      "Use optional chaining only where the value is genuinely optional, and validate or narrow external data before it enters the core domain or UI rendering path.",
    badPattern:
      "Chain through several required fields such as user?.profile?.account?.plan?.name, or combine optional chains with default fallbacks that hide broken data contracts.",
  },
};

export default e009ExcessiveOptionalChaining;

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

function findOptionalChainSignals(source: string): OptionalChainSignal[] {
  const lines = source.split(/\r?\n/);
  const signals: OptionalChainSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);

    if (!line.trim() || COMMENT_ONLY_RE.test(rawLine)) {
      continue;
    }

    if (SAFE_OPTIONAL_CHAIN_CONTEXT_RE.test(rawLine)) {
      continue;
    }

    const chainCount = countOptionalChains(line);

    if (chainCount === 0) {
      continue;
    }

    const statement = collectStatement(lines, index);

    if (chainCount >= 4) {
      signals.push({
        line: index + 1,
        column: Math.max(1, rawLine.indexOf("?.") + 1),
        kind: DEEP_CHAIN_TEXT,
        chainCount,
        statement,
        evidence: `Line contains ${chainCount} optional chaining operator(s), suggesting a deeply nullable data contract.`,
      });
    }

    if (chainCount >= 5) {
      signals.push({
        line: index + 1,
        column: Math.max(1, rawLine.indexOf("?.") + 1),
        kind: MANY_CHAINS_LINE,
        chainCount,
        statement,
        evidence: `Line contains ${chainCount} optional chaining operator(s).`,
      });
    }

    if (OPTIONAL_CALL_RE.test(line) && chainCount >= 2) {
      signals.push({
        line: index + 1,
        column: Math.max(1, rawLine.indexOf("?.") + 1),
        kind: "optional-call-chain",
        chainCount,
        statement,
        evidence:
          "Optional chaining is used through a callable boundary, which may hide missing behavior or missing dependency wiring.",
      });
    }

    if (FALLBACK_MASK_RE.test(statement)) {
      signals.push({
        line: index + 1,
        column: Math.max(1, rawLine.indexOf("?.") + 1),
        kind: FALLBACK_MASK,
        chainCount,
        statement,
        evidence:
          "Optional chaining is combined with a default fallback, which may hide broken or incomplete runtime data.",
      });
    }
  }

  const functionBlocks = findFunctionBlocks(source);

  for (const block of functionBlocks) {
    const chainCount = countOptionalChains(block.source);

    if (chainCount < 8) {
      continue;
    }

    const firstChainLine = findFirstOptionalChainLine(block);

    signals.push({
      line: firstChainLine,
      column: 1,
      kind: MANY_CHAINS_FUNCTION,
      chainCount,
      statement: `Function/block "${block.name}" contains ${chainCount} optional chaining operator(s).`,
      evidence: `Function/block "${block.name}" uses optional chaining ${chainCount} time(s).`,
    });
  }

  return reduceSignals(signals);
}

function findFunctionBlocks(source: string): FunctionBlock[] {
  const lines = source.split(/\r?\n/);
  const blocks: FunctionBlock[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const match = FUNCTION_DECLARATION_RE.exec(line);
    const name = match?.[1] ?? match?.[2] ?? match?.[3];

    if (!name) {
      continue;
    }

    const endIndex = findBlockEndLine(lines, index);

    blocks.push({
      name,
      startLine: index + 1,
      endLine: endIndex + 1,
      source: lines.slice(index, endIndex + 1).join("\n"),
    });

    index = endIndex;
  }

  return blocks;
}

function findFirstOptionalChainLine(block: FunctionBlock): number {
  const lines = block.source.split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index]?.includes("?.")) {
      return block.startLine + index;
    }
  }

  return block.startLine;
}

function countOptionalChains(source: string): number {
  return [...source.matchAll(new RegExp(OPTIONAL_CHAIN_RE, "g"))].length;
}

function inferSeverity(
  signal: OptionalChainSignal,
  filePath: string,
): Finding["severity"] {
  if (TEST_FILE_RE.test(normalizePath(filePath))) {
    return "info";
  }

  if (
    signal.kind === DEEP_CHAIN_TEXT ||
    signal.kind === FALLBACK_MASK ||
    signal.chainCount >= 8
  ) {
    return "warning";
  }

  return e009ExcessiveOptionalChaining.defaultSeverity;
}

function inferConfidence(signal: OptionalChainSignal): Finding["confidence"] {
  if (
    signal.kind === MANY_CHAINS_LINE ||
    signal.kind === MANY_CHAINS_FUNCTION ||
    signal.chainCount >= 5
  ) {
    return "confirmed";
  }

  return "likely";
}

function buildEvidence(signal: OptionalChainSignal): string[] {
  return [
    `${signal.evidence} Line ${signal.line}.`,
    `Optional chaining count: ${signal.chainCount}.`,
    `Detected pattern: ${signal.kind}.`,
    `Statement: ${signal.statement}`,
  ];
}

function collectPositiveSignals(signal: OptionalChainSignal, source: string): DetectionSignal[] {
  const signals: DetectionSignal[] = [
    { id: "optional_chain_signal", evidence: signal.evidence },
  ];

  if (signal.kind === DEEP_CHAIN_TEXT || signal.chainCount >= 4) {
    signals.push({ id: "deep_optional_chain", evidence: `Optional chain count is ${signal.chainCount}.` });
  }
  if (signal.kind === MANY_CHAINS_LINE || signal.kind === MANY_CHAINS_FUNCTION) {
    signals.push({ id: "repeated_optional_chain", evidence: "Optional chaining repeats in the same line/function." });
  }
  if (signal.kind === FALLBACK_MASK) {
    signals.push({ id: "fallback_masks_contract", evidence: "Optional chaining is paired with a fallback value." });
  }
  if (/\b(api|response|result|payload|data|dto|request)\b/i.test(source)) {
    signals.push({ id: "api_data_result_path", evidence: "Optional chaining appears in API/data-result context." });
  }

  return signals;
}

function collectNegativeSignals(
  signal: OptionalChainSignal,
  source: string,
  filePath: string,
): DetectionSignal[] {
  const signals: DetectionSignal[] = [];
  const normalizedPath = normalizePath(filePath);

  if (TEST_FILE_RE.test(normalizedPath) || GENERATED_OR_VENDOR_RE.test(normalizedPath)) {
    signals.push({ id: "test_or_generated", evidence: "Test/generated files are downgraded." });
  }
  if (SAFE_OPTIONAL_CHAIN_CONTEXT_RE.test(signal.statement)) {
    signals.push({ id: "safe_optional_comment", evidence: "Local comment or logging context marks optional use as low-risk." });
  }
  if (UI_OPTIONAL_RENDER_RE.test(signal.statement) && signal.chainCount <= 3) {
    signals.push({ id: "optional_ui_rendering", evidence: "Optional chaining appears in a small defensive UI rendering path." });
  }
  if (VALIDATION_OR_NARROWING_RE.test(source)) {
    signals.push({ id: "validated_or_narrowed_path", evidence: "Validation or narrowing appears in the file." });
  }

  return signals;
}

function collectStatement(lines: string[], startIndex: number): string {
  const collected: string[] = [];

  for (
    let index = startIndex;
    index < Math.min(lines.length, startIndex + 6);
    index += 1
  ) {
    const line = lines[index] ?? "";
    collected.push(line);

    if (
      line.includes(";") ||
      line.includes(");") ||
      line.includes("})") ||
      line.trim() === "}" ||
      line.trim().endsWith(")")
    ) {
      break;
    }
  }

  return collected.join("\n").trim();
}

function findBlockEndLine(lines: string[], startIndex: number): number {
  let depth = 0;
  let started = false;

  for (let index = startIndex; index < lines.length; index += 1) {
    const line = stripLineComment(lines[index] ?? "");

    for (const char of line) {
      if (char === "{" || char === "(" || char === "[") {
        depth += 1;
        started = true;
      } else if (char === "}" || char === ")" || char === "]") {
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

  return Math.min(lines.length - 1, startIndex + RULE_SCORE_180);
}

function reduceSignals(signals: OptionalChainSignal[]): OptionalChainSignal[] {
  const seen = new Set<string>();
  const reduced: OptionalChainSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.kind}:${signal.line}:${signal.column}:${signal.chainCount}`;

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
  column: number;
  kind: string;
  statement: string;
}): string {
  return [
    input.ruleId,
    input.filePath,
    String(input.line),
    String(input.column),
    input.kind,
    stableHash(input.statement),
  ].join(":");
}

function stripLineComment(line: string): string {
  const commentIndex = line.indexOf("//");

  if (commentIndex === -1) {
    return line;
  }

  return line.slice(0, commentIndex);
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
