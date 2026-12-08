import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";

const GRAPHQL_REQUEST_TEXT = "graphql-request";
const SUPERAGENT_TEXT = "superagent";
const NODE_HTTP_TEXT = "node-http";
const RULE_SCORE_12 = 12;
const RULE_SCORE_16 = 16;
const RULE_SCORE_18 = 18;
const RULE_SCORE_33 = 33;
const RULE_SCORE_40 = 40;
const RULE_SCORE_160 = 160;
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

type ExternalRequestSignal = {
  line: number;
  column: number;
  kind:
    | "fetch"
    | "axios"
    | "got"
    | "ky"
    | "superagent"
    | "node-http"
    | "graphql-request"
    | "unknown";
  statement: string;
  target?: string;
  evidence: string;
};

type TimeoutSignal = {
  line: number;
  kind:
    | "timeout-option"
    | "abort-controller"
    | "abort-signal-timeout"
    | "axios-timeout"
    | "got-timeout"
    | "ky-timeout"
    | "promise-race"
    | "shared-client";
  evidence: string;
};

const EXTERNAL_REQUEST_PATTERNS: Array<{
  kind: ExternalRequestSignal["kind"];
  pattern: RegExp;
  evidence: string;
}> = [
  {
    kind: "fetch",
    pattern: /\bfetch\s*\(/,
    evidence: "fetch() external request detected.",
  },
  {
    kind: "axios",
    pattern: /\baxios(?:\.[a-zA-Z]+)?\s*\(/,
    evidence: "axios request detected.",
  },
  {
    kind: "got",
    pattern: /\bgot(?:\.[a-zA-Z]+)?\s*\(/,
    evidence: "got request detected.",
  },
  {
    kind: "ky",
    pattern: /\bky(?:\.[a-zA-Z]+)?\s*\(/,
    evidence: "ky request detected.",
  },
  {
    kind: SUPERAGENT_TEXT,
    pattern: /\b(?:request|superagent)\s*\.\s*(get|post|put|patch|delete)\s*\(/,
    evidence: "superagent/request call detected.",
  },
  {
    kind: NODE_HTTP_TEXT,
    pattern: /\b(?:http|https)\s*\.\s*(request|get)\s*\(/,
    evidence: "node http/https request detected.",
  },
  {
    kind: GRAPHQL_REQUEST_TEXT,
    pattern: /\brequest\s*\([^)]*(gql|query|mutation)|\bGraphQLClient\s*\(/,
    evidence: "GraphQL request client call detected.",
  },
];

const TIMEOUT_PATTERNS: Array<{
  kind: TimeoutSignal["kind"];
  pattern: RegExp;
  evidence: string;
}> = [
  {
    kind: "timeout-option",
    pattern: /\btimeout\s*:\s*\d+|\btimeoutMs\s*:\s*\d+|\brequestTimeout\s*:\s*\d+/i,
    evidence: "Timeout option detected.",
  },
  {
    kind: "abort-controller",
    pattern: /\bnew\s+AbortController\s*\(|\bsignal\s*:/,
    evidence: "AbortController/signal timeout boundary detected.",
  },
  {
    kind: "abort-signal-timeout",
    pattern: /\bAbortSignal\s*\.\s*timeout\s*\(/,
    evidence: "AbortSignal.timeout() detected.",
  },
  {
    kind: "axios-timeout",
    pattern: /\baxios\.create\s*\([^)]*timeout\s*:|\btimeout\s*:\s*\d+/i,
    evidence: "Axios timeout configuration detected.",
  },
  {
    kind: "got-timeout",
    pattern: /\bgot(?:\.[a-zA-Z]+)?\s*\([^)]*\btimeout\s*:/,
    evidence: "got timeout configuration detected.",
  },
  {
    kind: "ky-timeout",
    pattern: /\bky(?:\.[a-zA-Z]+)?\s*\([^)]*\btimeout\s*:/,
    evidence: "ky timeout configuration detected.",
  },
  {
    kind: "promise-race",
    pattern: /\bPromise\.race\s*\(|\bsetTimeout\s*\(/,
    evidence: "Promise race or setTimeout timeout pattern detected.",
  },
  {
    kind: "shared-client",
    pattern: /\b(apiClient|httpClient|requestClient|fetcher|clientWithTimeout|withTimeout|timeoutFetch)\b/i,
    evidence: "Shared client/timeout helper signal detected.",
  },
];

const LOCAL_REQUEST_RE =
  /["'`](\/|\.\/|\.\.\/|#|mailto:|tel:|data:|blob:)/i;

const EXTERNAL_URL_RE =
  /["'`]https?:\/\/|process\.env\.[A-Z0-9_]*(URL|ENDPOINT|HOST|BASE)/i;

const TEST_PATH_RE =
  /(\.test|\.spec)\.(ts|tsx|js|jsx)$|\/(__tests__|tests)\//i;

const MOCK_PATH_RE =
  /\/(__mocks__|mocks|fixtures|fixture)\//i;

export const d010ExternalRequestWithoutTimeout: QualityRule = {
  id: "D-010",
  name: "External request without timeout",
  category: "api",
  defaultSeverity: "warning",
  defaultConfidence: "likely",
  maturity: "heuristic",
  appliesTo: {
    languages: ["typescript", "javascript", "tsx", "jsx"],
    roles: ["api_route", "route_handler", "service", "repository", "utility"],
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

      if (!source || !filePath) {
        continue;
      }

      if (shouldSkipFile(filePath, context)) {
        continue;
      }

      const requestSignals = findExternalRequestSignals(source);

      for (const requestSignal of requestSignals) {
        if (!isLikelyExternalRequest(requestSignal)) {
          continue;
        }

        const timeoutSignals = findTimeoutSignals(source, requestSignal);

        if (timeoutSignals.length > 0) {
          continue;
        }

        findings.push(
          createFinding({
            ruleId: d010ExternalRequestWithoutTimeout.id,
            ruleName: d010ExternalRequestWithoutTimeout.name,
            category: d010ExternalRequestWithoutTimeout.category,
            severity: d010ExternalRequestWithoutTimeout.defaultSeverity,
            confidence: inferConfidence(requestSignal),
            maturity: d010ExternalRequestWithoutTimeout.maturity,
            filePath,
            startLine: requestSignal.line,
            startColumn: requestSignal.column,
            title: "External request has no visible timeout boundary",
            problem:
              "This external request does not show a nearby timeout, abort signal, shared timeout client, or equivalent request-duration boundary.",
            evidence: buildEvidence(requestSignal),
            whyItMatters: d010ExternalRequestWithoutTimeout.docs.whyItMatters,
            recommendation:
              "Add a timeout boundary using AbortSignal.timeout(), AbortController, a client timeout option, or a shared request helper that applies timeouts consistently.",
            impactAreas: ["runtime", "maintainability", "testability", "performance"],
            dedupeKey: buildDedupeKey({
              ruleId: d010ExternalRequestWithoutTimeout.id,
              filePath,
              line: requestSignal.line,
              statement: requestSignal.statement,
            }),
            relatedFiles: [],
            tags: ["api", "external-request", "timeout-boundary"],
          }),
        );
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "External requests can hang or take longer than expected. Without a timeout boundary, runtime behavior becomes harder to reason about, tests become slower or flaky, and user-facing paths may wait indefinitely.",
    goodPattern:
      "Use AbortSignal.timeout(), AbortController, axios/got/ky timeout options, or a shared HTTP client that applies a default timeout.",
    badPattern:
      "Calling fetch(), axios(), got(), ky(), or another external request client without a visible timeout or shared client boundary.",
  },
};

export default d010ExternalRequestWithoutTimeout;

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

  return TEST_PATH_RE.test(normalizedPath) || MOCK_PATH_RE.test(normalizedPath);
}

function findExternalRequestSignals(source: string): ExternalRequestSignal[] {
  const lines = source.split(/\r?\n/);
  const signals: ExternalRequestSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);

    for (const pattern of EXTERNAL_REQUEST_PATTERNS) {
      const matchIndex = line.search(pattern.pattern);

      if (matchIndex === -1) {
        continue;
      }

      const statement = collectStatement(lines, index);

      signals.push({
        line: index + 1,
        column: Math.max(1, matchIndex + 1),
        kind: pattern.kind,
        statement,
        target: extractRequestTarget(statement),
        evidence: pattern.evidence,
      });
    }
  }

  return reduceRequestSignals(signals);
}

function findTimeoutSignals(
  source: string,
  requestSignal: ExternalRequestSignal,
): TimeoutSignal[] {
  const lines = source.split(/\r?\n/);
  const requestIndex = requestSignal.line - 1;

  const localWindow = lines
    .slice(Math.max(0, requestIndex - RULE_SCORE_12), Math.min(lines.length, requestIndex + RULE_SCORE_18))
    .join("\n");

  const signals: TimeoutSignal[] = [];

  for (const pattern of TIMEOUT_PATTERNS) {
    if (!pattern.pattern.test(localWindow)) {
      continue;
    }

    signals.push({
      line: requestSignal.line,
      kind: pattern.kind,
      evidence: pattern.evidence,
    });
  }

  return signals;
}

function isLikelyExternalRequest(signal: ExternalRequestSignal): boolean {
  if (LOCAL_REQUEST_RE.test(signal.statement)) {
    return false;
  }

  if (EXTERNAL_URL_RE.test(signal.statement)) {
    return true;
  }

  if (
    signal.kind === "axios" ||
    signal.kind === "got" ||
    signal.kind === "ky" ||
    signal.kind === SUPERAGENT_TEXT ||
    signal.kind === NODE_HTTP_TEXT ||
    signal.kind === GRAPHQL_REQUEST_TEXT
  ) {
    return true;
  }

  if (signal.kind === "fetch") {
    return !/fetch\s*\(\s*["'`]\/[^/"'`]/.test(signal.statement);
  }

  return true;
}

function inferConfidence(
  requestSignal: ExternalRequestSignal,
): Finding["confidence"] {
  if (EXTERNAL_URL_RE.test(requestSignal.statement)) {
    return "confirmed";
  }

  if (requestSignal.kind === "fetch" && !requestSignal.target) {
    return "possible";
  }

  return "likely";
}

function buildEvidence(requestSignal: ExternalRequestSignal): string[] {
  const evidence = [
    `${requestSignal.evidence} Line ${requestSignal.line}.`,
    "No nearby timeout option, AbortController, AbortSignal.timeout(), Promise.race timeout, or shared timeout client was detected.",
  ];

  if (requestSignal.target) {
    evidence.push(`Request target signal: ${requestSignal.target}.`);
  }

  return evidence;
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
      line.trim().endsWith(")")
    ) {
      break;
    }
  }

  return collected.join("\n");
}

function extractRequestTarget(statement: string): string | undefined {
  const stringMatch = /["'`]([^"'`]+)["'`]/.exec(statement);

  if (stringMatch?.[1]) {
    return stringMatch[1].slice(0, RULE_SCORE_160);
  }

  const envMatch = /(process\.env\.[A-Z0-9_]+)/i.exec(statement);

  if (envMatch?.[1]) {
    return envMatch[1];
  }

  return undefined;
}

function reduceRequestSignals(
  signals: ExternalRequestSignal[],
): ExternalRequestSignal[] {
  const seen = new Set<string>();
  const reduced: ExternalRequestSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.kind}:${signal.line}:${signal.target ?? ""}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    reduced.push(signal);
  }

  return reduced.slice(0, RULE_SCORE_40);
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

function stripLineComment(line: string): string {
  const commentIndex = line.indexOf("//");

  if (commentIndex === -1) {
    return line;
  }

  return line.slice(0, commentIndex);
}

function normalizeForHash(value: string): string {
  return value
    .replace(/\s+/g, " ")
    .replace(/['"`][^'"`]*['"`]/g, "<string>")
    .replace(/\d+/g, "<number>")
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
