import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
import { isExecutableSourceFile } from "../../files/source-file-kind";
import {
  findAstNodes,
  getNodeLocation,
  nodeType,
  type AstLikeNode,
} from "../shared/ast-utils";
import {
  checkRuleContext,
  createVisibleFindingOrShadowFinding,
  evaluateDetection,
  type DetectionCalibration,
  type DetectionSignal,
} from "../shared/detection-pipeline";

const STATUS_CHECK_TEXT = "status-check";
const RULE_SCORE_14 = 14;
const RULE_SCORE_16 = 16;
const RULE_SCORE_20 = 20;
const RULE_SCORE_30 = 30;
const RULE_SCORE_33 = 33;
const RULE_SCORE_35 = 35;
const RULE_SCORE_40 = 40;
const RULE_SCORE_45 = 45;
const RULE_SCORE_55 = 55;
const RULE_SCORE_60 = 60;
const RULE_SCORE_80 = 80;
const RULE_SCORE_5381 = 5381;

type MinimalParsedFile = {
  ok: boolean;
  filePath?: string;
  path?: string;
  source?: string;
  content?: string;
  ast?: unknown;
  language?: string;
  roles?: string[];
};

type MinimalRuleContext = {
  parsedFiles?: ParsedFileResult[] | MinimalParsedFile[];
  options?: {
    filePath?: string;
  };
};

type RequestSignal = {
  callee: "fetch" | "axios";
  line: number;
  column: number;
  statement: string;
  assignedVariable?: string;
};

