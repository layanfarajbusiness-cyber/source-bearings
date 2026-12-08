import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
import { isExecutableSourceFile } from "../../files/source-file-kind";
import {
  checkRuleContext,
  createVisibleFindingOrShadowFinding,
  evaluateDetection,
  type DetectionCalibration,
  type DetectionSignal,
} from "../shared/detection-pipeline";
const RULE_SCORE_14 = 14;
const RULE_SCORE_16 = 16;
const RULE_SCORE_30 = 30;
const RULE_SCORE_33 = 33;
const RULE_SCORE_35 = 35;
const RULE_SCORE_40 = 40;
const RULE_SCORE_45 = 45;
const RULE_SCORE_50 = 50;
const RULE_SCORE_60 = 60;
const RULE_SCORE_80 = 80;
const RULE_SCORE_5381 = 5381;

const D001_FETCH_WITHOUT_15_THRESHOLD = 15;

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

type ApiCallSignal = {
  callee: "fetch" | "axios";
  line: number;
  column: number;
  statement: string;
};

const FETCH_CALL_RE = /\bfetch\s*\(/;
const AXIOS_CALL_RE = /\baxios(?:\.[a-zA-Z]+)?\s*\(/;
const CATCH_RE = /\.catch\s*\(|\bcatch\s*\(/;
const TRY_RE = /\btry\s*\{/;
const ERROR_RESULT_RE =
  /\b(error|isError|hasError|failed|failure|onError|setError|toast\.error)\b/i;
const SAFE_API_WRAPPER_RE =
  /\b(safeFetch|apiClient|requestJson|typedRequest|Result<|useQuery|useSWR|useMutation)\b/;

export const d001Calibration: DetectionCalibration = {
  warningThreshold: RULE_SCORE_80,
  infoThreshold: RULE_SCORE_60,
  shadowThreshold: RULE_SCORE_40,
  positiveSignalWeights: {
    "direct-api-call": RULE_SCORE_35,
    "api-relevant-context": D001_FETCH_WITHOUT_15_THRESHOLD,
    "no-error-boundary": RULE_SCORE_30,
    "no-result-path": D001_FETCH_WITHOUT_15_THRESHOLD,
  },
  negativeSignalWeights: {
    "try-catch": RULE_SCORE_45,
    "catch-handler": RULE_SCORE_45,
    "error-state": RULE_SCORE_30,
    "safe-wrapper": RULE_SCORE_50,
    "query-library": RULE_SCORE_45,
  },
  maxVisiblePerFile: 3,
};

export const d001FetchWithoutErrorHandling: QualityRule = {
  id: "D-001",
  name: "Fetch/axios without error handling",
  category: "api",
  defaultSeverity: "warning",
  defaultConfidence: "likely",
  maturity: "stable",
  appliesTo: {
    languages: ["typescript", "javascript", "tsx", "jsx"],
    roles: ["api_route", "route_handler", "service", "repository", "ui_component", "page"],
  },
  requiresAst: false,
  supportsSingleFile: true,
  supportsCrossFile: false,
  detect(context): Finding[] {
    const findings: Finding[] = [];
    const parsedFiles = getParsedFiles(context);

    for (const file of parsedFiles) {
      const source = getSource(file);
      const filePath = getFilePath(file);

      // Runtime code rules only run on executable source files.
      if (!filePath || !isExecutableSourceFile(filePath)) {
        continue;
      }

      if (!source || !filePath) {
        continue;
      }

      if (
        !checkRuleContext({
          context,
          filePath,
          source,
          validExtensions: /\.(ts|tsx|js|jsx|mjs|cjs|mts|cts)$/i,
        }) ||
        shouldSkipFile(filePath, context) ||
        isInternalQualityImplementationPath(filePath)
      ) {
        continue;
      }

      const lines = source.split(/\r?\n/);
      const apiCalls = findApiCalls(lines);
      let visibleForFile = 0;

      for (const call of apiCalls) {
        const evaluation = evaluateDetection({
          positiveSignals: collectPositiveSignalsForCall(filePath, lines, call),
          negativeSignals: collectNegativeSignalsForCall(lines, call),
          calibration: d001Calibration,
          strongContext: isApiRelevantPath(filePath),
        });

        if (
          evaluation.behavior.visibility === "visible" &&
          visibleForFile >= (d001Calibration.maxVisiblePerFile ?? Number.POSITIVE_INFINITY)
        ) {
          continue;
        }

        const finding = createVisibleFindingOrShadowFinding({
            evaluation,
            ruleId: d001FetchWithoutErrorHandling.id,
            ruleName: d001FetchWithoutErrorHandling.name,
            category: d001FetchWithoutErrorHandling.category,
            severity: d001FetchWithoutErrorHandling.defaultSeverity,
            confidence: d001FetchWithoutErrorHandling.defaultConfidence,
            maturity: d001FetchWithoutErrorHandling.maturity,
            filePath,
            startLine: call.line,
            startColumn: call.column,
            title: "API request has no visible error handling",
            problem:
              "This file makes an API request without a visible try/catch, .catch(), or nearby error-state path.",
            evidence: [
              `${call.callee}() call found at line ${call.line}.`,
              "No nearby try/catch block was detected.",
              "No nearby .catch() handler or error-state handling signal was detected.",
            ],
            whyItMatters:
              d001FetchWithoutErrorHandling.docs.whyItMatters,
            recommendation:
              "Wrap the request in a clear error-handling path, or move it into a typed API/client service that returns a predictable success/error result.",
            impactAreas: ["runtime", "data-integrity", "testability", "maintainability"],
            dedupeKey: buildDedupeKey({
              ruleId: d001FetchWithoutErrorHandling.id,
              filePath,
              line: call.line,
              statement: call.statement,
            }),
            relatedFiles: [],
            tags: ["api", "error-handling", "data-boundary"],
          });

        if (finding) {
          if (finding.visibility !== "shadow") visibleForFile += 1;
          findings.push(finding);
        }
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "If a request fails, the caller may silently continue with missing, stale, or invalid data. This makes the behavior harder to test and harder to debug.",
    goodPattern:
      "Use try/catch, .catch(), or a shared API client that returns a typed result such as { ok: true, data } or { ok: false, error }.",
    badPattern:
      "Calling fetch() or axios() directly without a catch path, error state, or returned error result.",
  },
};

export default d001FetchWithoutErrorHandling;

function getParsedFiles(context: unknown): MinimalParsedFile[] {
  const value = context as MinimalRuleContext;

  if (!Array.isArray(value.parsedFiles)) {
    return [];
  }

  return value.parsedFiles
    .filter((file): file is MinimalParsedFile => {
      if (typeof file !== "object" || file === null) {
        return false;
      }

      const candidate = file as MinimalParsedFile;

      return candidate.ok === true;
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


function isInternalQualityImplementationPath(filePath: string): boolean {
  const normalizedPath = filePath.replace(/\\/g, "/");

  return (
    /(^|\/)(src\/quality\/)?(rules|detectors|classifier|parser|graphs|scoring|runtime|findings|ignore)\//i.test(normalizedPath) ||
    /^(rules|detectors|classifier|parser|graphs|scoring|runtime|findings|ignore)\//i.test(normalizedPath)
  );
}

function shouldSkipFile(filePath: string, context: unknown): boolean {
  const value = context as MinimalRuleContext;
  const requestedFile = value.options?.filePath;

  if (requestedFile && requestedFile !== filePath) {
    return true;
  }

  const lowerPath = filePath.toLowerCase();

  return (
    lowerPath.endsWith(".test.ts") ||
    lowerPath.endsWith(".test.tsx") ||
    lowerPath.endsWith(".test.js") ||
    lowerPath.endsWith(".test.jsx") ||
    lowerPath.endsWith(".spec.ts") ||
    lowerPath.endsWith(".spec.tsx") ||
    lowerPath.endsWith(".spec.js") ||
    lowerPath.endsWith(".spec.jsx") ||
    lowerPath.includes("/__tests__/") ||
    lowerPath.includes("/tests/")
  );
}

function findApiCalls(lines: string[]): ApiCallSignal[] {
  const signals: ApiCallSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";

    if (FETCH_CALL_RE.test(line)) {
      signals.push({
        callee: "fetch",
        line: index + 1,
        column: Math.max(1, line.search(FETCH_CALL_RE) + 1),
        statement: collectStatement(lines, index),
      });
    }

    if (AXIOS_CALL_RE.test(line)) {
      signals.push({
        callee: "axios",
        line: index + 1,
        column: Math.max(1, line.search(AXIOS_CALL_RE) + 1),
        statement: collectStatement(lines, index),
      });
    }
  }

  return signals;
}

function hasLocalErrorHandling(lines: string[], call: ApiCallSignal): boolean {
  const callIndex = call.line - 1;
  const statement = call.statement;

  if (CATCH_RE.test(statement)) {
    return true;
  }

  if (ERROR_RESULT_RE.test(statement)) {
    return true;
  }

  const beforeWindow = lines
    .slice(Math.max(0, callIndex - 8), callIndex + 1)
    .join("\n");

  const afterWindow = lines
    .slice(callIndex, Math.min(lines.length, callIndex + 10))
    .join("\n");

  if (TRY_RE.test(beforeWindow) && /\bcatch\s*\(/.test(afterWindow)) {
    return true;
  }

  if (CATCH_RE.test(afterWindow)) {
    return true;
  }

  if (ERROR_RESULT_RE.test(afterWindow)) {
    return true;
  }

  return false;
}

function collectPositiveSignalsForCall(
  filePath: string,
  lines: string[],
  call: ApiCallSignal,
): DetectionSignal[] {
  const signals: DetectionSignal[] = [
    { id: "direct-api-call", evidence: `${call.callee} call` },
  ];

  if (isApiRelevantPath(filePath)) {
    signals.push({ id: "api-relevant-context", evidence: "file role/path is API, service, page, or component relevant" });
  }

  if (!hasLocalErrorHandling(lines, call)) {
    signals.push({ id: "no-error-boundary", evidence: "no nearby try/catch, .catch(), or error state" });
  }

  if (!ERROR_RESULT_RE.test(call.statement)) {
    signals.push({ id: "no-result-path", evidence: "request statement does not expose an error/result path" });
  }

  return signals;
}

function collectNegativeSignalsForCall(lines: string[], call: ApiCallSignal): DetectionSignal[] {
  const callIndex = call.line - 1;
  const window = lines
    .slice(Math.max(0, callIndex - 10), Math.min(lines.length, callIndex + RULE_SCORE_14))
    .join("\n");

  const signals: DetectionSignal[] = [];
  if (TRY_RE.test(window) && /\bcatch\s*\(/.test(window)) signals.push({ id: "try-catch", evidence: "nearby try/catch handles request failure" });
  if (CATCH_RE.test(window)) signals.push({ id: "catch-handler", evidence: "nearby .catch() or catch handler" });
  if (ERROR_RESULT_RE.test(window)) signals.push({ id: "error-state", evidence: "nearby error/result state is present" });
  if (SAFE_API_WRAPPER_RE.test(window)) signals.push({ id: "safe-wrapper", evidence: "request appears delegated to a safe client/hook/result wrapper" });
  if (/\b(useQuery|useSWR|useMutation|useInfiniteQuery)\b/.test(window)) signals.push({ id: "query-library", evidence: "query library manages request error state" });

  return signals;
}

function isApiRelevantPath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/");
  return /(^|\/)(app\/api|pages\/api|api|services?|repositories?|lib|components?|pages|app)\//i.test(normalized);
}

function collectStatement(lines: string[], startIndex: number): string {
  const collected: string[] = [];

  for (
    let index = startIndex;
    index < Math.min(lines.length, startIndex + 8);
    index += 1
  ) {
    const line = lines[index] ?? "";
    collected.push(line);

    if (
      line.includes(";") ||
      line.includes("})") ||
      line.includes("});") ||
      line.trim().endsWith(")")
    ) {
      break;
    }
  }

  return collected.join("\n");
}

function inferConfidence(
  source: string,
  call: ApiCallSignal,
): Finding["confidence"] {
  const lines = source.split(/\r?\n/);
  const callIndex = call.line - 1;

  const widerWindow = lines
    .slice(Math.max(0, callIndex - D001_FETCH_WITHOUT_15_THRESHOLD), Math.min(lines.length, callIndex + D001_FETCH_WITHOUT_15_THRESHOLD))
    .join("\n");

  if (!TRY_RE.test(widerWindow) && !CATCH_RE.test(widerWindow)) {
    return "confirmed";
  }

  return "likely";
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
    stableHash(normalizeForHash(input.statement)),
  ].join(":");
}

function normalizeForHash(value: string): string {
  return value
    .replace(/\s+/g, " ")
    .replace(/['"`][^'"`]*['"`]/g, "<string>")
    .trim()
    .toLowerCase();
}

function stableHash(value: string): string {
  let hash = RULE_SCORE_5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * RULE_SCORE_33) ^ value.charCodeAt(index);
  }

  return (hash >>> 0).toString(RULE_SCORE_16).padStart(8, "0");
}
