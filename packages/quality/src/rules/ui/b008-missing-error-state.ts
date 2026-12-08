import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
import { createWave3Finding } from "../shared/wave3-detection-support";
import {
  createVisibleFindingOrShadowFinding,
  evaluateDetection,
  type DetectionCalibration,
} from "../shared/detection-pipeline";

const LOADING_DATA_PROP_WITHOUT_ERROR_MESSAGE = "loading-data-prop-without-error-ui";
const ERROR_STATE_DECLARED_NOT_RENDERED_MESSAGE = "error-state-declared-not-rendered";
const ASYNC_FETCH_WITHOUT_ERROR_STATE_MESSAGE = "async-fetch-without-error-state";
const MUTATION_WITHOUT_ERROR_BRANCH_MESSAGE = "mutation-without-error-branch";
const CATCH_WITHOUT_RENDERED_ERROR_MESSAGE = "catch-without-rendered-error";
const QUERY_WITHOUT_ERROR_BRANCH_MESSAGE = "query-without-error-branch";
const RULE_SCORE_12 = 12;
const RULE_SCORE_16 = 16;
const RULE_SCORE_33 = 33;
const RULE_SCORE_40 = 40;
const RULE_SCORE_46 = 46;
const RULE_SCORE_70 = 70;
const RULE_SCORE_90 = 90;
const RULE_SCORE_180 = 180;
const RULE_SCORE_5381 = 5381;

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

type MissingErrorStateSignal = {
  line: number;
  column: number;
  kind:
    | "async-fetch-without-error-state"
    | "query-without-error-branch"
    | "mutation-without-error-branch"
    | "catch-without-rendered-error"
    | "error-state-declared-not-rendered"
    | "promise-state-without-error-ui"
    | "loading-data-prop-without-error-ui"
    | "unknown";
  asyncExpression: string;
  statement: string;
  evidence: string;
  metrics: {
    hasAsyncWork: boolean;
    hasErrorState: boolean;
    hasErrorBranch: boolean;
    hasErrorComponent: boolean;
    hasLoadingBranch: boolean;
  };
};

const SOURCE_FILE_RE = /\.(tsx|jsx)$/i;

