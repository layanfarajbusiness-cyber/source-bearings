import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import { toLegacySeverity, type FindingImpact } from "../../classification";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
import {
  checkRuleContext,
  createVisibleFindingOrShadowFinding,
  evaluateDetection,
  type DetectionCalibration,
  type DetectionSignal,
} from "../shared/detection-pipeline";
const AXIOS_IN_COMPONENT_TEXT = "axios-in-component";
const RULE_SCORE_15 = 15;
const RULE_SCORE_16 = 16;
const RULE_SCORE_20 = 20;
const RULE_SCORE_25 = 25;
const RULE_SCORE_30 = 30;
const RULE_SCORE_33 = 33;
const RULE_SCORE_40 = 40;
const RULE_SCORE_45 = 45;
const RULE_SCORE_50 = 50;
const RULE_SCORE_60 = 60;
const RULE_SCORE_80 = 80;
const RULE_SCORE_160 = 160;
const HTTP_STATUS_500 = 500;
const RULE_SCORE_5381 = 5381;

const FETCH_IN_COMPONENT = "fetch-in-component";
const MUTATION_IN_COMPONENT = "mutation-in-component";
const API_CALL_IN_EFFECT = "api-call-in-effect";
const API_CALL_IN_HANDLER = "api-call-in-handler";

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

type DirectApiCallSignal = {
  line: number;
  column: number;
  kind:
    | "fetch-in-component"
    | "axios-in-component"
    | "http-client-in-component"
    | "sdk-client-in-component"
    | "api-call-in-effect"
    | "api-call-in-handler"
    | "mutation-in-component"
    | "unknown";
  componentName?: string;
  apiExpression: string;
  statement: string;
  evidence: string;
};

type ImpactDecision = {
  impact: FindingImpact;
  reason: string;
};

type ComponentScope = {
  name: string;
  startLine: number;
  endLine: number;
  source: string;
};

const SOURCE_FILE_RE = /\.(tsx|jsx)$/i;

