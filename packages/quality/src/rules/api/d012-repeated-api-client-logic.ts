import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
import { createWave3Finding } from "../shared/wave3-detection-support";

const BASE_URL_CONSTRUCTION_TEXT = "base-url-construction";
const HEADERS_CONSTRUCTION_TEXT = "headers-construction";
const QUERY_STRING_BUILDER_TEXT = "query-string-builder";
const ERROR_NORMALIZATION_MESSAGE = "error-normalization";
const STATUS_HANDLING_TEXT = "status-handling";
const REQUEST_OPTIONS_TEXT = "request-options";
const FETCH_WRAPPER_TEXT = "fetch-wrapper";
const JSON_PARSING_TEXT = "json-parsing";
const AUTH_HEADER_TEXT = "auth-header";
const RULE_SCORE_12 = 12;
const RULE_SCORE_16 = 16;
const RULE_SCORE_20 = 20;
const RULE_SCORE_33 = 33;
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

type ApiClientLogicSignal = {
  filePath: string;
  line: number;
  column: number;
  kind:
    | "fetch-wrapper"
    | "base-url-construction"
    | "headers-construction"
    | "json-parsing"
    | "status-handling"
    | "error-normalization"
    | "auth-header"
    | "query-string-builder"
    | "request-options";
  fingerprint: string;
  statement: string;
  evidence: string;
};

type RepeatedLogicGroup = {
  kind: ApiClientLogicSignal["kind"];
  fingerprint: string;
  signals: ApiClientLogicSignal[];
};

const TEST_PATH_RE =
  /(\.test|\.spec)\.(ts|tsx|js|jsx)$|\/(__tests__|tests)\//i;

const GENERATED_PATH_RE =
  /\/(__generated__|generated)\//i;

