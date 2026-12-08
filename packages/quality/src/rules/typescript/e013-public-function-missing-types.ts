import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
const EXPORTED_FUNCTION_UNTYPED_PARAMS_TEXT = "exported-function-untyped-params";
const PUBLIC_METHOD_MISSING_RETURN_MESSAGE = "public-method-missing-return";
const PARAMETER_TEXT = "parameter";
const RULE_SCORE_16 = 16;
const RULE_SCORE_24 = 24;
const RULE_SCORE_33 = 33;
const RULE_SCORE_5381 = 5381;

const TYPESCRIPT_TEXT = "typescript";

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

type PublicFunctionSignal = {
  line: number;
  column: number;
  functionName: string;
  kind:
    | "exported-function-missing-return"
    | "exported-arrow-missing-return"
    | "exported-async-missing-return"
    | "public-method-missing-return"
    | "exported-function-untyped-params"
    | "exported-arrow-untyped-params"
    | "unknown";
  missingParts: string[];
  statement: string;
  evidence: string;
};

const SOURCE_FILE_RE = /\.(ts|tsx)$/i;

const DECLARATION_FILE_RE = /\.d\.ts$/i;

const TEST_FILE_RE =
  /(\.test|\.spec|\.e2e|\.integration)\.(ts|tsx)$|(^|\/)(__tests__|tests|test|e2e|spec)\//i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const NEXT_APP_ROUTE_COMPONENT_RE =
  /(^|\/)src\/app\/(?:.*\/)?(?:page|layout|loading|error|not-found|template|default)\.tsx$/i;

// Framework request-handler entrypoints: Next App Router route handlers
// (app/**/route.ts) and Pages Router API routes (pages/api/**). Their exports
// are called by the framework and conventionally return Response/NextResponse
// without an explicit return-type annotation, so flagging that is noise.
const NEXT_ROUTE_HANDLER_FILE_RE =
  /(^|\/)(?:src\/)?(?:app\/(?:.*\/)?route\.(?:t|j)sx?|pages\/api\/.*\.(?:t|j)sx?)$/i;