const TEST_FILE_RE =
  /(\.test|\.spec|\.e2e|\.integration|\.stories)\.(tsx|jsx)$|(^|\/)(__tests__|tests|test|e2e|spec|stories)\//i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const COMPONENT_DECLARATION_RE =
  /^\s*(?:export\s+)?(?:default\s+)?function\s+([A-Z][A-Za-z0-9_]*)\s*\([^)]*\)\s*(?::\s*[^{]+)?\s*\{/;

const COMPONENT_ARROW_RE =
  /^\s*(?:export\s+)?(?:const|let)\s+([A-Z][A-Za-z0-9_]*)\s*(?::\s*[^=]+)?=\s*(?:memo\s*\()?[\s\S]*?=>\s*(?:\{|<|\()/;

const FETCH_RE = /\bfetch\s*\(/;

const AXIOS_RE = /\baxios\.(get|post|put|patch|delete|request)\s*\(/;

const HTTP_CLIENT_RE =
  /\b(?:api|client|http|request|httpClient|apiClient)\.(get|post|put|patch|delete|request|send)\s*\(/;

const SDK_CLIENT_RE =
  /\b(?:supabase|firebase|prisma|stripe|client|sdk)\.[a-zA-Z_$][\w$]*(?:\.[a-zA-Z_$][\w$]*)*\s*\(/;

const MUTATION_RE =
  /\b(fetch|axios\.(post|put|patch|delete)|api\.(post|put|patch|delete)|client\.(post|put|patch|delete)|http\.(post|put|patch|delete))\s*\(/;

const EFFECT_CONTEXT_RE = /\buseEffect\s*\(|\buseLayoutEffect\s*\(/;

const HANDLER_CONTEXT_RE =
  /\b(handle[A-Z][A-Za-z0-9_]*|on[A-Z][A-Za-z0-9_]*)\s*(?:=|\()/;

const SAFE_DATA_HOOK_RE =
  /\b(useQuery|useMutation|useSWR|useInfiniteQuery|trpc\.|api\.[a-zA-Z_$][\w$]*\.use(Query|Mutation)|loader|action)\b/;

const SAFE_COMMENT_RE =
  /\/\/\s*api-call-ok|\/\/\s*client-only-api-ok|\/\/\s*prototype-ok/i;

const COMMENT_ONLY_RE = /^\s*(\/\/|\/\*|\*)/;

export const b002Calibration: DetectionCalibration = {
  confirmedVisibleThreshold: RULE_SCORE_80,
  possibleVisibleThreshold: RULE_SCORE_60,
  shadowThreshold: RULE_SCORE_40,
  positiveSignalWeights: {
    "component-scope": RULE_SCORE_20,
    "direct-transport": RULE_SCORE_30,
    "effect-or-handler": RULE_SCORE_25,
    mutation: RULE_SCORE_20,
    "no-data-hook": RULE_SCORE_15,
  },
  negativeSignalWeights: {
    "safe-data-hook": RULE_SCORE_45,
    "delegated-service": RULE_SCORE_30,
    "layout-only": RULE_SCORE_40,
    "safe-comment": RULE_SCORE_50,
  },
  maxVisiblePerFile: 3,
};

export const b002DirectApiCallInComponents: QualityRule = {
  id: "B-002",
  name: "Direct API call in components",
  category: "ui",
  defaultImpact: "medium",
  defaultScope: "component",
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

      if (
        !checkRuleContext({
          context,
          filePath,
          source,
          validExtensions: /\.(tsx|jsx)$/i,
          roles: file.roles,
        }) ||
        shouldSkipFile(filePath, context)
      ) {
        continue;
      }

      const signals = findDirectApiCallSignals(source);
      let visibleForFile = 0;

      for (const signal of signals) {
        const evaluation = evaluateDetection({
          positiveSignals: collectPositiveSignalsForDirectApiCall(signal),
          negativeSignals: collectNegativeSignalsForComponent(source, signal),
          calibration: b002Calibration,
          strongContext: true,
        });

        if (
          evaluation.behavior.visibility === "visible" &&
          visibleForFile >= (b002Calibration.maxVisiblePerFile ?? Number.POSITIVE_INFINITY)
        ) {
          continue;
        }

        const impactDecision = classifyImpact(signal);

        const finding = createVisibleFindingOrShadowFinding({
            evaluation,
            ruleId: b002DirectApiCallInComponents.id,
            ruleName: b002DirectApiCallInComponents.name,
            category: b002DirectApiCallInComponents.category,
            severity: toLegacySeverity(impactDecision.impact),
            impact: impactDecision.impact,
            scope: b002DirectApiCallInComponents.defaultScope,
            riskSource: "rule-threshold",
            riskReasons: [impactDecision.reason],
            confidence: inferConfidence(signal),
            maturity: b002DirectApiCallInComponents.maturity,
            filePath,
            startLine: signal.line,
            startColumn: signal.column,
            title: "Component performs a direct API call",
            problem:
              "This component appears to call an API or external client directly instead of delegating data access to a hook, service, loader, action, or client boundary.",
            evidence: buildEvidence(signal),
            whyItMatters: b002DirectApiCallInComponents.docs.whyItMatters,
            recommendation:
              "Move API access out of the component. Use a dedicated service/client module, data hook, server action, route loader, or mutation helper, then keep the component focused on rendering state and user interaction.",
            impactAreas: ["separation-of-concerns", "testability", "maintainability"],
            dedupeKey: buildDedupeKey({
              ruleId: b002DirectApiCallInComponents.id,
              filePath,
              line: signal.line,
              column: signal.column,
              kind: signal.kind,
              statement: signal.statement,
            }),
            relatedFiles: [],
            tags: ["components", "api", "data-fetching", "separation-of-concerns"],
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
      "Direct API calls inside components couple UI rendering to transport, error handling, loading state, retries, normalization, and caching. This makes components harder to test and easier to break during API changes.",
    goodPattern:
      "Components call focused hooks or receive data through props, while services, API clients, loaders, server actions, or query hooks own data fetching and mutation behavior.",
    badPattern:
      "A React component calls fetch, axios, an SDK client, or a mutation request directly inside useEffect, render logic, or event handlers.",
  },
};

export default b002DirectApiCallInComponents;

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

function findDirectApiCallSignals(source: string): DirectApiCallSignal[] {
  const lines = source.split(/\r?\n/);
  const componentScopes = findComponentScopes(source);
  const signals: DirectApiCallSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);

    if (!line.trim() || COMMENT_ONLY_RE.test(rawLine)) {
      continue;
    }

    if (SAFE_COMMENT_RE.test(rawLine) || SAFE_DATA_HOOK_RE.test(line)) {
      continue;
    }

    const component = componentScopes.find(
      (scope) => index + 1 >= scope.startLine && index + 1 <= scope.endLine,
    );

    if (!component) {
      continue;
    }

    const statement = collectStatement(lines, index, 8);
    const detected = detectDirectApiCall({
      line,
      rawLine,
      statement,
      lineNumber: index + 1,
      componentName: component.name,
      componentSource: component.source,
    });

    if (detected) {
      signals.push(detected);
    }
  }

  return reduceSignals(signals);
}

function findComponentScopes(source: string): ComponentScope[] {
  const lines = source.split(/\r?\n/);
  const scopes: ComponentScope[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const declarationMatch = COMPONENT_DECLARATION_RE.exec(line);
    const arrowMatch = COMPONENT_ARROW_RE.exec(line);
    const name = declarationMatch?.[1] ?? arrowMatch?.[1];

    if (!name) {
      continue;
    }

    const endIndex = findBlockEndLine(lines, index);

    scopes.push({
      name,
      startLine: index + 1,
      endLine: endIndex + 1,
      source: lines.slice(index, endIndex + 1).join("\n"),
    });

    index = endIndex;
  }

  return scopes;
}

function detectDirectApiCall(input: {
  line: string;
  rawLine: string;
  statement: string;
  lineNumber: number;
  componentName: string;
  componentSource: string;
}): DirectApiCallSignal | undefined {
  const apiExpression = extractApiExpression(input.statement);

  if (!apiExpression) {
    return undefined;
  }

  const contextSource = input.componentSource;
  const localWindow = input.statement;

  let kind: DirectApiCallSignal["kind"] = "unknown";
  let evidence = "Component contains a direct API/client call.";

  if (MUTATION_RE.test(input.statement)) {
    kind = MUTATION_IN_COMPONENT;
    evidence = "Component performs a mutation request directly.";
  } else if (EFFECT_CONTEXT_RE.test(contextSource) && isInsideEffectContext(contextSource, input.statement)) {
    kind = API_CALL_IN_EFFECT;
    evidence = "Component performs an API call inside an effect.";
  } else if (HANDLER_CONTEXT_RE.test(contextSource) && HANDLER_CONTEXT_RE.test(localWindow)) {
    kind = API_CALL_IN_HANDLER;
    evidence = "Component performs an API call inside an event handler.";
  } else if (FETCH_RE.test(input.statement)) {
    kind = FETCH_IN_COMPONENT;
    evidence = "Component calls fetch directly.";
  } else if (AXIOS_RE.test(input.statement)) {
    kind = AXIOS_IN_COMPONENT_TEXT;
    evidence = "Component calls axios directly.";
  } else if (HTTP_CLIENT_RE.test(input.statement)) {
    kind = "http-client-in-component";
    evidence = "Component calls an HTTP/API client directly.";
  } else if (SDK_CLIENT_RE.test(input.statement)) {
    kind = "sdk-client-in-component";
    evidence = "Component calls an SDK/client directly.";
  }

  return {
    line: input.lineNumber,
    column: Math.max(1, input.rawLine.indexOf(apiExpression.split("(")[0] ?? apiExpression) + 1),
    kind,
    componentName: input.componentName,
    apiExpression,
    statement: input.statement,
    evidence,
  };
}

function extractApiExpression(statement: string): string | undefined {
  const patterns = [FETCH_RE, AXIOS_RE, HTTP_CLIENT_RE, SDK_CLIENT_RE];

  for (const pattern of patterns) {
    const match = pattern.exec(statement);

    if (!match) {
      continue;
    }

    const start = match.index;
    const expression = statement.slice(start).split(/;|\n/)[0]?.trim();

    if (expression) {
      return expression.slice(0, RULE_SCORE_160);
    }
  }

  return undefined;
}

function isInsideEffectContext(componentSource: string, statement: string): boolean {
  const effectIndex = componentSource.indexOf("useEffect");
  const statementIndex = componentSource.indexOf(statement);

  return effectIndex !== -1 && statementIndex !== -1 && effectIndex < statementIndex;
}

function classifyImpact(signal: DirectApiCallSignal): ImpactDecision {
  if (
    signal.kind === MUTATION_IN_COMPONENT ||
    signal.kind === API_CALL_IN_EFFECT ||
    signal.kind === API_CALL_IN_HANDLER
  ) {
    return {
      impact: "medium",
      reason:
        "The component embeds transport or mutation behavior in UI code; the detector has not proven a missing safety or consistency boundary.",
    };
  }

  return {
    impact: b002DirectApiCallInComponents.defaultImpact ?? "medium",
    reason:
      "The component performs data access directly, which increases architectural coupling and test cost.",
  };
}

function inferConfidence(signal: DirectApiCallSignal): Finding["confidence"] {
  if (
    signal.kind === FETCH_IN_COMPONENT ||
    signal.kind === AXIOS_IN_COMPONENT_TEXT ||
    signal.kind === MUTATION_IN_COMPONENT
  ) {
    return "confirmed";
  }

  return "likely";
}

function collectPositiveSignalsForDirectApiCall(signal: DirectApiCallSignal): DetectionSignal[] {
  const signals: DetectionSignal[] = [
    { id: "component-scope", evidence: `call is inside component ${signal.componentName ?? "scope"}` },
    { id: "direct-transport", evidence: signal.evidence },
  ];

  if (signal.kind === API_CALL_IN_EFFECT || signal.kind === API_CALL_IN_HANDLER) {
    signals.push({ id: "effect-or-handler", evidence: "request runs inside effect or event handler" });
  }

  if (signal.kind === MUTATION_IN_COMPONENT) {
    signals.push({ id: "mutation", evidence: "component performs mutation request directly" });
  }

  if (!SAFE_DATA_HOOK_RE.test(signal.statement)) {
    signals.push({ id: "no-data-hook", evidence: "statement is not delegated to a recognized data hook" });
  }

  return signals;
}

function collectNegativeSignalsForComponent(
  source: string,
  signal: DirectApiCallSignal,
): DetectionSignal[] {
  const signals: DetectionSignal[] = [];
  const window = signal.statement;

  if (SAFE_COMMENT_RE.test(window)) signals.push({ id: "safe-comment", evidence: "local allow comment marks intentional boundary" });
  if (SAFE_DATA_HOOK_RE.test(source)) signals.push({ id: "safe-data-hook", evidence: "component uses a data hook/query abstraction" });
  if (/\b(use[A-Z][A-Za-z0-9_]*Data|use[A-Z][A-Za-z0-9_]*Query|load[A-Z][A-Za-z0-9_]*|[a-zA-Z]+Service\.)\b/.test(source)) {
    signals.push({ id: "delegated-service", evidence: "component delegates data access to hook/service naming pattern" });
  }
  if (!/\b(useState|useEffect|fetch|axios|api\.|client\.|onSubmit|handle[A-Z])\b/.test(source)) {
    signals.push({ id: "layout-only", evidence: "component appears layout-only" });
  }

  return signals;
}

function buildEvidence(signal: DirectApiCallSignal): string[] {
  const evidence = [
    `${signal.evidence} Line ${signal.line}.`,
    `Detected pattern: ${signal.kind}.`,
    `API expression: ${signal.apiExpression}.`,
    `Statement: ${signal.statement}`,
  ];

  if (signal.componentName) {
    evidence.splice(1, 0, `Component: ${signal.componentName}.`);
  }

  return evidence;
}

function collectStatement(lines: string[], startIndex: number, maxLines: number): string {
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

function findBlockEndLine(lines: string[], startIndex: number): number {
  let depth = 0;
  let started = false;
  const startLine = stripLineComment(lines[startIndex] ?? "");
  const arrowIndex = startLine.indexOf("=>");

  for (let index = startIndex; index < lines.length; index += 1) {
    const line = stripLineComment(lines[index] ?? "");

    for (let charIndex = 0; charIndex < line.length; charIndex += 1) {
      const char = line[charIndex];

      if (!started) {
        if (char === "{") {
          depth = 1;
          started = true;
          continue;
        }

        if (index === startIndex && arrowIndex >= 0 && charIndex > arrowIndex && char === "(") {
          depth = 1;
          started = true;
          continue;
        }

        continue;
      }

      if (char === "{" || char === "(" || char === "[") {
        depth += 1;
      } else if (char === "}" || char === ")" || char === "]") {
        depth -= 1;

        if (started && depth <= 0) {
          return index;
        }
      }
    }

    if (started && depth <= 0 && index > startIndex) {
      return index;
    }
  }

  return Math.min(lines.length - 1, startIndex + HTTP_STATUS_500);
}

function reduceSignals(signals: DirectApiCallSignal[]): DirectApiCallSignal[] {
  const seen = new Set<string>();
  const reduced: DirectApiCallSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.line}:${signal.kind}:${signal.apiExpression}`;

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
