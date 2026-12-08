import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
import { createWave3Finding } from "../shared/wave3-detection-support";
import {
  createVisibleFindingOrShadowFinding,
  evaluateDetection,
  type DetectionCalibration,
} from "../shared/detection-pipeline";

const OPTIONAL_DATA_PROP_WITHOUT_LOADING_TEXT = "optional-data-prop-without-loading-ui";
const LOADING_STATE_DECLARED_NOT_RENDERED_TEXT = "loading-state-declared-not-rendered";
const SUSPENSE_BOUNDARY_MISSING_FALLBACK_MESSAGE = "suspense-boundary-missing-fallback";
const ASYNC_FETCH_WITHOUT_LOADING_STATE_TEXT = "async-fetch-without-loading-state";
const MUTATION_WITHOUT_PENDING_BRANCH_TEXT = "mutation-without-pending-branch";
const QUERY_WITHOUT_LOADING_BRANCH_TEXT = "query-without-loading-branch";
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

type MissingLoadingStateSignal = {
  line: number;
  column: number;
  kind:
    | "async-fetch-without-loading-state"
    | "query-without-loading-branch"
    | "mutation-without-pending-branch"
    | "suspense-boundary-missing-fallback"
    | "loading-state-declared-not-rendered"
    | "promise-state-without-loading-ui"
    | "optional-data-prop-without-loading-ui"
    | "unknown";
  asyncExpression: string;
  statement: string;
  evidence: string;
  metrics: {
    hasAsyncWork: boolean;
    hasLoadingState: boolean;
    hasLoadingBranch: boolean;
    hasSkeletonOrSpinner: boolean;
    hasErrorBranch: boolean;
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

const SUSPENSE_RE = /<Suspense\b/;
const SUSPENSE_FALLBACK_RE = /<Suspense\b[^>]*\bfallback\s*=/;

const LOADING_STATE_RE =
  /\b(isLoading|loading|isPending|pending|isFetching|fetching|isMutating|status\s*===\s*["'`]loading["'`]|status\s*===\s*["'`]pending["'`]|state\s*===\s*["'`]loading["'`])\b/;

const LOADING_DECLARATION_RE =
  /\b(?:const|let)\s+(?:\[\s*)?(isLoading|loading|isPending|pending|isFetching|fetching|status)\b/;

const LOADING_BRANCH_RE =
  /\bif\s*\([^)]*(isLoading|loading|isPending|pending|isFetching|fetching|status\s*===\s*["'`](loading|pending)["'`])[^)]*\)|\?\s*<|&&\s*<|return\s+<[^>]*(Spinner|Skeleton|Loader|Loading|Progress)/;

const SKELETON_OR_SPINNER_RE =
  /<(Spinner|Skeleton|Loader|Loading|Progress|CircularProgress|LinearProgress)\b|loading\.\.\.|Loading…|Please wait|جاري التحميل/i;

const ERROR_BRANCH_RE =
  /\b(error|isError|hasError|catch\s*\(|status\s*===\s*["'`]error["'`])\b|<Error\b|ErrorState|ErrorMessage/;

const OPTIONAL_RENDERED_DATA_PROP_RE =
  /\b(users|items|data|results|records|rows|projects|tasks|orders)\??\s*:\s*[^)};]*(?:\[\]|Array<)|\b(users|items|data|results|records|rows|projects|tasks|orders)\?\.(map|length)\b/i;

const FIRE_AND_FORGET_RE =
  /\bvoid\s+(fetch|axios|client|api)\b|\/\/\s*fire-and-forget|\/\/\s*no-loading-needed/i;

const SAFE_COMMENT_RE =
  /\/\/\s*loading-state-ok|\/\/\s*server-rendered-ok|\/\/\s*instant-action-ok|\/\*\s*loading-state-ok\s*\*\//i;

const SERVER_COMPONENT_HINT_RE =
  /^\s*export\s+default\s+async\s+function\b|^\s*async\s+function\s+[A-Z][A-Za-z0-9_]*\s*\(/m;

const CLIENT_COMPONENT_RE = /["'`]use client["'`]/;

const COMMENT_ONLY_RE = /^\s*(\/\/|\/\*|\*)/;

const PROP_ONLY_ASYNC_REVIEW_CALIBRATION: DetectionCalibration = {
  warningThreshold: RULE_SCORE_90,
  infoThreshold: RULE_SCORE_70,
  shadowThreshold: RULE_SCORE_40,
  positiveSignalWeights: {
    prop_async_boundary_hint: RULE_SCORE_46,
  },
  negativeSignalWeights: {},
};

export const b007MissingLoadingState: QualityRule = {
  id: "B-007",
  name: "Missing loading state",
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

      const signals = findMissingLoadingStateSignals(source);

      for (const signal of signals) {
        const finding = signal.kind === OPTIONAL_DATA_PROP_WITHOUT_LOADING_TEXT
          ? createPropOnlyLoadingReviewFinding({
              filePath,
              signal,
            })
          : createWave3Finding({
            ruleId: b007MissingLoadingState.id,
            ruleName: b007MissingLoadingState.name,
            category: b007MissingLoadingState.category,
            source,
            severity: inferSeverity(signal, filePath),
            confidence: inferConfidence(signal),
            maturity: b007MissingLoadingState.maturity,
            filePath,
            startLine: signal.line,
            startColumn: signal.column,
            title: "Async UI is missing a loading state",
            problem:
              "This component appears to perform async work or use async data, but it does not clearly render a loading, pending, skeleton, spinner, or fallback state.",
            evidence: buildEvidence(signal),
            whyItMatters: b007MissingLoadingState.docs.whyItMatters,
            recommendation:
              "Add an explicit loading/pending UI branch. For data fetching, render a skeleton, spinner, placeholder, disabled state, or Suspense fallback before showing final content.",
            impactAreas: ["user-experience", "reliability", "maintainability"],
            dedupeKey: buildDedupeKey({
              ruleId: b007MissingLoadingState.id,
              filePath,
              line: signal.line,
              column: signal.column,
              kind: signal.kind,
              statement: signal.statement,
            }),
            relatedFiles: [],
            tags: ["components", "async-ui", "loading-state", "ux"],
          });

        if (finding) findings.push(finding);
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Async UI without a loading state leaves users with blank screens, frozen buttons, or unclear feedback. This makes the product feel broken even when the request is working.",
    goodPattern:
      "Components that fetch, mutate, or wait for async data render explicit loading, pending, skeleton, disabled, or Suspense fallback states.",
    badPattern:
      "A component calls fetch, useQuery, useMutation, or awaits data but renders only the success state or error state with no visible loading path.",
  },
};

export default b007MissingLoadingState;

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

function findMissingLoadingStateSignals(source: string): MissingLoadingStateSignal[] {
  const lines = source.split(/\r?\n/);
  const signals: MissingLoadingStateSignal[] = [];

  if (SAFE_COMMENT_RE.test(source) || FIRE_AND_FORGET_RE.test(source)) {
    return [];
  }

  if (isLikelyServerOnlyComponent(source)) {
    return [];
  }

  const fileMetrics = {
    hasAsyncWork: ASYNC_WORK_RE.test(source),
    hasLoadingState: LOADING_STATE_RE.test(source),
    hasLoadingBranch: LOADING_BRANCH_RE.test(source),
    hasSkeletonOrSpinner: SKELETON_OR_SPINNER_RE.test(source),
    hasErrorBranch: ERROR_BRANCH_RE.test(source),
  };

  if (SUSPENSE_RE.test(source) && !SUSPENSE_FALLBACK_RE.test(source)) {
    const suspenseLine = findFirstMatchingLine(lines, SUSPENSE_RE);

    signals.push({
      line: suspenseLine,
      column: 1,
      kind: SUSPENSE_BOUNDARY_MISSING_FALLBACK_MESSAGE,
      asyncExpression: "<Suspense>",
      statement: "Suspense boundary is missing fallback.",
      evidence: "Suspense is used without a fallback prop.",
      metrics: fileMetrics,
    });
  }

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);

    if (!line.trim() || COMMENT_ONLY_RE.test(rawLine)) {
      continue;
    }

    if (!ASYNC_WORK_RE.test(line)) {
      continue;
    }

    const statement = collectStatement(lines, index, 10);
    const signal = detectMissingLoadingState({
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
    fileMetrics.hasLoadingState &&
    !fileMetrics.hasLoadingBranch &&
    !fileMetrics.hasSkeletonOrSpinner
  ) {
    const loadingLine = findFirstMatchingLine(lines, LOADING_DECLARATION_RE);

    signals.push({
      line: loadingLine,
      column: 1,
      kind: LOADING_STATE_DECLARED_NOT_RENDERED_TEXT,
      asyncExpression: "loading state",
      statement: "Loading state exists but no clear loading UI branch was detected.",
      evidence:
        "Loading state is declared or returned from a hook, but no clear loading UI branch is rendered.",
      metrics: fileMetrics,
    });
  }

  const propOnlySignal = detectOptionalDataPropWithoutLoading({
    source,
    lines,
    metrics: fileMetrics,
  });

  if (propOnlySignal) {
    signals.push(propOnlySignal);
  }

  return reduceSignals(signals);
}

function detectOptionalDataPropWithoutLoading(input: {
  source: string;
  lines: string[];
  metrics: MissingLoadingStateSignal["metrics"];
}): MissingLoadingStateSignal | undefined {
  if (
    input.metrics.hasAsyncWork ||
    input.metrics.hasLoadingBranch ||
    input.metrics.hasSkeletonOrSpinner ||
    input.metrics.hasLoadingState
  ) {
    return undefined;
  }

  if (!OPTIONAL_RENDERED_DATA_PROP_RE.test(input.source)) {
    return undefined;
  }

  const line = findFirstMatchingLine(input.lines, OPTIONAL_RENDERED_DATA_PROP_RE);

  return {
    line,
    column: 1,
    kind: OPTIONAL_DATA_PROP_WITHOUT_LOADING_TEXT,
    asyncExpression: "optional rendered data prop",
    statement:
      "Component renders optional data with no explicit loading, pending, skeleton, placeholder, or Suspense fallback path.",
    evidence:
      "Optional rendered data prop suggests async ownership may be upstream, but no loading UI branch is visible in this component.",
    metrics: input.metrics,
  };
}

function createPropOnlyLoadingReviewFinding(input: {
  filePath: string;
  signal: MissingLoadingStateSignal;
}): Finding | undefined {
  const evaluation = evaluateDetection({
    positiveSignals: [
      {
        id: "prop_async_boundary_hint",
        evidence:
          "The component renders optional data without a visible loading fallback; this is a review signal because async ownership may live upstream.",
      },
    ],
    calibration: PROP_ONLY_ASYNC_REVIEW_CALIBRATION,
    strongContext: false,
  });

  return createVisibleFindingOrShadowFinding({
    evaluation,
    ruleId: b007MissingLoadingState.id,
    ruleName: b007MissingLoadingState.name,
    category: b007MissingLoadingState.category,
    severity: "info",
    confidence: "possible",
    maturity: b007MissingLoadingState.maturity,
    filePath: input.filePath,
    startLine: input.signal.line,
    startColumn: input.signal.column,
    title: "Async UI may be missing a loading state",
    problem:
      "This component renders optional data directly. If it owns or visually represents an async boundary, users can see an empty success state instead of a loading path.",
    evidence: buildEvidence(input.signal),
    whyItMatters: b007MissingLoadingState.docs.whyItMatters,
    recommendation:
      "Verify where the data is loaded. If this component owns the async boundary, add an explicit loading, skeleton, placeholder, or Suspense fallback; if a parent owns it, keep this as a documented review item.",
    impactAreas: ["user-experience", "maintainability"],
    relatedFiles: [],
    tags: ["components", "async-ui", "loading-state", "review"],
    dedupeKey: buildDedupeKey({
      ruleId: b007MissingLoadingState.id,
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

function detectMissingLoadingState(input: {
  source: string;
  line: string;
  rawLine: string;
  statement: string;
  lineNumber: number;
  metrics: MissingLoadingStateSignal["metrics"];
}): MissingLoadingStateSignal | undefined {
  if (input.metrics.hasLoadingBranch || input.metrics.hasSkeletonOrSpinner) {
    return undefined;
  }

  const asyncExpression = extractAsyncExpression(input.statement);

  if (!asyncExpression) {
    return undefined;
  }

  let kind: MissingLoadingStateSignal["kind"] = "promise-state-without-loading-ui";
  let evidence = "Async work is present, but no clear loading UI branch was detected.";

  if (QUERY_HOOK_RE.test(input.statement)) {
    kind = QUERY_WITHOUT_LOADING_BRANCH_TEXT;
    evidence =
      "Data query hook is used, but no clear loading branch, spinner, skeleton, or placeholder was detected.";
  } else if (MUTATION_HOOK_RE.test(input.statement)) {
    kind = MUTATION_WITHOUT_PENDING_BRANCH_TEXT;
    evidence =
      "Mutation hook is used, but no clear pending/disabled/loading UI branch was detected.";
  } else if (/\bfetch\s*\(|axios\./.test(input.statement)) {
    kind = ASYNC_FETCH_WITHOUT_LOADING_STATE_TEXT;
    evidence =
      "Fetch/HTTP request is used, but no clear loading state or loading UI branch was detected.";
  }

  return {
    line: input.lineNumber,
    column: Math.max(1, input.rawLine.search(/await|fetch|axios|useQuery|useMutation|useSWR|\.then/) + 1),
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
  const match = ASYNC_WORK_RE.exec(statement);

  if (!match) {
    return undefined;
  }

  const expression = statement.slice(match.index).split(/;|\n/)[0]?.trim();

  return expression ? expression.slice(0, RULE_SCORE_180) : undefined;
}

function inferSeverity(
  signal: MissingLoadingStateSignal,
  filePath: string,
): Finding["severity"] {
  if (/\/(pages|app)\//i.test(normalizePath(filePath)) && signal.kind === ASYNC_FETCH_WITHOUT_LOADING_STATE_TEXT) {
    return "info";
  }

  if (
    signal.kind === QUERY_WITHOUT_LOADING_BRANCH_TEXT ||
    signal.kind === MUTATION_WITHOUT_PENDING_BRANCH_TEXT ||
    signal.kind === LOADING_STATE_DECLARED_NOT_RENDERED_TEXT
  ) {
    return "warning";
  }

  return b007MissingLoadingState.defaultSeverity;
}

function inferConfidence(signal: MissingLoadingStateSignal): Finding["confidence"] {
  if (
    signal.kind === QUERY_WITHOUT_LOADING_BRANCH_TEXT ||
    signal.kind === MUTATION_WITHOUT_PENDING_BRANCH_TEXT ||
    signal.kind === SUSPENSE_BOUNDARY_MISSING_FALLBACK_MESSAGE
  ) {
    return "confirmed";
  }

  return "likely";
}

function buildEvidence(signal: MissingLoadingStateSignal): string[] {
  return [
    `${signal.evidence} Line ${signal.line}.`,
    `Detected pattern: ${signal.kind}.`,
    `Async expression: ${signal.asyncExpression}.`,
    `Has async work: ${String(signal.metrics.hasAsyncWork)}.`,
    `Has loading state: ${String(signal.metrics.hasLoadingState)}.`,
    `Has loading branch: ${String(signal.metrics.hasLoadingBranch)}.`,
    `Has skeleton/spinner: ${String(signal.metrics.hasSkeletonOrSpinner)}.`,
    `Has error branch: ${String(signal.metrics.hasErrorBranch)}.`,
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

function reduceSignals(signals: MissingLoadingStateSignal[]): MissingLoadingStateSignal[] {
  const seen = new Set<string>();
  const reduced: MissingLoadingStateSignal[] = [];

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