const TEST_FILE_RE =
  /(\.test|\.spec|\.e2e|\.integration|\.stories)\.(tsx|jsx)$|(^|\/)(__tests__|tests|test|e2e|spec|stories)\//i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const ASYNC_WORK_RE =
  /\b(await\s+|fetch\s*\(|axios\.(get|post|put|patch|delete|request)\s*\(|\.then\s*\(|useQuery\s*\(|useMutation\s*\(|useSWR\s*\(|useInfiniteQuery\s*\(|trpc\.[a-zA-Z_$][\w$]*\.use(Query|Mutation)\s*\()/;

const QUERY_HOOK_RE =
  /\b(useQuery|useSWR|useInfiniteQuery|trpc\.[a-zA-Z_$][\w$]*\.useQuery)\s*\(/;

const MUTATION_HOOK_RE =
  /\b(useMutation|trpc\.[a-zA-Z_$][\w$]*\.useMutation)\s*\(/;

const CATCH_RE = /\bcatch\s*\(|\.catch\s*\(/;

const ERROR_STATE_RE =
  /\b(error|isError|hasError|errorMessage|setError|setErrorMessage|status\s*===\s*["'`]error["'`]|state\s*===\s*["'`]error["'`])\b/;

const ERROR_DECLARATION_RE =
  /\b(?:const|let)\s+(?:\[\s*)?(error|isError|hasError|errorMessage|status)\b/;

const ERROR_BRANCH_RE =
  /\bif\s*\([^)]*(error|isError|hasError|status\s*===\s*["'`]error["'`])[^)]*\)|\?\s*<|&&\s*<|return\s+<[^>]*(Error|Alert|Notice|EmptyState|Message)/i;

const ERROR_COMPONENT_RE =
  /<(Error|ErrorState|ErrorMessage|Alert|AlertDialog|Notice|Banner|Callout|EmptyState)\b|role\s*=\s*["'`]alert["'`]|Something went wrong|Try again|حدث خطأ/i;

const LOADING_DATA_PROP_RE =
  /\bisLoading\s*:\s*boolean\b[\s\S]{0,160}\b(users|items|data|results|records|rows)\s*:\s*[^)};]*(?:\[\]|Array<)|\bif\s*\(\s*isLoading\s*\)[\s\S]{0,240}\.(map|length)\b/i;

const LOADING_BRANCH_RE =
  /\bif\s*\([^)]*(isLoading|loading|isPending|pending|isFetching|fetching|status\s*===\s*["'`](loading|pending)["'`])[^)]*\)|<(Spinner|Skeleton|Loader|Loading|Progress)\b/i;

const SILENT_CATCH_RE =
  /\bcatch\s*\([^)]*\)\s*\{\s*(?:console\.(error|warn|log)\([^)]*\);?\s*)?\}/;

const FIRE_AND_FORGET_RE =
  /\bvoid\s+(fetch|axios|client|api)\b|\/\/\s*fire-and-forget|\/\/\s*no-error-ui-needed/i;

const SAFE_COMMENT_RE =
  /\/\/\s*error-state-ok|\/\/\s*handled-upstream|\/\/\s*server-rendered-ok|\/\*\s*error-state-ok\s*\*\//i;

const SERVER_COMPONENT_HINT_RE =
  /^\s*export\s+default\s+async\s+function\b|^\s*async\s+function\s+[A-Z][A-Za-z0-9_]*\s*\(/m;

const CLIENT_COMPONENT_RE = /["'`]use client["'`]/;

const COMMENT_ONLY_RE = /^\s*(\/\/|\/\*|\*)/;

const PROP_ONLY_ERROR_REVIEW_CALIBRATION: DetectionCalibration = {
  warningThreshold: RULE_SCORE_90,
  infoThreshold: RULE_SCORE_70,
  shadowThreshold: RULE_SCORE_40,
  positiveSignalWeights: {
    prop_async_boundary_hint: RULE_SCORE_46,
  },
  negativeSignalWeights: {},
};

export const b008MissingErrorState: QualityRule = {
  id: "B-008",
  name: "Missing error state",
  category: "ui",
  defaultSeverity: "warning",
  defaultConfidence: "likely",
  maturity: "stable",
  appliesTo: {
    languages: ["tsx", "jsx"],
    roles: ["ui_component", "page"],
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

      const signals = findMissingErrorStateSignals(source);

      for (const signal of signals) {
        const finding = signal.kind === LOADING_DATA_PROP_WITHOUT_ERROR_MESSAGE
          ? createPropOnlyErrorReviewFinding({
              filePath,
              signal,
            })
          : createWave3Finding({
            ruleId: b008MissingErrorState.id,
            ruleName: b008MissingErrorState.name,
            category: b008MissingErrorState.category,
            source,
            severity: inferSeverity(signal, filePath),
            confidence: inferConfidence(signal),
            maturity: b008MissingErrorState.maturity,
            filePath,
            startLine: signal.line,
            startColumn: signal.column,
            title: "Async UI is missing an error state",
            problem:
              "This component appears to perform async work or use async data, but it does not clearly render an error, retry, alert, or recovery state.",
            evidence: buildEvidence(signal),
            whyItMatters: b008MissingErrorState.docs.whyItMatters,
            recommendation:
              "Add an explicit error UI branch. Show a clear message, recovery action, retry option, or fallback component when async data or mutation fails.",
            impactAreas: ["user-experience", "reliability", "maintainability"],
            dedupeKey: buildDedupeKey({
              ruleId: b008MissingErrorState.id,
              filePath,
              line: signal.line,
              column: signal.column,
              kind: signal.kind,
              statement: signal.statement,
            }),
            relatedFiles: [],
            tags: ["components", "async-ui", "error-state", "ux"],
          });

        if (finding) findings.push(finding);
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Async UI without an error state fails silently or leaves users stuck. A failed request should produce a clear message and a recovery path, not a blank area or frozen interaction.",
    goodPattern:
      "Components that fetch, mutate, or wait for async data render explicit error, retry, alert, fallback, or recovery states.",
    badPattern:
      "A component calls fetch, useQuery, useMutation, or awaits data but renders only the success/loading state with no visible error path.",
  },
};

export default b008MissingErrorState;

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
    TEST_FILE_RE.test(normalizedPath) ||
    GENERATED_OR_VENDOR_RE.test(normalizedPath)
  );
}

function findMissingErrorStateSignals(source: string): MissingErrorStateSignal[] {
  const lines = source.split(/\r?\n/);
  const signals: MissingErrorStateSignal[] = [];

  if (SAFE_COMMENT_RE.test(source) || FIRE_AND_FORGET_RE.test(source)) {
    return [];
  }

  if (isLikelyServerOnlyComponent(source)) {
    return [];
  }

  const fileMetrics = {
    hasAsyncWork: ASYNC_WORK_RE.test(source),
    hasErrorState: ERROR_STATE_RE.test(source),
    hasErrorBranch: ERROR_BRANCH_RE.test(source),
    hasErrorComponent: ERROR_COMPONENT_RE.test(source),
    hasLoadingBranch: LOADING_BRANCH_RE.test(source),
  };

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);

    if (!line.trim() || COMMENT_ONLY_RE.test(rawLine)) {
      continue;
    }

    if (!ASYNC_WORK_RE.test(line) && !CATCH_RE.test(line)) {
      continue;
    }

    const statement = collectStatement(lines, index, RULE_SCORE_12);
    const signal = detectMissingErrorState({
      source,
      line,
      rawLine,
      statement,
      lineNumber: index + 1,
      metrics: fileMetrics,
    });

    if (signal) {
      signals.push(signal);
    }
  }

  if (
    fileMetrics.hasAsyncWork &&
    fileMetrics.hasErrorState &&
    !fileMetrics.hasErrorBranch &&
    !fileMetrics.hasErrorComponent
  ) {
    const errorLine = findFirstMatchingLine(lines, ERROR_DECLARATION_RE);

    signals.push({
      line: errorLine,
      column: 1,
      kind: ERROR_STATE_DECLARED_NOT_RENDERED_MESSAGE,
      asyncExpression: "error state",
      statement: "Error state exists but no clear error UI branch was detected.",
      evidence:
        "Error state is declared or returned from a hook, but no clear error UI branch is rendered.",
      metrics: fileMetrics,
    });
  }

  const propOnlySignal = detectLoadingDataPropWithoutError({
    source,
    lines,
    metrics: fileMetrics,
  });

  if (propOnlySignal) {
    signals.push(propOnlySignal);
  }

  return reduceSignals(signals);
}

function detectLoadingDataPropWithoutError(input: {
  source: string;
  lines: string[];
  metrics: MissingErrorStateSignal["metrics"];
}): MissingErrorStateSignal | undefined {
  if (
    input.metrics.hasAsyncWork ||
    input.metrics.hasErrorState ||
    input.metrics.hasErrorBranch ||
    input.metrics.hasErrorComponent
  ) {
    return undefined;
  }

  if (!LOADING_DATA_PROP_RE.test(input.source)) {
    return undefined;
  }

  const line = findFirstMatchingLine(input.lines, LOADING_DATA_PROP_RE);

  return {
    line,
    column: 1,
    kind: LOADING_DATA_PROP_WITHOUT_ERROR_MESSAGE,
    asyncExpression: "loading/data props without error state",
    statement:
      "Component renders loading and data props with no explicit error, retry, alert, or recovery path.",
    evidence:
      "Loading/data props suggest async ownership may be upstream, but no error UI branch is visible in this component.",
    metrics: input.metrics,
  };
}

function createPropOnlyErrorReviewFinding(input: {
  filePath: string;
  signal: MissingErrorStateSignal;
}): Finding | undefined {
  const evaluation = evaluateDetection({
    positiveSignals: [
      {
        id: "prop_async_boundary_hint",
        evidence:
          "The component renders loading/data props without a visible error fallback; this is a review signal because async ownership may live upstream.",
      },
    ],
    calibration: PROP_ONLY_ERROR_REVIEW_CALIBRATION,
    strongContext: false,
  });

  return createVisibleFindingOrShadowFinding({
    evaluation,
    ruleId: b008MissingErrorState.id,
    ruleName: b008MissingErrorState.name,
    category: b008MissingErrorState.category,
    severity: "info",
    confidence: "possible",
    maturity: b008MissingErrorState.maturity,
    filePath: input.filePath,
    startLine: input.signal.line,
    startColumn: input.signal.column,
    title: "Async UI may be missing an error state",
    problem:
      "This component renders loading and data states but no error or retry state. If it owns the async boundary, failed requests can leave users without a recovery path.",
    evidence: buildEvidence(input.signal),
    whyItMatters: b008MissingErrorState.docs.whyItMatters,
    recommendation:
      "Verify where failures are handled. If this component owns the async boundary, add a visible error, retry, alert, or recovery state; if a parent owns it, keep this as a documented review item.",
    impactAreas: ["user-experience", "reliability", "maintainability"],
    relatedFiles: [],
    tags: ["components", "async-ui", "error-state", "review"],
    dedupeKey: buildDedupeKey({
      ruleId: b008MissingErrorState.id,
      filePath: input.filePath,
      line: input.signal.line,
      column: input.signal.column,
      kind: input.signal.kind,
      statement: input.signal.statement,
    }),
    reasonShadowed:
      "props-only async ownership is uncertain; review rather than default-visible warning",
  });
}

function detectMissingErrorState(input: {
  source: string;
  line: string;
  rawLine: string;
  statement: string;
  lineNumber: number;
  metrics: MissingErrorStateSignal["metrics"];
}): MissingErrorStateSignal | undefined {
  if (input.metrics.hasErrorBranch || input.metrics.hasErrorComponent) {
    return undefined;
  }

  const asyncExpression = extractAsyncExpression(input.statement);

  if (!asyncExpression) {
    return undefined;
  }

  let kind: MissingErrorStateSignal["kind"] = "promise-state-without-error-ui";
  let evidence = "Async work is present, but no clear error UI branch was detected.";

  if (QUERY_HOOK_RE.test(input.statement)) {
    kind = QUERY_WITHOUT_ERROR_BRANCH_MESSAGE;
    evidence =
      "Data query hook is used, but no clear error branch, alert, retry, or fallback was detected.";
  } else if (MUTATION_HOOK_RE.test(input.statement)) {
    kind = MUTATION_WITHOUT_ERROR_BRANCH_MESSAGE;
    evidence =
      "Mutation hook is used, but no clear mutation failure UI branch was detected.";
  } else if (SILENT_CATCH_RE.test(input.statement) || CATCH_RE.test(input.statement)) {
    kind = CATCH_WITHOUT_RENDERED_ERROR_MESSAGE;
    evidence =
      "Error is caught or swallowed, but no rendered error state was detected.";
  } else if (/\bfetch\s*\(|axios\./.test(input.statement)) {
    kind = ASYNC_FETCH_WITHOUT_ERROR_STATE_MESSAGE;
    evidence =
      "Fetch/HTTP request is used, but no clear error state or error UI branch was detected.";
  }

  return {
    line: input.lineNumber,
    column: Math.max(1, input.rawLine.search(/await|fetch|axios|useQuery|useMutation|useSWR|\.then|catch/) + 1),
    kind,
    asyncExpression,
    statement: input.statement,
    evidence,
    metrics: input.metrics,
  };
}

function isLikelyServerOnlyComponent(source: string): boolean {
  return SERVER_COMPONENT_HINT_RE.test(source) && !CLIENT_COMPONENT_RE.test(source);
}

function extractAsyncExpression(statement: string): string | undefined {
  const match = ASYNC_WORK_RE.exec(statement) ?? CATCH_RE.exec(statement);

  if (!match) {
    return undefined;
  }

  const expression = statement.slice(match.index).split(/;|\n/)[0]?.trim();

  return expression ? expression.slice(0, RULE_SCORE_180) : undefined;
}

function inferSeverity(
  signal: MissingErrorStateSignal,
  filePath: string,
): Finding["severity"] {
  if (/\/(pages|app)\//i.test(normalizePath(filePath)) && signal.kind === ASYNC_FETCH_WITHOUT_ERROR_STATE_MESSAGE) {
    return "info";
  }

  if (
    signal.kind === QUERY_WITHOUT_ERROR_BRANCH_MESSAGE ||
    signal.kind === MUTATION_WITHOUT_ERROR_BRANCH_MESSAGE ||
    signal.kind === CATCH_WITHOUT_RENDERED_ERROR_MESSAGE ||
    signal.kind === ERROR_STATE_DECLARED_NOT_RENDERED_MESSAGE
  ) {
    return "warning";
  }

  return b008MissingErrorState.defaultSeverity;
}

function inferConfidence(signal: MissingErrorStateSignal): Finding["confidence"] {
  if (
    signal.kind === QUERY_WITHOUT_ERROR_BRANCH_MESSAGE ||
    signal.kind === MUTATION_WITHOUT_ERROR_BRANCH_MESSAGE ||
    signal.kind === CATCH_WITHOUT_RENDERED_ERROR_MESSAGE
  ) {
    return "confirmed";
  }

  return "likely";
}

function buildEvidence(signal: MissingErrorStateSignal): string[] {
  return [
    `${signal.evidence} Line ${signal.line}.`,
    `Detected pattern: ${signal.kind}.`,
    `Async/error expression: ${signal.asyncExpression}.`,
    `Has async work: ${String(signal.metrics.hasAsyncWork)}.`,
    `Has error state: ${String(signal.metrics.hasErrorState)}.`,
    `Has error branch: ${String(signal.metrics.hasErrorBranch)}.`,
    `Has error component: ${String(signal.metrics.hasErrorComponent)}.`,
    `Has loading branch: ${String(signal.metrics.hasLoadingBranch)}.`,
    `Statement: ${signal.statement}`,
  ];
}

function collectStatement(
  lines: string[],
  startIndex: number,
  maxLines: number,
): string {
  const collected: string[] = [];

  for (
    let index = startIndex;
    index < Math.min(lines.length, startIndex + maxLines);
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

  return collected.join("\n").replace(/\s+/g, " ").trim();
}

function findFirstMatchingLine(lines: string[], pattern: RegExp): number {
  const index = lines.findIndex((line) => pattern.test(line));

  return index === -1 ? 1 : index + 1;
}

function reduceSignals(signals: MissingErrorStateSignal[]): MissingErrorStateSignal[] {
  const seen = new Set<string>();
  const reduced: MissingErrorStateSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.line}:${signal.kind}:${signal.asyncExpression}`;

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