const HTTP_METHOD_HANDLER_NAME_RE =
  /^(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/;

const COMMENT_ONLY_RE = /^\s*(\/\/|\/\*|\*)/;

const PUBLIC_FUNCTION_CANDIDATE_RE =
  /^\s*(?:export\s+(?:default\s+)?(?:async\s+)?function\b|export\s+const\s+[a-zA-Z_$][\w$]*\s*=|(?:public\s+|static\s+public\s+|public\s+static\s+)(?:async\s+)?[a-zA-Z_$][\w$]*\s*\()/;

const EXPORTED_FUNCTION_RE =
  /^\s*export\s+(?:async\s+)?function\s+([a-zA-Z_$][\w$]*)\s*\(([^)]*)\)\s*(?::\s*[^({=>]+)?/;

const EXPORTED_ARROW_RE =
  /^\s*export\s+const\s+([a-zA-Z_$][\w$]*)\s*=\s*(?:async\s*)?\(([^)]*)\)\s*(?::\s*[^=]+)?=>|^\s*export\s+const\s+([a-zA-Z_$][\w$]*)\s*=\s*(?:async\s*)?([a-zA-Z_$][\w$]*)\s*=>/;

const EXPORTED_DEFAULT_FUNCTION_RE =
  /^\s*export\s+default\s+(?:async\s+)?function\s+([a-zA-Z_$][\w$]*)?\s*\(([^)]*)\)\s*(?::\s*[^({=>]+)?/;

const PUBLIC_METHOD_RE =
  /^\s*(?:public\s+|static\s+public\s+|public\s+static\s+)(?:async\s+)?([a-zA-Z_$][\w$]*)\s*\(([^)]*)\)\s*(?::\s*[^({=>]+)?/;

const RETURN_TYPE_RE =
  /\)\s*:\s*[^=;{]+\s*(?:\{|=>)/;

const ARROW_RETURN_TYPE_RE =
  /\)\s*:\s*[^=;]+\s*=>|[a-zA-Z_$][\w$]*\s*:\s*[^=;]+\s*=>/;

const PARAM_WITH_TYPE_RE =
  /(?:^|[,({]\s*)(?:\.\.\.)?[a-zA-Z_$][\w$]*\??\s*:\s*[^,)=]+/;

const EMPTY_OR_IGNORED_PARAM_RE =
  /^\s*$|^\s*_$|^\s*_?[a-zA-Z_$][\w$]*\s*=\s*[^,]+$/;

const SAFE_EXPORT_RE =
  /^\s*export\s+\{|\bReact\.FC\b|:\s*(?:NextPage|MetadataRoute|Config)\b|satisfies\s+/;

const FRAMEWORK_ALLOWED_NAMES = new Set([
  "default",
  "generateMetadata",
  "generateStaticParams",
  "metadata",
  "config",
  "loader",
  "action",
]);


function isFrameworkOrComponentExportPath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/");

  // Keep stronger signals for API/data/server boundaries.
  if (
    /(?:^|\/)(?:src\/)?app\/api\//.test(normalized) ||
    /(?:^|\/)pages\/api\//.test(normalized) ||
    /(?:^|\/)(?:lib|utils|services|server|data|db|repositories)\//.test(normalized)
  ) {
    return false;
  }

  return (
    /(?:^|\/)(?:src\/)?app\/(?:.*\/)?(?:page|layout|loading|error|not-found|template|default)\.tsx?$/.test(normalized) ||
    /(?:^|\/)(?:src\/)?pages\/(?!api\/).*\.(tsx?|jsx?)$/.test(normalized) ||
    /(?:^|\/)(?:src\/)?components?\//.test(normalized) ||
    /(?:^|\/)(?:src\/)?app\/ui\//.test(normalized)
  );
}


export const e013PublicFunctionMissingTypes: QualityRule = {
  id: "E-013",
  name: "Public function missing types",
  category: TYPESCRIPT_TEXT,
  defaultSeverity: "warning",
  defaultConfidence: "likely",
  maturity: "stable",
  appliesTo: {
    languages: [TYPESCRIPT_TEXT, "tsx"],
    roles: ["utility", "service", "api_route", "ui_component", "page"],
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

      // Beta noise shield: framework page/layout/component exports are usually
      // intentionally inferred by React/Next conventions. Keep this rule focused
      // on API, data, service, utility, and server boundaries.
      if (isFrameworkOrComponentExportPath(filePath)) {
        continue;
      }

      const signals = findPublicFunctionMissingTypeSignals(source)
        .filter((signal) => !shouldSkipNextAppRouteReturnTypeSignal(filePath, signal))
        .filter((signal) => !isReactComponentReturnTypeSignal(filePath, signal));

      for (const signal of signals) {
        findings.push(
          createFinding({
            ruleId: e013PublicFunctionMissingTypes.id,
            ruleName: e013PublicFunctionMissingTypes.name,
            category: e013PublicFunctionMissingTypes.category,
            severity: inferSeverity(signal, filePath),
            confidence: inferConfidence(signal, filePath),
            maturity: e013PublicFunctionMissingTypes.maturity,
            filePath,
            startLine: signal.line,
            startColumn: signal.column,
            title: "Public function is missing explicit types",
            problem:
              "This exported/public function is part of the file's external contract, but its return type or parameter types are not explicit.",
            evidence: buildEvidence(signal),
            whyItMatters: e013PublicFunctionMissingTypes.docs.whyItMatters,
            recommendation:
              "Add explicit parameter and return types to exported functions, public methods, and exported callbacks. Keep inference for private local helpers only when the intent is obvious.",
            impactAreas: ["type-safety", "maintainability", "developer-experience"],
            dedupeKey: buildDedupeKey({
              ruleId: e013PublicFunctionMissingTypes.id,
              filePath,
              line: signal.line,
              functionName: signal.functionName,
              missingParts: signal.missingParts,
              statement: signal.statement,
            }),
            relatedFiles: [],
            tags: [TYPESCRIPT_TEXT, "public-api", "function-types", "type-safety"],
          }),
        );
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Exported functions and public methods are contracts. If their inputs or return values are inferred, callers depend on accidental implementation details and refactors can silently change the public API.",
    goodPattern:
      "Exported functions, public methods, and reusable callbacks declare explicit parameter and return types, especially at service, API, package, and component boundaries.",
    badPattern:
      "export function getUser(id) { ... } or export const loadData = async () => { ... } without explicit parameter and return types.",
  },
};

export default e013PublicFunctionMissingTypes;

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
    TEST_FILE_RE.test(normalizedPath) ||
    GENERATED_OR_VENDOR_RE.test(normalizedPath)
  );
}

function findPublicFunctionMissingTypeSignals(source: string): PublicFunctionSignal[] {
  const lines = source.split(/\r?\n/);
  const signals: PublicFunctionSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);

    if (!line.trim() || COMMENT_ONLY_RE.test(rawLine)) {
      continue;
    }

    if (!PUBLIC_FUNCTION_CANDIDATE_RE.test(line)) {
      continue;
    }

    if (SAFE_EXPORT_RE.test(line)) {
      continue;
    }

    const statement = collectStatement(lines, index, 8);
    const parsed = parsePublicFunction(statement);

    if (!parsed) {
      continue;
    }

    if (FRAMEWORK_ALLOWED_NAMES.has(parsed.functionName)) {
      continue;
    }

    const missingParts = findMissingTypeParts(parsed);

    if (missingParts.length === 0) {
      continue;
    }

    signals.push({
      line: index + 1,
      column: Math.max(1, rawLine.search(/[a-zA-Z_$][\w$]*/) + 1),
      functionName: parsed.functionName,
      kind: classifySignalKind(parsed, missingParts),
      missingParts,
      statement,
      evidence: `Public function "${parsed.functionName}" is missing explicit ${missingParts.join(" and ")} type(s).`,
    });
  }

  return reduceSignals(signals);
}

const JSX_FILE_RE = /\.(tsx|jsx)$/i;
const REACT_COMPONENT_NAME_RE = /^[A-Z][A-Za-z0-9]*$/;

// A PascalCase exported function in a .tsx/.jsx file that is missing only its
// return type is a React component: its `JSX.Element` return type is
// idiomatically inferred, and the ecosystem's own lint configs
// (`explicit-function-return-type`) exempt components. Flagging it is noise.
// Missing parameter types (untyped props) are still reported.
function isReactComponentReturnTypeSignal(
  filePath: string,
  signal: PublicFunctionSignal,
): boolean {
  if (!JSX_FILE_RE.test(normalizePath(filePath))) {
    return false;
  }

  const returnOnly =
    signal.missingParts.length === 1 && signal.missingParts[0] === "return";

  if (!returnOnly) {
    return false;
  }

  return REACT_COMPONENT_NAME_RE.test(signal.functionName);
}

function shouldSkipNextAppRouteReturnTypeSignal(
  filePath: string,
  signal: PublicFunctionSignal,
): boolean {
  const normalizedPath = normalizePath(filePath);

  const returnOnly =
    signal.missingParts.length === 1 && signal.missingParts[0] === "return";

  if (!returnOnly) {
    return false;
  }

  if (
    NEXT_APP_ROUTE_COMPONENT_RE.test(normalizedPath) &&
    (signal.functionName === "default" ||
      /^[A-Z][A-Za-z0-9_$]*$/.test(signal.functionName))
  ) {
    return true;
  }

  // Route handlers (GET/POST/... in route.ts or pages/api) are framework
  // request entrypoints whose return type is conventionally inferred.
  return (
    NEXT_ROUTE_HANDLER_FILE_RE.test(normalizedPath) &&
    HTTP_METHOD_HANDLER_NAME_RE.test(signal.functionName)
  );
}


function hasExplicitReturnType(statement: string): boolean {
  const normalized = statement.replace(/\s+/g, " ").trim();
  const closingParen = findFunctionParameterClosingParen(normalized);

  if (closingParen === -1) {
    return false;
  }

  const afterParams = normalized.slice(closingParen + 1).trim();

  return afterParams.startsWith(":");
}

function hasExplicitArrowReturnType(statement: string): boolean {
  const normalized = statement.replace(/\s+/g, " ").trim();

  const arrowIndex = normalized.indexOf("=>");
  if (arrowIndex === -1) {
    return false;
  }

  const beforeArrow = normalized.slice(0, arrowIndex).trim();

  return /:\s*[^=]+$/.test(beforeArrow);
}

function isTypedOverloadSignature(statement: string): boolean {
  const normalized = statement.replace(/\s+/g, " ").trim();

  return (
    /^export\s+(?:async\s+)?function\b/.test(normalized) &&
    normalized.endsWith(";") &&
    hasExplicitReturnType(normalized)
  );
}

function findFunctionParameterClosingParen(statement: string): number {
  const openIndex = findFunctionParameterOpeningParen(statement);

  if (openIndex === -1) {
    return -1;
  }

  let depth = 0;

  for (let index = openIndex; index < statement.length; index += 1) {
    const char = statement[index];

    if (char === "(") {
      depth += 1;
    } else if (char === ")") {
      depth -= 1;

      if (depth === 0) {
        return index;
      }
    }
  }

  return -1;
}

function findFunctionParameterOpeningParen(statement: string): number {
  const functionMatch = /\bfunction\b\s*[A-Za-z_$][\w$]*\s*\(/.exec(statement);

  if (functionMatch?.index !== undefined) {
    return statement.indexOf("(", functionMatch.index);
  }

  const defaultFunctionMatch = /\bfunction\b\s*\(/.exec(statement);

  if (defaultFunctionMatch?.index !== undefined) {
    return statement.indexOf("(", defaultFunctionMatch.index);
  }

  const publicMethodMatch = /\b(?:public|static)\b[\s\w]*[A-Za-z_$][\w$]*\s*\(/.exec(statement);

  if (publicMethodMatch?.index !== undefined) {
    return statement.indexOf("(", publicMethodMatch.index);
  }

  const assignmentIndex = statement.indexOf("=");

  if (assignmentIndex !== -1) {
    const afterAssignment = statement.slice(assignmentIndex);
    const arrowParamIndex = afterAssignment.indexOf("(");

    if (arrowParamIndex !== -1) {
      return assignmentIndex + arrowParamIndex;
    }
  }

  return statement.indexOf("(");
}

function parsePublicFunction(statement: string):
  | {
      functionName: string;
      params: string;
      isExported: boolean;
      isPublicMethod: boolean;
      isAsync: boolean;
      hasReturnType: boolean;
      statement: string;
    }
  | undefined {
  const exportedFunction = EXPORTED_FUNCTION_RE.exec(statement);

  if (exportedFunction?.[1]) {
    return {
      functionName: exportedFunction[1],
      params: exportedFunction[2] ?? "",
      isExported: true,
      isPublicMethod: false,
      isAsync: /\basync\s+function\b/.test(statement),
      hasReturnType: hasExplicitReturnType(statement),
      statement,
    };
  }

  const exportedDefault = EXPORTED_DEFAULT_FUNCTION_RE.exec(statement);

  if (exportedDefault) {
    return {
      functionName: exportedDefault[1] ?? "default",
      params: exportedDefault[2] ?? "",
      isExported: true,
      isPublicMethod: false,
      isAsync: /\basync\s+function\b/.test(statement),
      hasReturnType: hasExplicitReturnType(statement),
      statement,
    };
  }

  const exportedArrow = EXPORTED_ARROW_RE.exec(statement);

  if (exportedArrow) {
    const functionName = exportedArrow[1] ?? exportedArrow[3];
    const params = exportedArrow[2] ?? exportedArrow[4] ?? "";

    if (functionName) {
      return {
        functionName,
        params,
        isExported: true,
        isPublicMethod: false,
        isAsync: /\basync\b/.test(statement),
        hasReturnType: hasExplicitArrowReturnType(statement),
        statement,
      };
    }
  }

  const publicMethod = PUBLIC_METHOD_RE.exec(statement);

  if (publicMethod?.[1]) {
    return {
      functionName: publicMethod[1],
      params: publicMethod[2] ?? "",
      isExported: false,
      isPublicMethod: true,
      isAsync: /\basync\b/.test(statement),
      hasReturnType: hasExplicitReturnType(statement),
      statement,
    };
  }

  return undefined;
}

function findMissingTypeParts(input: {
  params: string;
  hasReturnType: boolean;
  statement: string;
}): string[] {
  const missing: string[] = [];

  if (!input.hasReturnType) {
    missing.push("return");
  }

  if (hasUntypedParams(input.params)) {
    missing.push(PARAMETER_TEXT);
  }

  return missing;
}

function hasUntypedParams(params: string): boolean {
  const trimmed = params.trim();

  if (!trimmed) {
    return false;
  }

  return splitParams(trimmed).some((param) => {
    const cleaned = param.trim();

    if (EMPTY_OR_IGNORED_PARAM_RE.test(cleaned)) {
      return false;
    }

    if (/^\{[^}]+\}\s*:/.test(cleaned) || /^\[[^\]]+\]\s*:/.test(cleaned)) {
      return false;
    }

    if (PARAM_WITH_TYPE_RE.test(cleaned)) {
      return false;
    }

    return /^[a-zA-Z_$][\w$]*\??(?:\s*=.*)?$/.test(cleaned) || cleaned.startsWith("{") || cleaned.startsWith("[");
  });
}

function splitParams(params: string): string[] {
  const result: string[] = [];
  let current = "";
  let depth = 0;

  for (const char of params) {
    if (char === "," && depth === 0) {
      result.push(current);
      current = "";
      continue;
    }

    current += char;

    if (char === "{" || char === "[" || char === "(" || char === "<") {
      depth += 1;
    } else if (char === "}" || char === "]" || char === ")" || char === ">") {
      depth -= 1;
    }
  }

  if (current.trim()) {
    result.push(current);
  }

  return result;
}

function classifySignalKind(
  parsed: {
    isExported: boolean;
    isPublicMethod: boolean;
    isAsync: boolean;
  },
  missingParts: string[],
): PublicFunctionSignal["kind"] {
  if (missingParts.includes(PARAMETER_TEXT) && parsed.isExported) {
    return EXPORTED_FUNCTION_UNTYPED_PARAMS_TEXT;
  }

  if (parsed.isPublicMethod) {
    return PUBLIC_METHOD_MISSING_RETURN_MESSAGE;
  }

  if (parsed.isAsync) {
    return "exported-async-missing-return";
  }

  return "exported-function-missing-return";
}

function inferSeverity(
  signal: PublicFunctionSignal,
  filePath: string,
): Finding["severity"] {
  if (isFrameworkOrComponentExportPath(filePath)) {
    return "info";
  }
  if (TEST_FILE_RE.test(normalizePath(filePath))) {
    return "info";
  }

  if (
    signal.kind === EXPORTED_FUNCTION_UNTYPED_PARAMS_TEXT ||
    signal.kind === PUBLIC_METHOD_MISSING_RETURN_MESSAGE
  ) {
    return "warning";
  }

  return e013PublicFunctionMissingTypes.defaultSeverity;
}

function inferConfidence(signal: PublicFunctionSignal, filePath: string): Finding["confidence"] {
  if (isFrameworkOrComponentExportPath(filePath)) {
    return "possible";
  }
  if (signal.missingParts.includes(PARAMETER_TEXT)) {
    return "confirmed";
  }

  return "likely";
}

function buildEvidence(signal: PublicFunctionSignal): string[] {
  return [
    `${signal.evidence} Line ${signal.line}.`,
    `Function name: ${signal.functionName}.`,
    `Missing type part(s): ${signal.missingParts.join(", ")}.`,
    `Detected pattern: ${signal.kind}.`,
    `Statement: ${signal.statement}`,
  ];
}

function collectStatement(
  lines: string[],
  startIndex: number,
  maxLines = RULE_SCORE_24,
): string {
  const collected: string[] = [];
  let parenDepth = 0;
  let braceDepth = 0;
  let bracketDepth = 0;
  let angleDepth = 0;

  const limit = Math.min(lines.length, startIndex + Math.max(maxLines, RULE_SCORE_24));

  for (let index = startIndex; index < limit; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);
    collected.push(line.trim());

    for (const char of line) {
      if (char === "(") parenDepth += 1;
      if (char === ")") parenDepth = Math.max(0, parenDepth - 1);

      if (char === "{") braceDepth += 1;
      if (char === "}") braceDepth = Math.max(0, braceDepth - 1);

      if (char === "[") bracketDepth += 1;
      if (char === "]") bracketDepth = Math.max(0, bracketDepth - 1);

      if (char === "<") angleDepth += 1;
      if (char === ">") angleDepth = Math.max(0, angleDepth - 1);
    }

    const trimmed = line.trim();

    const isTopLevelSignatureEnd =
      parenDepth === 0 &&
      bracketDepth === 0 &&
      angleDepth === 0 &&
      (
        trimmed.endsWith(";") ||
        trimmed.includes("{") ||
        hasTopLevelArrow(trimmed)
      );

    if (isTopLevelSignatureEnd) {
      break;
    }

    if (braceDepth > 0 && parenDepth === 0) {
      break;
    }
  }

  return collected.join(" ").replace(/\s+/g, " ").trim();
}

function hasTopLevelArrow(line: string): boolean {
  let parenDepth = 0;
  let bracketDepth = 0;
  let angleDepth = 0;

  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];

    if (char === "(") parenDepth += 1;
    if (char === ")") parenDepth = Math.max(0, parenDepth - 1);

    if (char === "[") bracketDepth += 1;
    if (char === "]") bracketDepth = Math.max(0, bracketDepth - 1);

    if (char === "<") angleDepth += 1;
    if (char === ">") angleDepth = Math.max(0, angleDepth - 1);

    if (
      char === "=" &&
      line[index + 1] === ">" &&
      parenDepth === 0 &&
      bracketDepth === 0 &&
      angleDepth === 0
    ) {
      return true;
    }
  }

  return false;
}

function hasBalancedBrackets(value: string): boolean {
  let depth = 0;

  for (const char of value) {
    if (char === "(" || char === "<" || char === "{" || char === "[") {
      depth += 1;
    } else if (char === ")" || char === ">" || char === "}" || char === "]") {
      depth -= 1;
    }
  }

  return depth <= 0;
}

function reduceSignals(signals: PublicFunctionSignal[]): PublicFunctionSignal[] {
  const seen = new Set<string>();
  const reduced: PublicFunctionSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.line}:${signal.functionName}:${signal.missingParts.join("|")}`;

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
  functionName: string;
  missingParts: string[];
  statement: string;
}): string {
  return [
    input.ruleId,
    input.filePath,
    String(input.line),
    input.functionName,
    input.missingParts.join("|"),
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