const API_CLIENT_PATTERNS: Array<{
  kind: ApiClientLogicSignal["kind"];
  pattern: RegExp;
  evidence: string;
}> = [
  {
    kind: FETCH_WRAPPER_TEXT,
    pattern: /\bfetch\s*\([^)]*(?:method|headers|body|JSON\.stringify|credentials|cache|next)\s*:/i,
    evidence: "Custom fetch request options are built inline.",
  },
  {
    kind: BASE_URL_CONSTRUCTION_TEXT,
    pattern: /\b(process\.env\.[A-Z0-9_]*(?:URL|ENDPOINT|HOST|BASE)|baseUrl|baseURL|apiUrl|apiURL)\b/i,
    evidence: "API base URL construction appears inline.",
  },
  {
    kind: HEADERS_CONSTRUCTION_TEXT,
    pattern: /\bheaders\s*:\s*\{[\s\S]*(?:Content-Type|Authorization|Accept)\b/i,
    evidence: "Request headers are constructed inline.",
  },
  {
    kind: JSON_PARSING_TEXT,
    pattern: /\b(?:response|res|result)\s*\.\s*json\s*\(\s*\)/i,
    evidence: "Response JSON parsing appears inline.",
  },
  {
    kind: STATUS_HANDLING_TEXT,
    pattern: /\b(?:response|res|result)\s*\.\s*(ok|status|statusText)\b|throw\s+new\s+Error/i,
    evidence: "Response status/error handling appears inline.",
  },
  {
    kind: ERROR_NORMALIZATION_MESSAGE,
    pattern: /\bcatch\s*\([^)]*(?:error|err|e)[^)]*\)[\s\S]{0,120}\b(message|error|reason|cause)\b/i,
    evidence: "Error normalization appears inline.",
  },
  {
    kind: AUTH_HEADER_TEXT,
    pattern: /\bAuthorization\s*:\s*["'`]Bearer|\bBearer\s+\$\{|\bauthorization\s*:/i,
    evidence: "Authorization header logic appears inline.",
  },
  {
    kind: QUERY_STRING_BUILDER_TEXT,
    pattern: /\bURLSearchParams\s*$begin:math:text$\|\\\.searchParams\\\.append\\s\*\\\(\|\\bqueryString\\b\|\\btoString\\s\*\\\(\\s\*$end:math:text$\s*\)/i,
    evidence: "Query-string construction appears inline.",
  },
  {
    kind: REQUEST_OPTIONS_TEXT,
    pattern: /\b(method|credentials|cache|next|signal|mode|redirect)\s*:\s*["'`{]/i,
    evidence: "Request options are configured inline.",
  },
];

const CENTRAL_CLIENT_HINT_RE =
  /createApiClient|apiClient|httpClient|requestClient|fetcher|withTimeout|requestJson|jsonRequest|client\.request/i;

export const d012RepeatedApiClientLogic: QualityRule = {
  id: "D-012",
  name: "Repeated API client logic",
  category: "api",
  defaultSeverity: "warning",
  defaultConfidence: "likely",
  maturity: "heuristic",
  appliesTo: {
    languages: ["typescript", "javascript", "tsx", "jsx"],
    roles: ["api_route", "route_handler", "service", "repository", "ui_component", "page", "utility"],
  },
  requiresAst: false,
  supportsSingleFile: false,
  supportsCrossFile: true,
  detect(context): Finding[] {
    const findings: Finding[] = [];
    const parsedFiles = getParsedFiles(context);

    const allSignals: ApiClientLogicSignal[] = [];

    for (const file of parsedFiles) {
      const source = getSource(file);
      const filePath = getFilePath(file);

      if (!source || !filePath) {
        continue;
      }

      if (shouldSkipFile(filePath, context)) {
        continue;
      }

      if (isLikelyCentralApiClient(filePath, source)) {
        continue;
      }

      allSignals.push(...findApiClientLogicSignals(filePath, source));
    }

    const repeatedGroups = findRepeatedGroups(allSignals);

    for (const group of repeatedGroups) {
      const firstSignal = group.signals[0];

      if (!firstSignal) {
        continue;
      }

      const finding = createWave3Finding({
          ruleId: d012RepeatedApiClientLogic.id,
          ruleName: d012RepeatedApiClientLogic.name,
          category: d012RepeatedApiClientLogic.category,
          positiveSignals: [
            {
              id: "repeated_across_files",
              evidence: `${formatKind(group.kind)} repeats across ${uniqueSorted(group.signals.map((signal) => signal.filePath)).length} file(s).`,
            },
          ],
          severity: d012RepeatedApiClientLogic.defaultSeverity,
          confidence: inferConfidence(group),
          maturity: d012RepeatedApiClientLogic.maturity,
          filePath: firstSignal.filePath,
          startLine: firstSignal.line,
          startColumn: firstSignal.column,
          title: "API client logic is repeated across files",
          problem:
            "The same API request/client behavior appears to be repeated in multiple files instead of being centralized in a shared client or request helper.",
          evidence: buildEvidence(group),
          whyItMatters: d012RepeatedApiClientLogic.docs.whyItMatters,
          recommendation:
            "Move repeated request setup, headers, status handling, JSON parsing, and error normalization into a shared API client or request helper. Keep feature files focused on the specific endpoint and data shape.",
          impactAreas: ["maintainability", "testability", "developer-experience"],
          dedupeKey: buildDedupeKey({
            ruleId: d012RepeatedApiClientLogic.id,
            kind: group.kind,
            fingerprint: group.fingerprint,
          }),
          relatedFiles: uniqueSorted(group.signals.map((signal) => signal.filePath)).filter(
            (filePath) => filePath !== firstSignal.filePath,
          ),
          tags: ["api", "duplicate-logic", "api-client", "cross-file"],
        });

      if (finding) findings.push(finding);
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Repeated API client logic causes small behavior differences across the app. Over time, headers, timeouts, status handling, JSON parsing, and error normalization drift, which makes failures harder to debug and callers harder to test.",
    goodPattern:
      "Use one shared API client/helper for repeated request setup and let feature code provide only endpoint-specific input.",
    badPattern:
      "Many files build fetch/axios options, headers, response parsing, and error normalization independently.",
  },
};

export default d012RepeatedApiClientLogic;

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

function isLikelyCentralApiClient(filePath: string, source: string): boolean {
  const normalizedPath = filePath.replace(/\\/g, "/").toLowerCase();

  return (
    normalizedPath.includes("/api-client") ||
    normalizedPath.includes("/http-client") ||
    normalizedPath.includes("/request-client") ||
    normalizedPath.includes("/fetcher") ||
    normalizedPath.includes("/client/") ||
    CENTRAL_CLIENT_HINT_RE.test(source)
  );
}

function findApiClientLogicSignals(
  filePath: string,
  source: string,
): ApiClientLogicSignal[] {
  const lines = source.split(/\r?\n/);
  const signals: ApiClientLogicSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);

    for (const pattern of API_CLIENT_PATTERNS) {
      const matchIndex = line.search(pattern.pattern);

      if (matchIndex === -1) {
        continue;
      }

      const statement = collectStatement(lines, index);
      const fingerprint = fingerprintStatement(pattern.kind, statement);

      signals.push({
        filePath,
        line: index + 1,
        column: Math.max(1, matchIndex + 1),
        kind: pattern.kind,
        fingerprint,
        statement,
        evidence: pattern.evidence,
      });
    }
  }

  return reduceSignals(signals);
}

function findRepeatedGroups(
  signals: ApiClientLogicSignal[],
): RepeatedLogicGroup[] {
  const byKey = new Map<string, ApiClientLogicSignal[]>();

  for (const signal of signals) {
    const key = `${signal.kind}:${signal.fingerprint}`;
    const existing = byKey.get(key) ?? [];
    existing.push(signal);
    byKey.set(key, existing);
  }

  return [...byKey.entries()]
    .map(([key, groupSignals]) => {
      const [kind, fingerprint] = key.split(":") as [
        ApiClientLogicSignal["kind"],
        string,
      ];

      return {
        kind,
        fingerprint,
        signals: groupSignals,
      };
    })
    .filter((group) => {
      const uniqueFiles = new Set(group.signals.map((signal) => signal.filePath));

      if (uniqueFiles.size >= 3) {
        return true;
      }

      if (uniqueFiles.size >= 2 && group.signals.length >= 4) {
        return true;
      }

      return false;
    })
    .sort((left, right) => {
      const fileDifference =
        new Set(right.signals.map((signal) => signal.filePath)).size -
        new Set(left.signals.map((signal) => signal.filePath)).size;

      if (fileDifference !== 0) {
        return fileDifference;
      }

      return right.signals.length - left.signals.length;
    })
    .slice(0, RULE_SCORE_20);
}

function inferConfidence(group: RepeatedLogicGroup): Finding["confidence"] {
  const uniqueFileCount = new Set(group.signals.map((signal) => signal.filePath)).size;

  if (uniqueFileCount >= 4) {
    return "confirmed";
  }

  if (uniqueFileCount >= 3) {
    return "likely";
  }

  return "possible";
}

function buildEvidence(group: RepeatedLogicGroup): string[] {
  const uniqueFiles = uniqueSorted(group.signals.map((signal) => signal.filePath));
  const evidence = [
    `${formatKind(group.kind)} appears repeatedly in ${uniqueFiles.length} file(s).`,
  ];

  for (const filePath of uniqueFiles.slice(0, 8)) {
    const firstSignalForFile = group.signals.find(
      (signal) => signal.filePath === filePath,
    );

    evidence.push(
      `${filePath}:${firstSignalForFile?.line ?? "?"} - ${
        firstSignalForFile?.evidence ?? "Repeated API client logic."
      }`,
    );
  }

  if (uniqueFiles.length > 8) {
    evidence.push(`... ${uniqueFiles.length - 8} more file(s).`);
  }

  return evidence;
}

function formatKind(kind: ApiClientLogicSignal["kind"]): string {
  switch (kind) {
    case FETCH_WRAPPER_TEXT:
      return "Inline fetch request setup";

    case BASE_URL_CONSTRUCTION_TEXT:
      return "Base URL construction";

    case HEADERS_CONSTRUCTION_TEXT:
      return "Header construction";

    case JSON_PARSING_TEXT:
      return "JSON response parsing";

    case STATUS_HANDLING_TEXT:
      return "Status/error handling";

    case ERROR_NORMALIZATION_MESSAGE:
      return "Error normalization";

    case AUTH_HEADER_TEXT:
      return "Authorization header setup";

    case QUERY_STRING_BUILDER_TEXT:
      return "Query-string construction";

    case REQUEST_OPTIONS_TEXT:
      return "Request option configuration";

    default:
      return assertNeverKind(kind);
  }
}

function fingerprintStatement(
  kind: ApiClientLogicSignal["kind"],
  statement: string,
): string {
  const normalized = statement
    .replace(/['"`][^'"`]*['"`]/g, "<string>")
    .replace(/\d+/g, "<number>")
    .replace(/[a-zA-Z_$][\w$]*Id\b/g, "<id>")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

  if (kind === BASE_URL_CONSTRUCTION_TEXT) {
    return BASE_URL_CONSTRUCTION_TEXT;
  }

  if (kind === HEADERS_CONSTRUCTION_TEXT) {
    const headerNames = [...normalized.matchAll(/\b(content-type|authorization|accept|x-[a-z0-9-]+)\b/g)]
      .map((match) => match[1])
      .filter((value): value is string => Boolean(value));

    return `headers:${uniqueSorted(headerNames).join(",") || "generic"}`;
  }

  if (kind === JSON_PARSING_TEXT) {
    return JSON_PARSING_TEXT;
  }

  if (kind === STATUS_HANDLING_TEXT) {
    return normalized.includes(".ok")
      ? "status-ok"
      : normalized.includes(".status")
        ? "status-code"
        : "status-throw";
  }

  if (kind === AUTH_HEADER_TEXT) {
    return AUTH_HEADER_TEXT;
  }

  if (kind === QUERY_STRING_BUILDER_TEXT) {
    return QUERY_STRING_BUILDER_TEXT;
  }

  if (kind === REQUEST_OPTIONS_TEXT) {
    const optionNames = [...normalized.matchAll(/\b(method|credentials|cache|next|signal|mode|redirect)\s*:/g)]
      .map((match) => match[1])
      .filter((value): value is string => Boolean(value));

    return `options:${uniqueSorted(optionNames).join(",") || "generic"}`;
  }

  return stableHash(normalized).slice(0, RULE_SCORE_12);
}

function reduceSignals(signals: ApiClientLogicSignal[]): ApiClientLogicSignal[] {
  const seen = new Set<string>();
  const reduced: ApiClientLogicSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.filePath}:${signal.line}:${signal.kind}:${signal.fingerprint}`;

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
      line.trim().endsWith(")")
    ) {
      break;
    }
  }

  return collected.join("\n");
}

function buildDedupeKey(input: {
  ruleId: string;
  kind: ApiClientLogicSignal["kind"];
  fingerprint: string;
}): string {
  return [
    input.ruleId,
    input.kind,
    stableHash(input.fingerprint),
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

function assertNeverKind(value: never): never {
  throw new Error(`Unsupported API client logic kind: ${String(value)}`);
}