const FETCH_CALL_RE = /\bfetch\s*\(/;
const AXIOS_CALL_RE = /\baxios(?:\.[a-zA-Z]+)?\s*\(/;

const STATUS_CHECK_RE =
  /\b(response|res|result|request|apiResponse)\s*\.\s*(ok|status|statusText)\b|\.ok\b|\.status\b|status\s*[!<>=]=?|throw\s+new\s+Error|throw\s+/i;

const AXIOS_STATUS_SAFE_RE =
  /\baxios(?:\.[a-zA-Z]+)?\s*\([^)]*\)|\baxios\s*\.\s*(get|post|put|patch|delete)\s*\(/;

const ASSIGNMENT_RE =
  /\b(?:const|let|var)\s+([a-zA-Z_$][\w$]*)\s*=\s*(?:await\s+)?(?:fetch|axios(?:\.[a-zA-Z]+)?)\s*\(/;

export const d002Calibration: DetectionCalibration = {
  warningThreshold: RULE_SCORE_80,
  infoThreshold: RULE_SCORE_60,
  shadowThreshold: RULE_SCORE_40,
  positiveSignalWeights: {
    "direct-request": RULE_SCORE_35,
    "fetch-response": RULE_SCORE_20,
    "assigned-response": 10,
    "no-status-check": RULE_SCORE_30,
    "api-relevant-context": 10,
  },
  negativeSignalWeights: {
    [STATUS_CHECK_TEXT]: RULE_SCORE_55,
    "axios-normalization": RULE_SCORE_45,
    "safe-wrapper": RULE_SCORE_45,
    "query-library": RULE_SCORE_40,
  },
  maxVisiblePerFile: 3,
};

export const d002FetchWithoutStatusCheck: QualityRule = {
  id: "D-002",
  name: "Fetch without status check",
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
      const requests = findRequestSignals(file, lines);
      let visibleForFile = 0;

      for (const request of requests) {
        const hasStatusCheckSignal = hasStatusCheck(lines, request);
        const evaluation = evaluateDetection({
          positiveSignals: collectPositiveSignalsForRequest(filePath, request, hasStatusCheckSignal),
          negativeSignals: collectNegativeSignalsForRequest(lines, request, hasStatusCheckSignal),
          calibration: d002Calibration,
          strongContext: isApiRelevantPath(filePath),
        });

        if (
          evaluation.behavior.visibility === "visible" &&
          visibleForFile >= (d002Calibration.maxVisiblePerFile ?? Number.POSITIVE_INFINITY)
        ) {
          continue;
        }

        const finding = createVisibleFindingOrShadowFinding({
            evaluation,
            ruleId: d002FetchWithoutStatusCheck.id,
            ruleName: d002FetchWithoutStatusCheck.name,
            category: d002FetchWithoutStatusCheck.category,
            severity: d002FetchWithoutStatusCheck.defaultSeverity,
            confidence: d002FetchWithoutStatusCheck.defaultConfidence,
            maturity: d002FetchWithoutStatusCheck.maturity,
            filePath,
            startLine: request.line,
            startColumn: request.column,
            title: "API response is used without checking request status",
            problem:
              "This request appears to consume an API response without checking response.ok, response.status, or an equivalent success/failure condition first.",
            evidence: buildEvidence(request),
            whyItMatters: d002FetchWithoutStatusCheck.docs.whyItMatters,
            recommendation:
              "Check the response status before reading or returning data. For fetch(), verify response.ok or status range. For axios(), normalize errors in a shared client or explicitly check expected status behavior.",
            impactAreas: ["runtime", "data-integrity", "testability", "maintainability"],
            dedupeKey: buildDedupeKey({
              ruleId: d002FetchWithoutStatusCheck.id,
              filePath,
              line: request.line,
              statement: request.statement,
            }),
            relatedFiles: [],
            tags: ["api", STATUS_CHECK_TEXT, "data-boundary"],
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
      "HTTP error responses can still produce a response object. If status is not checked, callers may treat failed responses as valid data and create confusing downstream behavior.",
    goodPattern:
      "For fetch(), check response.ok or response.status before parsing JSON. For shared clients, return a normalized success/error result.",
    badPattern:
      "Calling fetch() and immediately reading response.json() without validating whether the response succeeded.",
  },
};

export default d002FetchWithoutStatusCheck;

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

function findRequestSignals(file: MinimalParsedFile, lines: string[]): RequestSignal[] {
  const astSignals = findRequestAstSignals(file.ast, lines);

  if (astSignals.length > 0) {
    return astSignals;
  }

  return findRequestTextSignals(lines);
}

function findRequestTextSignals(lines: string[]): RequestSignal[] {
  const signals: RequestSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";

    if (FETCH_CALL_RE.test(line)) {
      signals.push({
        callee: "fetch",
        line: index + 1,
        column: Math.max(1, line.search(FETCH_CALL_RE) + 1),
        statement: collectStatement(lines, index),
        assignedVariable: findAssignedVariable(line),
      });
    }

    if (AXIOS_CALL_RE.test(line)) {
      signals.push({
        callee: "axios",
        line: index + 1,
        column: Math.max(1, line.search(AXIOS_CALL_RE) + 1),
        statement: collectStatement(lines, index),
        assignedVariable: findAssignedVariable(line),
      });
    }
  }

  return signals;
}

function findRequestAstSignals(ast: unknown, lines: string[]): RequestSignal[] {
  const callNodes = findAstNodes(ast, (node) => {
    if (nodeType(node) !== "CallExpression") return false;
    return getRequestCallee(node) !== undefined;
  });

  if (callNodes.length === 0) {
    return [];
  }

  const signals: RequestSignal[] = [];

  for (const node of callNodes) {
    const callee = getRequestCallee(node);
    if (!callee) continue;

    const location = getNodeLocation(node);
    const rawLine = lines[location.line - 1] ?? "";
    const statement = collectStatement(lines, location.line - 1);

    signals.push({
      callee,
      line: location.line,
      column: location.column,
      statement,
      assignedVariable: findAssignedVariable(statement) ?? findAssignedVariable(rawLine),
    });
  }

  return reduceRequestSignals(signals);
}

function getRequestCallee(node: AstLikeNode): RequestSignal["callee"] | undefined {
  const callee = (node as { callee?: AstLikeNode }).callee;

  if (!callee) {
    return undefined;
  }

  if (nodeType(callee) === "Identifier") {
    const name = getAstName(callee);
    if (name === "fetch") return "fetch";
    if (name === "axios") return "axios";
    return undefined;
  }

  if (nodeType(callee) === "MemberExpression") {
    const object = (callee as { object?: AstLikeNode }).object;
    const property = (callee as { property?: AstLikeNode }).property;

    const objectName = getAstName(object);
    const propertyName = getAstName(property);

    if (objectName === "axios") {
      return "axios";
    }

    if (objectName === "fetch") {
      return "fetch";
    }

    if (
      objectName === "api" &&
      ["get", "post", "put", "patch", "delete", "request"].includes(propertyName)
    ) {
      return "axios";
    }
  }

  return undefined;
}

function getAstName(node: AstLikeNode | undefined): string {
  if (!node) return "";

  const name = (node as { name?: unknown }).name;
  if (typeof name === "string") return name;

  const value = (node as { value?: unknown }).value;
  if (typeof value === "string" || typeof value === "number") return String(value);

  return "";
}

function reduceRequestSignals(signals: RequestSignal[]): RequestSignal[] {
  const seen = new Set<string>();
  const reduced: RequestSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.callee}:${signal.line}:${signal.column}:${signal.statement}`;
    if (seen.has(key)) continue;

    seen.add(key);
    reduced.push(signal);
  }

  return reduced;
}

function hasStatusCheck(lines: string[], request: RequestSignal): boolean {
  const callIndex = request.line - 1;

  const localWindow = lines
    .slice(callIndex, Math.min(lines.length, callIndex + RULE_SCORE_14))
    .join("\n");

  const beforeWindow = lines
    .slice(Math.max(0, callIndex - 6), callIndex + 1)
    .join("\n");

  if (STATUS_CHECK_RE.test(request.statement)) {
    return true;
  }

  if (STATUS_CHECK_RE.test(localWindow)) {
    return true;
  }

  if (STATUS_CHECK_RE.test(beforeWindow)) {
    return true;
  }

  if (request.assignedVariable) {
    const variableStatusRe = new RegExp(
      `\\b${escapeRegExp(request.assignedVariable)}\\s*\\.\\s*(ok|status|statusText)\\b|\\b${escapeRegExp(
        request.assignedVariable,
      )}\\s*\\.\\s*data\\b`,
      "i",
    );

    if (variableStatusRe.test(localWindow)) {
      return true;
    }
  }

  if (request.callee === "axios") {
    return hasExplicitAxiosNormalization(localWindow, beforeWindow);
  }

  return false;
}

function collectPositiveSignalsForRequest(
  filePath: string,
  request: RequestSignal,
  hasStatusCheckSignal: boolean,
): DetectionSignal[] {
  const signals: DetectionSignal[] = [
    { id: "direct-request", evidence: `${request.callee} request` },
  ];

  if (request.callee === "fetch") signals.push({ id: "fetch-response", evidence: "fetch returns a response object that needs status validation" });
  if (request.assignedVariable) signals.push({ id: "assigned-response", evidence: `response assigned to ${request.assignedVariable}` });
  if (!hasStatusCheckSignal) signals.push({ id: "no-status-check", evidence: "no nearby response.ok/status validation" });
  if (isApiRelevantPath(filePath)) signals.push({ id: "api-relevant-context", evidence: "file role/path is API, service, page, or component relevant" });

  return signals;
}

function collectNegativeSignalsForRequest(
  lines: string[],
  request: RequestSignal,
  hasStatusCheckSignal: boolean,
): DetectionSignal[] {
  const callIndex = request.line - 1;
  const localWindow = lines
    .slice(Math.max(0, callIndex - 8), Math.min(lines.length, callIndex + RULE_SCORE_16))
    .join("\n");
  const beforeWindow = lines
    .slice(Math.max(0, callIndex - 8), callIndex + 1)
    .join("\n");

  const signals: DetectionSignal[] = [];
  if (hasStatusCheckSignal) signals.push({ id: STATUS_CHECK_TEXT, evidence: "nearby status/ok validation exists" });
  if (request.callee === "axios" && hasExplicitAxiosNormalization(localWindow, beforeWindow)) {
    signals.push({ id: "axios-normalization", evidence: "axios errors/status behavior appears normalized" });
  }
  if (/\b(safeFetch|apiClient|requestJson|typedRequest|Result<)\b/.test(localWindow)) {
    signals.push({ id: "safe-wrapper", evidence: "request appears delegated to a safe client/result wrapper" });
  }
  if (/\b(useQuery|useSWR|useMutation|useInfiniteQuery)\b/.test(localWindow)) {
    signals.push({ id: "query-library", evidence: "query library manages request status/error state" });
  }

  return signals;
}

function isApiRelevantPath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/");
  return /(^|\/)(app\/api|pages\/api|api|services?|repositories?|lib|components?|pages|app)\//i.test(normalized);
}

function hasExplicitAxiosNormalization(
  localWindow: string,
  beforeWindow: string,
): boolean {
  const combined = `${beforeWindow}\n${localWindow}`;

  return (
    /\bvalidateStatus\s*:/.test(combined) ||
    /\baxios\.interceptors\.response\b/.test(combined) ||
    /\bisAxiosError\b/.test(combined) ||
    /\btry\s*\{[\s\S]*\bcatch\s*\(/.test(combined) ||
    (!AXIOS_STATUS_SAFE_RE.test(combined) && STATUS_CHECK_RE.test(combined))
  );
}

function collectStatement(lines: string[], startIndex: number): string {
  const collected: string[] = [];

  for (
    let index = startIndex;
    index < Math.min(lines.length, startIndex + 10);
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

function findAssignedVariable(line: string): string | undefined {
  const match = ASSIGNMENT_RE.exec(line);

  return match?.[1];
}

function inferConfidence(request: RequestSignal): Finding["confidence"] {
  if (request.callee === "fetch") {
    return "confirmed";
  }

  return "likely";
}

function buildEvidence(request: RequestSignal): string[] {
  const evidence = [
    `${request.callee}() call found at line ${request.line}.`,
    "No nearby response.ok or response.status check was detected.",
  ];

  if (request.assignedVariable) {
    evidence.push(
      `Response appears assigned to "${request.assignedVariable}" without a visible status validation path.`,
    );
  }

  return evidence;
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

function escapeRegExp(value: string): string {
  return value.replace(/[|\\{}()[\]^$+*?.]/g, "\\$&");
}
