import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
const EXPLICIT_MUTATION_NAME_TEXT = "explicit-mutation-name";
const REPOSITORY_MUTATION_TEXT = "repository-mutation";
const IDEMPOTENCY_SIGNAL_TEXT = "idempotency-signal";
const DATABASE_MUTATION_TEXT = "database-mutation";
const ACTION_MUTATION_TEXT = "action-mutation";
const ALLOWED_METHODS_TEXT = "allowed-methods";
const STATUS_RESPONSE_TEXT = "status-response";
const AXIOS_MUTATION_TEXT = "axios-mutation";
const METHOD_CHECK_TEXT = "method-check";
const TRY_CATCH_TEXT = "try-catch";
const RULE_SCORE_16 = 16;
const RULE_SCORE_18 = 18;
const RULE_SCORE_33 = 33;
const RULE_SCORE_50 = 50;
const RULE_SCORE_5381 = 5381;

const FETCH_MUTATION = "fetch-mutation";
const SUCCESS_RESULT = "success-result";
const ERROR_RESULT = "error-result";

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

type MutationSignal = {
  line: number;
  column: number;
  kind:
    | "fetch-mutation"
    | "axios-mutation"
    | "database-mutation"
    | "repository-mutation"
    | "action-mutation"
    | "unknown";
  method?: string;
  statement: string;
  evidence: string;
};

type HandlingSignal = {
  line: number;
  kind:
    | "method-check"
    | "allowed-methods"
    | "success-result"
    | "error-result"
    | "status-response"
    | "try-catch"
    | "idempotency-signal"
    | "explicit-mutation-name";
  evidence: string;
};

const MUTATING_HTTP_METHODS = ["POST", "PUT", "PATCH", "DELETE"];

const FETCH_MUTATION_RE =
  /\bfetch\s*\([^)]*(?:method\s*:\s*["'`](POST|PUT|PATCH|DELETE)["'`]|["'`](POST|PUT|PATCH|DELETE)["'`])/i;

