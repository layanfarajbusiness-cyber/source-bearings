import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";

const RULE_SCORE_16 = 16;
const RULE_SCORE_33 = 33;
const RULE_SCORE_55 = 55;
const RULE_SCORE_80 = 80;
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

type BusinessLogicSignal = {
  line: number;
  column: number;
  kind:
    | "loop"
    | "complex-conditional"
    | "calculation"
    | "mapping"
    | "database-query"
    | "business-branch"
    | "long-handler"
    | "multi-step-mutation";
  evidence: string;
  weight: number;
};

type HandlerBlock = {
  name: string;
  startLine: number;
  endLine: number;
  source: string;
};

const ROUTE_HANDLER_RE =
  /^\s*export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s*\(|^\s*export\s+const\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s*=/;

const LOOP_RE = /\b(for|forEach|while|map|reduce|filter)\s*\(/;
const DATABASE_RE =
  /\b(prisma|db|database|supabase|mongoose|model|repository)\s*\.\s*[a-zA-Z_$][\w$]*\s*\(/i;
const CALCULATION_RE =
  /[a-zA-Z_$][\w$]*\s*=\s*[^;\n]*(\+|-|\*|\/|%)[^;\n]*|Math\.[a-zA-Z]+|\bcalculate[A-Z]/;
const BUSINESS_BRANCH_RE =
  /\b(status|role|plan|tier|subscription|order|invoice|payment|approval|workflow|state|type)\b[^;\n]*(===|!==|==|!=|>|<|>=|<=)/i;
const MUTATION_RE =
  /\b(create|update|delete|upsert|insert|save|set|assign|push|send|publish|approve|reject|calculate|process)[A-Z_a-z0-9]*\s*\(/;
const SERVICE_DELEGATION_RE =
  /\b(service|useCase|interactor|controller|repository)\s*\.\s*[a-zA-Z_$][\w$]*\s*\(|\b[a-zA-Z_$][\w$]*(Service|UseCase|Interactor|Repository)\s*\./;

export const d004BusinessLogicInRouteHandler: QualityRule = {
  id: "D-004",
  name: "Business logic in route handler",
  category: "api",
  defaultSeverity: "warning",
  defaultConfidence: "likely",
  maturity: "heuristic",
  appliesTo: {
    languages: ["typescript", "javascript", "tsx", "jsx"],
    roles: ["api_route", "route_handler"],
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

      if (!isRouteHandlerPath(filePath) && !looksLikeRouteHandler(source)) {
        continue;
      }

      const handlers = findHandlerBlocks(source);

      for (const handler of handlers) {
        const signals = detectBusinessLogicSignals(handler);

        if (!hasEnoughBusinessLogic(signals, handler)) {
          continue;
        }

        const firstSignal = signals[0];

        findings.push(
          createFinding({
            ruleId: d004BusinessLogicInRouteHandler.id,
            ruleName: d004BusinessLogicInRouteHandler.name,
            category: d004BusinessLogicInRouteHandler.category,
            severity: d004BusinessLogicInRouteHandler.defaultSeverity,
            confidence: inferConfidence(signals, handler),
            maturity: d004BusinessLogicInRouteHandler.maturity,
            filePath,
            startLine: firstSignal?.line ?? handler.startLine,
            startColumn: firstSignal?.column ?? 1,
            endLine: handler.endLine,
            title: "Route handler contains business logic",
            problem:
              "This route handler appears to contain business rules or multi-step decision logic instead of staying as a thin HTTP boundary.",
            evidence: buildEvidence(signals, handler),
            whyItMatters: d004BusinessLogicInRouteHandler.docs.whyItMatters,
            recommendation:
              "Move business rules into a service/use-case function. Keep the route handler focused on request parsing, calling the service, and returning a normalized response.",
            impactAreas: ["architecture", "maintainability", "testability"],
            dedupeKey: buildDedupeKey({
              ruleId: d004BusinessLogicInRouteHandler.id,
              filePath,
              handlerName: handler.name,
              startLine: handler.startLine,
              evidence: signals.map((signal) => signal.evidence),
            }),
            relatedFiles: [],
            tags: ["api", "route-handler", "mixed-responsibilities", "layer-boundary"],
          }),
        );
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Route handlers are easier to test and maintain when they stay thin. If business rules live inside the HTTP layer, the same behavior becomes harder to reuse, harder to test without HTTP setup, and easier to break during API changes.",
    goodPattern:
      "Route handler parses the request, calls a service/use-case, and converts the result into a response.",
    badPattern:
      "Route handler performs calculations, workflow decisions, database orchestration, data mapping, and response creation all in one function.",
  },
};

export default d004BusinessLogicInRouteHandler;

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

function isRouteHandlerPath(filePath: string): boolean {
  const normalizedPath = filePath.toLowerCase();

  return (
    normalizedPath.includes("/api/") ||
    normalizedPath.endsWith("/route.ts") ||
    normalizedPath.endsWith("/route.tsx") ||
    normalizedPath.endsWith("/route.js") ||
    normalizedPath.endsWith("/route.jsx")
  );
}

function looksLikeRouteHandler(source: string): boolean {
  return source.split(/\r?\n/).some((line) => ROUTE_HANDLER_RE.test(line));
}

function findHandlerBlocks(source: string): HandlerBlock[] {
  const lines = source.split(/\r?\n/);
  const handlers: HandlerBlock[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const match = ROUTE_HANDLER_RE.exec(line);

    if (!match) {
      continue;
    }

    const name = match[1] ?? match[2] ?? "handler";
    const endIndex = findBlockEndLine(lines, index);
    const blockLines = lines.slice(index, endIndex + 1);

    handlers.push({
      name,
      startLine: index + 1,
      endLine: endIndex + 1,
      source: blockLines.join("\n"),
    });

    index = endIndex;
  }

  return handlers;
}

function findBlockEndLine(lines: string[], startIndex: number): number {
  let depth = 0;
  let started = false;

  for (let index = startIndex; index < lines.length; index += 1) {
    const line = stripLineComment(lines[index] ?? "");

    for (const char of line) {
      if (char === "{") {
        depth += 1;
        started = true;
      } else if (char === "}") {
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

  return Math.min(lines.length - 1, startIndex + RULE_SCORE_80);
}

function detectBusinessLogicSignals(handler: HandlerBlock): BusinessLogicSignal[] {
  const lines = handler.source.split(/\r?\n/);
  const signals: BusinessLogicSignal[] = [];

  if (lines.length >= RULE_SCORE_55) {
    signals.push({
      line: handler.startLine,
      column: 1,
      kind: "long-handler",
      evidence: `Handler ${handler.name} is ${lines.length} lines long.`,
      weight: 3,
    });
  }

  let conditionalCount = 0;
  let mutationCount = 0;

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);
    const absoluteLine = handler.startLine + index;

    if (line.trim().length === 0) {
      continue;
    }

    if (/\bif\s*\(|\bswitch\s*\(/.test(line)) {
      conditionalCount += 1;
    }

    if (LOOP_RE.test(line)) {
      signals.push({
        line: absoluteLine,
        column: Math.max(1, rawLine.search(LOOP_RE) + 1),
        kind: "loop",
        evidence: "Loop or collection transformation found inside route handler.",
        weight: 2,
      });
    }

    if (DATABASE_RE.test(line)) {
      signals.push({
        line: absoluteLine,
        column: Math.max(1, rawLine.search(DATABASE_RE) + 1),
        kind: "database-query",
        evidence: "Database/repository call appears directly inside route handler.",
        weight: 2,
      });
    }

    if (CALCULATION_RE.test(line)) {
      signals.push({
        line: absoluteLine,
        column: Math.max(1, rawLine.search(CALCULATION_RE) + 1),
        kind: "calculation",
        evidence: "Calculation or derived business value appears inside route handler.",
        weight: 2,
      });
    }

    if (BUSINESS_BRANCH_RE.test(line)) {
      signals.push({
        line: absoluteLine,
        column: Math.max(1, rawLine.search(BUSINESS_BRANCH_RE) + 1),
        kind: "business-branch",
        evidence: "Business-like branching based on status/role/type/state appears inside route handler.",
        weight: 2,
      });
    }

    if (MUTATION_RE.test(line) && !SERVICE_DELEGATION_RE.test(line)) {
      mutationCount += 1;
    }
  }

  if (conditionalCount >= 4) {
    signals.push({
      line: handler.startLine,
      column: 1,
      kind: "complex-conditional",
      evidence: `Handler contains ${conditionalCount} conditional branch(es).`,
      weight: 3,
    });
  }

  if (mutationCount >= 3) {
    signals.push({
      line: handler.startLine,
      column: 1,
      kind: "multi-step-mutation",
      evidence: `Handler appears to orchestrate ${mutationCount} mutation/action step(s).`,
      weight: 3,
    });
  }

  return reduceSignals(signals);
}

function hasEnoughBusinessLogic(
  signals: BusinessLogicSignal[],
  handler: HandlerBlock,
): boolean {
  const totalWeight = signals.reduce((total, signal) => total + signal.weight, 0);
  const hasServiceDelegation = SERVICE_DELEGATION_RE.test(handler.source);

  if (hasServiceDelegation && totalWeight < 6) {
    return false;
  }

  return totalWeight >= 5 || signals.length >= 3;
}

function inferConfidence(
  signals: BusinessLogicSignal[],
  handler: HandlerBlock,
): Finding["confidence"] {
  const totalWeight = signals.reduce((total, signal) => total + signal.weight, 0);

  if (totalWeight >= 8 && !SERVICE_DELEGATION_RE.test(handler.source)) {
    return "confirmed";
  }

  if (totalWeight >= 5) {
    return "likely";
  }

  return "possible";
}

function buildEvidence(
  signals: BusinessLogicSignal[],
  handler: HandlerBlock,
): string[] {
  const evidence = signals
    .slice(0, 6)
    .map((signal) => `${signal.evidence} Line ${signal.line}.`);

  if (SERVICE_DELEGATION_RE.test(handler.source)) {
    evidence.push(
      "Some service/repository delegation was detected, but the route still contains enough local logic to be reviewed.",
    );
  } else {
    evidence.push("No clear service/use-case delegation pattern was detected in the handler.");
  }

  return evidence;
}

function reduceSignals(signals: BusinessLogicSignal[]): BusinessLogicSignal[] {
  const seen = new Set<string>();
  const reduced: BusinessLogicSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.kind}:${signal.line}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    reduced.push(signal);
  }

  return reduced.sort((left, right) => {
    if (right.weight !== left.weight) {
      return right.weight - left.weight;
    }

    return left.line - right.line;
  });
}

function buildDedupeKey(input: {
  ruleId: string;
  filePath: string;
  handlerName: string;
  startLine: number;
  evidence: string[];
}): string {
  return [
    input.ruleId,
    input.filePath,
    input.handlerName,
    String(input.startLine),
    stableHash(input.evidence.join("|")),
  ].join(":");
}

function stripLineComment(line: string): string {
  const commentIndex = line.indexOf("//");

  if (commentIndex === -1) {
    return line;
  }

  return line.slice(0, commentIndex);
}

function stableHash(value: string): string {
  let hash = RULE_SCORE_5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * RULE_SCORE_33) ^ value.charCodeAt(index);
  }

  return (hash >>> 0).toString(RULE_SCORE_16).padStart(8, "0");
}