const FETCH_GENERIC_RE = /\bfetch\s*\(/;

const AXIOS_MUTATION_RE =
  /\baxios\s*\.\s*(post|put|patch|delete)\s*\(|\baxios\s*\([^)]*method\s*:\s*["'`](post|put|patch|delete)["'`]/i;

const DATABASE_MUTATION_RE =
  /\b(prisma|db|database|supabase|mongoose|model)\s*\.\s*[a-zA-Z_$][\w$]*\s*\.\s*(create|update|delete|upsert|insert|save|remove)\s*\(|\bdb\s*\.\s*(insert|update|delete)\s*\(/i;

const REPOSITORY_MUTATION_RE =
  /\b(repository|repo|service)\s*\.\s*(create|update|delete|upsert|insert|save|remove|approve|reject|publish|archive)\w*\s*\(/i;

const ACTION_MUTATION_RE =
  /\b(create|update|delete|upsert|insert|save|remove|approve|reject|publish|archive|submit|send|process)[A-Z][A-Za-z0-9_]*\s*\(/;

const HANDLING_PATTERNS: Array<{
  kind: HandlingSignal["kind"];
  pattern: RegExp;
  evidence: string;
}> = [
  {
    kind: METHOD_CHECK_TEXT,
    pattern: /\b(?:request|req)\s*\.\s*method\b|\bmethod\s*===\s*["'`](POST|PUT|PATCH|DELETE)["'`]/i,
    evidence: "HTTP method check detected.",
  },
  {
    kind: ALLOWED_METHODS_TEXT,
    pattern: /\ballowedMethods\b|\bAllow\s*:|\b405\b|\bMethod Not Allowed\b/i,
    evidence: "Allowed-method handling detected.",
  },
  {
    kind: SUCCESS_RESULT,
    pattern: /\b(ok|success)\s*:\s*true\b|\breturn\s+.*(created|updated|deleted|saved|approved|rejected)\b/i,
    evidence: "Explicit success result detected.",
  },
  {
    kind: ERROR_RESULT,
    pattern: /\b(ok|success)\s*:\s*false\b|\breturn\s+.*(error|message|reason)\b|\bthrow\s+new\s+Error\b/i,
    evidence: "Explicit error/failure result detected.",
  },
  {
    kind: STATUS_RESPONSE_TEXT,
    pattern: /\bstatus\s*:\s*(200|201|202|204|400|404|409|422|500)\b|\bNextResponse\.json\s*\([^)]*,\s*\{\s*status\s*:/i,
    evidence: "Status response handling detected.",
  },
  {
    kind: TRY_CATCH_TEXT,
    pattern: /\btry\s*\{|\bcatch\s*\(|\.catch\s*\(/,
    evidence: "Try/catch or catch handler detected.",
  },
  {
    kind: IDEMPOTENCY_SIGNAL_TEXT,
    pattern: /\bidempotenc|dedupe|alreadyExists|conflict|409|upsert|unique/i,
    evidence: "Idempotency/conflict handling signal detected.",
  },
  {
    kind: EXPLICIT_MUTATION_NAME_TEXT,
    pattern: /\b(create|update|delete|upsert|insert|save|remove|approve|reject|publish|archive)[A-Z][A-Za-z0-9_]*(Result|Response|Mutation|Command)\b/i,
    evidence: "Explicit mutation result/command naming detected.",
  },
];

const ROUTE_HANDLER_RE =
  /^\s*export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE)\s*\(|^\s*export\s+const\s+(GET|POST|PUT|PATCH|DELETE)\s*=/;

const TEST_PATH_RE =
  /(\.test|\.spec)\.(ts|tsx|js|jsx)$|\/(__tests__|tests)\//i;

export const d011UnclearMutationMethodHandling: QualityRule = {
  id: "D-011",
  name: "Unclear mutation method handling",
  category: "api",
  defaultSeverity: "warning",
  defaultConfidence: "likely",
  maturity: "heuristic",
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

      if (!source || !filePath) {
        continue;
      }

      if (shouldSkipFile(filePath, context)) {
        continue;
      }

      const mutationSignals = findMutationSignals(source);

      for (const mutationSignal of mutationSignals) {
        const handlingSignals = findNearbyHandlingSignals(source, mutationSignal);

        if (hasClearMutationHandling(mutationSignal, handlingSignals, source)) {
          continue;
        }

        findings.push(
          createFinding({
            ruleId: d011UnclearMutationMethodHandling.id,
            ruleName: d011UnclearMutationMethodHandling.name,
            category: d011UnclearMutationMethodHandling.category,
            severity: d011UnclearMutationMethodHandling.defaultSeverity,
            confidence: inferConfidence(mutationSignal, handlingSignals, filePath),
            maturity: d011UnclearMutationMethodHandling.maturity,
            filePath,
            startLine: mutationSignal.line,
            startColumn: mutationSignal.column,
            title: "Mutation path has unclear method/result handling",
            problem:
              "This mutation path appears to change data without a clear method boundary, success/failure result shape, status response, or conflict/idempotency handling signal.",
            evidence: buildEvidence(mutationSignal, handlingSignals),
            whyItMatters: d011UnclearMutationMethodHandling.docs.whyItMatters,
            recommendation:
              "Make the mutation contract explicit: use the correct mutation method, return a predictable success/error result, handle expected conflict/empty cases, and keep mutation behavior behind a clear service or API boundary.",
            impactAreas: ["data-integrity", "maintainability", "testability"],
            dedupeKey: buildDedupeKey({
              ruleId: d011UnclearMutationMethodHandling.id,
              filePath,
              line: mutationSignal.line,
              statement: mutationSignal.statement,
            }),
            relatedFiles: [],
            tags: ["api", "mutation", "data-boundary", "unclear-contract"],
          }),
        );
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Mutation paths need a clear contract because they change project state. If the method, success result, failure result, and expected conflict behavior are unclear, callers must guess what happened after the operation.",
    goodPattern:
      "Use explicit POST/PUT/PATCH/DELETE behavior, return a normalized mutation result, and handle expected empty/conflict/failure cases consistently.",
    badPattern:
      "A route, service, or UI path performs create/update/delete behavior but returns vague data, mixes result shapes, or hides method/result expectations.",
  },
};

export default d011UnclearMutationMethodHandling;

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

  return TEST_PATH_RE.test(filePath.replace(/\\/g, "/"));
}

function findMutationSignals(source: string): MutationSignal[] {
  const lines = source.split(/\r?\n/);
  const signals: MutationSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);
    const statement = collectStatement(lines, index);

    addMutationSignalIfMatches({
      signals,
      line,
      statement,
      lineNumber: index + 1,
      kind: FETCH_MUTATION,
      pattern: FETCH_MUTATION_RE,
      evidence: "fetch() mutation request detected.",
      method: extractHttpMethod(statement),
    });

    if (FETCH_GENERIC_RE.test(line) && looksLikeMutationFetch(statement)) {
      addMutationSignalIfMatches({
        signals,
        line,
        statement,
        lineNumber: index + 1,
        kind: FETCH_MUTATION,
        pattern: FETCH_GENERIC_RE,
        evidence: "fetch() call appears to perform a mutation.",
        method: extractHttpMethod(statement),
      });
    }

    addMutationSignalIfMatches({
      signals,
      line,
      statement,
      lineNumber: index + 1,
      kind: AXIOS_MUTATION_TEXT,
      pattern: AXIOS_MUTATION_RE,
      evidence: "axios mutation request detected.",
      method: extractHttpMethod(statement),
    });

    addMutationSignalIfMatches({
      signals,
      line,
      statement,
      lineNumber: index + 1,
      kind: DATABASE_MUTATION_TEXT,
      pattern: DATABASE_MUTATION_RE,
      evidence: "Database mutation call detected.",
    });

    addMutationSignalIfMatches({
      signals,
      line,
      statement,
      lineNumber: index + 1,
      kind: REPOSITORY_MUTATION_TEXT,
      pattern: REPOSITORY_MUTATION_RE,
      evidence: "Repository/service mutation call detected.",
    });

    addMutationSignalIfMatches({
      signals,
      line,
      statement,
      lineNumber: index + 1,
      kind: ACTION_MUTATION_TEXT,
      pattern: ACTION_MUTATION_RE,
      evidence: "Mutation-like action/function call detected.",
    });
  }

  return reduceMutationSignals(signals);
}

function addMutationSignalIfMatches(input: {
  signals: MutationSignal[];
  line: string;
  statement: string;
  lineNumber: number;
  kind: MutationSignal["kind"];
  pattern: RegExp;
  evidence: string;
  method?: string;
}): void {
  const matchIndex = input.line.search(input.pattern);

  if (matchIndex === -1) {
    return;
  }

  input.signals.push({
    line: input.lineNumber,
    column: Math.max(1, matchIndex + 1),
    kind: input.kind,
    method: input.method,
    statement: input.statement,
    evidence: input.evidence,
  });
}

function findNearbyHandlingSignals(
  source: string,
  mutationSignal: MutationSignal,
): HandlingSignal[] {
  const lines = source.split(/\r?\n/);
  const mutationIndex = mutationSignal.line - 1;

  const windowStart = Math.max(0, mutationIndex - 10);
  const windowEnd = Math.min(lines.length, mutationIndex + RULE_SCORE_18);
  const windowLines = lines.slice(windowStart, windowEnd);

  const signals: HandlingSignal[] = [];

  for (let index = 0; index < windowLines.length; index += 1) {
    const line = stripLineComment(windowLines[index] ?? "");
    const absoluteLine = windowStart + index + 1;

    for (const pattern of HANDLING_PATTERNS) {
      if (!pattern.pattern.test(line)) {
        continue;
      }

      signals.push({
        line: absoluteLine,
        kind: pattern.kind,
        evidence: pattern.evidence,
      });
    }
  }

  return reduceHandlingSignals(signals);
}

function hasClearMutationHandling(
  mutationSignal: MutationSignal,
  handlingSignals: HandlingSignal[],
  source: string,
): boolean {
  const handlingKinds = new Set(handlingSignals.map((signal) => signal.kind));

  const hasResultContract =
    handlingKinds.has(SUCCESS_RESULT) && handlingKinds.has(ERROR_RESULT);

  const hasRouteStatus =
    handlingKinds.has(STATUS_RESPONSE_TEXT) &&
    (handlingKinds.has(SUCCESS_RESULT) || handlingKinds.has(ERROR_RESULT));

  const hasMethodBoundary =
    Boolean(mutationSignal.method) ||
    handlingKinds.has(METHOD_CHECK_TEXT) ||
    handlingKinds.has(ALLOWED_METHODS_TEXT) ||
    exportedRouteMethodMatchesMutation(source);

  const hasOperationalHandling =
    handlingKinds.has(TRY_CATCH_TEXT) ||
    handlingKinds.has(IDEMPOTENCY_SIGNAL_TEXT) ||
    handlingKinds.has(EXPLICIT_MUTATION_NAME_TEXT);

  if (mutationSignal.kind === DATABASE_MUTATION_TEXT || mutationSignal.kind === REPOSITORY_MUTATION_TEXT) {
    return hasResultContract || (hasOperationalHandling && handlingSignals.length >= 2);
  }

  if (mutationSignal.kind === FETCH_MUTATION || mutationSignal.kind === AXIOS_MUTATION_TEXT) {
    return hasMethodBoundary && (hasResultContract || hasRouteStatus || hasOperationalHandling);
  }

  return hasResultContract && hasOperationalHandling;
}

function exportedRouteMethodMatchesMutation(source: string): boolean {
  const match = ROUTE_HANDLER_RE.exec(source);

  if (!match) {
    return false;
  }

  const method = match[1] ?? match[2];

  return Boolean(method && MUTATING_HTTP_METHODS.includes(method.toUpperCase()));
}

function looksLikeMutationFetch(statement: string): boolean {
  return (
    /method\s*:\s*["'`](POST|PUT|PATCH|DELETE)["'`]/i.test(statement) ||
    /\/(create|update|delete|save|submit|approve|reject|archive|publish)\b/i.test(statement)
  );
}

function extractHttpMethod(statement: string): string | undefined {
  const methodMatch =
    /method\s*:\s*["'`](POST|PUT|PATCH|DELETE)["'`]/i.exec(statement) ??
    /\baxios\s*\.\s*(post|put|patch|delete)\s*\(/i.exec(statement);

  const method = methodMatch?.[1];

  return method ? method.toUpperCase() : undefined;
}

function inferConfidence(
  mutationSignal: MutationSignal,
  handlingSignals: HandlingSignal[],
  filePath: string,
): Finding["confidence"] {
  const normalizedPath = filePath.toLowerCase();

  if (
    mutationSignal.kind === DATABASE_MUTATION_TEXT &&
    handlingSignals.length === 0
  ) {
    return "confirmed";
  }

  if (
    normalizedPath.includes("/api/") ||
    normalizedPath.endsWith("/route.ts") ||
    normalizedPath.endsWith("/route.js")
  ) {
    return "likely";
  }

  if (mutationSignal.kind === ACTION_MUTATION_TEXT) {
    return "possible";
  }

  return "likely";
}

function buildEvidence(
  mutationSignal: MutationSignal,
  handlingSignals: HandlingSignal[],
): string[] {
  const evidence = [
    `${mutationSignal.evidence} Line ${mutationSignal.line}.`,
  ];

  if (mutationSignal.method) {
    evidence.push(`Mutation method signal: ${mutationSignal.method}.`);
  } else {
    evidence.push("No explicit mutation method signal was detected near the operation.");
  }

  if (handlingSignals.length === 0) {
    evidence.push(
      "No nearby success/error result, status response, try/catch, idempotency/conflict, or explicit mutation result signal was detected.",
    );
  } else {
    evidence.push(
      `Nearby handling signals are incomplete: ${[
        ...new Set(handlingSignals.map((signal) => signal.kind)),
      ].join(", ")}.`,
    );
  }

  return evidence;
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
      line.includes("});") ||
      line.includes("})") ||
      line.trim().endsWith(")")
    ) {
      break;
    }
  }

  return collected.join("\n");
}

function reduceMutationSignals(signals: MutationSignal[]): MutationSignal[] {
  const seen = new Set<string>();
  const reduced: MutationSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.kind}:${signal.line}:${signal.method ?? ""}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    reduced.push(signal);
  }

  return reduced.slice(0, RULE_SCORE_50);
}

function reduceHandlingSignals(signals: HandlingSignal[]): HandlingSignal[] {
  const seen = new Set<string>();
  const reduced: HandlingSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.kind}:${signal.line}`;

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
