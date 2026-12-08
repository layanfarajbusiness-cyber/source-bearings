/**
 * Shared, deterministic source-signal helpers used by every stack extractor
 * (§3-§4). Keeping these in one place means Next.js, Node-backend, and the
 * universal fallback all read `fetch`/`axios`/`prisma`/auth/validation signals
 * identically.
 */
import type { ScanMeta } from "../substrate/graph.types";
import type { GNode } from "../substrate/node.types";
import { nodeFamilyForType } from "../substrate/node.types";
import { buildNodeId, normalizePath } from "../substrate/ids";
import type { Provenance, EvidenceLevel, ElementConfidence } from "../substrate/provenance.types";
import type { HttpMethod } from "../engines/connection-verification.types";
import { stableHash } from "@procli/shared/stable-hash";
import {
  Node,
  Project,
  SyntaxKind,
  type CallExpression,
  type Expression,
  type FunctionDeclaration,
  type ObjectLiteralExpression,
  type SourceFile as TsSourceFile,
} from "ts-morph";

export interface SourceFile {
  /** Repo-relative path, POSIX separators. */
  path: string;
  content: string;
}

export const HTTP_METHODS: HttpMethod[] = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];

/**
 * Receiver identifiers that denote an HTTP client (`axios.get`, `api.post`,
 * `http.delete`, …). Used to tell a real request from a look-alike method call
 * such as `searchParams.get("q")`, `formData.get("email")`, `headers.get(...)`,
 * or `map.delete(key)`, which share the `.get/.post/.delete` shape but never
 * issue a network request. A member call is only treated as a request when the
 * receiver is a known client OR the argument is a concrete request path.
 */
const HTTP_CLIENT_RECEIVER = /^(?:axios|api|apis|apiClient|apiService|http|https|httpClient|client|ky|got|request|req\$|superagent|fetcher|xhr|rest|restClient|backend|instance|axiosInstance|\$fetch|\$api|\$http)$/i;

/** Extracts the base identifier of a receiver expression (`this.http` -> `http`). */
export function receiverBaseIdentifier(receiverText: string): string {
  const match = receiverText.match(/([A-Za-z_$][\w$]*)\s*(?:\([^)]*\))?\s*$/);
  return match ? match[1] : receiverText.trim();
}

/**
 * True when a `receiver.method(arg)` call should be treated as an HTTP request:
 * either the receiver is a recognized HTTP client, or the resolved target is a
 * concrete request path (leading `/` or absolute URL). A dynamic target with a
 * non-client receiver (e.g. `cache.get(key)`) is rejected.
 */
export function looksLikeHttpClientCall(input: {
  receiverText: string;
  url: string;
  rawUrl: string;
  dynamic: boolean;
}): boolean {
  const receiver = receiverBaseIdentifier(input.receiverText);
  if (HTTP_CLIENT_RECEIVER.test(receiver)) {
    return true;
  }
  if (input.dynamic) {
    return false;
  }
  return input.url.startsWith("/") || /^https?:\/\//i.test(input.rawUrl);
}
export const PUBLIC_SEGMENTS = new Set([
  "login",
  "register",
  "signup",
  "signin",
  "health",
  "public",
  "webhook",
  "webhooks",
]);
export const AUTH_SIGNAL = /\b(auth\(\)|getServerSession|getUser\(|requireAuth|currentUser\(|getSession\(|req\.user|ctx\.user|isAuthenticated)/;
export const VALIDATION_SIGNAL = /\.(safeParse|parse)\(|z\.object\(|yup\.|Joi\.|celebrate\(|validationResult\(/;
export const OWNERSHIP_SIGNAL = /where:\s*\{[^}]*\b(userId|ownerId|user_id|owner_id|authorId)\b|\.(userId|ownerId)\s*===?/;

export function lineCount(content: string): number {
  const n = content.split("\n").length;
  return n < 1 ? 1 : n;
}

export function lineOfIndex(content: string, index: number): number {
  return locationOfIndex(content, index).line;
}

export function locationOfIndex(content: string, index: number): { line: number; column: number } {
  let line = 1;
  let column = 1;
  const bound = Math.min(index, content.length);
  for (let i = 0; i < bound; i += 1) {
    if (content[i] === "\n") {
      line += 1;
      column = 1;
    } else {
      column += 1;
    }
  }
  return { line, column };
}

function lineEndColumn(content: string, line: number): number {
  const lines = content.split("\n");
  const value = lines[Math.max(0, line - 1)] ?? "";
  return value.replace(/\r$/, "").length + 1;
}

export interface ProvenanceOptions {
  source?: string;
  startColumn?: number;
  endColumn?: number;
  producer?: string;
  producerVersion?: string;
  reason?: string;
}

export function provOf(
  scan: ScanMeta,
  file: string,
  startLine: number,
  endLine: number,
  symbol?: string,
  options: ProvenanceOptions = {},
): Provenance {
  const normalizedFile = normalizePath(file);
  const sourceHash = stableHash(options.source ?? `${scan.repoHash}:${normalizedFile}`);
  return {
    repo: scan.repo,
    branch: scan.branch,
    commit: scan.commit,
    file: normalizedFile,
    symbol: symbol ?? normalizedFile,
    startLine,
    endLine: Math.max(startLine, endLine),
    startColumn: options.startColumn ?? 1,
    endColumn: options.endColumn ?? (options.source ? lineEndColumn(options.source, Math.max(startLine, endLine)) : 1),
    fileContentHash: sourceHash,
    producer: options.producer ?? "manifest-extractor",
    producerVersion: options.producerVersion ?? "regex-v1",
    reason: options.reason ?? "Extracted by deterministic Manifest source analysis.",
  };
}

export function makeNode(input: {
  type: GNode["type"];
  label: string;
  provenance: Provenance;
  evidence?: EvidenceLevel;
  confidence?: ElementConfidence;
  meta?: Record<string, string | number | boolean>;
}): GNode {
  return {
    id: buildNodeId({ type: input.type, provenance: input.provenance }),
    family: nodeFamilyForType(input.type),
    type: input.type,
    label: input.label,
    provenance: input.provenance,
    evidence: input.evidence ?? "observed",
    confidence: input.confidence ?? "certain",
    findings: [],
    meta: input.meta ?? {},
  };
}

/** Matches a request URL against a route pattern (param- and catch-all aware). */
export function patternMatches(pattern: string, url: string): boolean {
  const p = pattern.split("/").filter(Boolean);
  const u = url.split("?")[0].split("/").filter(Boolean);
  for (let i = 0; i < p.length; i += 1) {
    const seg = p[i];
    if (seg.endsWith("*")) {
      return true;
    }
    if (u[i] === undefined) {
      return false;
    }
    if (seg.startsWith(":")) {
      continue;
    }
    if (seg !== u[i]) {
      return false;
    }
  }
  return p.length === u.length;
}

export interface FetchCall {
  url: string;
  rawUrl: string;
  method: HttpMethod;
  dynamic: boolean;
  line: number;
  column: number;
  bodyExpression?: string;
  headersExpression?: string;
  responseConsumption?: string;
  helperName?: string;
  helperLine?: number;
  helperColumn?: number;
  hasErrorHandling: boolean;
  /** Whether the call is awaited or `.then`-chained (vs fire-and-forget). */
  awaited: boolean;
  resolver:
    | "literal"
    | "template-route"
    | "constant"
    | "configured-local-base"
    | "axios"
    | "request-wrapper";
  reason: string;
}

function isAwaited(content: string, index: number, after: string): boolean {
  const before = content.slice(Math.max(0, index - 12), index);
  return /await\s*$/.test(before) || /\)\s*\.then\s*\(/.test(after) || /\breturn\s*$/.test(before);
}

function callSlice(content: string, index: number): string {
  const end = content.indexOf(");", index);
  return content.slice(index, end === -1 ? index + 400 : end + 2);
}

function localStringConstants(content: string): Map<string, string> {
  const constants = new Map<string, string>();
  const re = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(['"`])([^'"`$]*)\2/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(content)) !== null) {
    constants.set(match[1], match[3]);
  }
  return constants;
}

function canonicalizeLocalPath(value: string): string {
  const noOrigin = value.replace(/^https?:\/\/[^/]+/i, "");
  const pathOnly = noOrigin.split("?")[0].replace(/\/+/g, "/");
  return pathOnly.length > 1 ? pathOnly.replace(/\/$/, "") : pathOnly;
}

function canonicalizeTemplate(value: string): string {
  return canonicalizeLocalPath(
    value.replace(/\$\{\s*([A-Za-z_$][\w$]*)\s*\}/g, ":$1").replace(/\$\{[^}]+\}/g, ":param"),
  );
}

function resolveRequestUrl(input: {
  expression: string;
  constants: Map<string, string>;
}): Pick<FetchCall, "url" | "rawUrl" | "dynamic" | "resolver" | "reason"> {
  const expression = input.expression.trim();
  const quote = expression[0];
  if (quote === "'" || quote === "\"" || quote === "`") {
    const value = expression.slice(1, -1);
    if (quote === "`" && /\$\{/.test(value)) {
      const baseTemplate = value.match(/^\$\{([A-Za-z_$][\w$]*)\}(.*)$/);
      if (baseTemplate) {
        const base = input.constants.get(baseTemplate[1]);
        if (base?.startsWith("/")) {
          return {
            rawUrl: value,
            url: canonicalizeTemplate(`${base}${baseTemplate[2]}`),
            dynamic: false,
            resolver: "configured-local-base",
            reason: `Configured local base ${baseTemplate[1]} was resolved to ${base}.`,
          };
        }
      }
      return {
        rawUrl: value,
        url: canonicalizeTemplate(value),
        dynamic: false,
        resolver: "template-route",
        reason: "Template URL was normalized to a canonical route pattern.",
      };
    }
    return {
      rawUrl: value,
      url: canonicalizeLocalPath(value),
      dynamic: false,
      resolver: "literal",
      reason: "Literal request URL.",
    };
  }

  const configuredBase = expression.match(/^([A-Za-z_$][\w$]*)\s*\+\s*(['"`])([^'"`]*)\2$/);
  if (configuredBase) {
    const base = input.constants.get(configuredBase[1]);
    if (base?.startsWith("/")) {
      return {
        rawUrl: expression,
        url: canonicalizeLocalPath(`${base}${configuredBase[3]}`),
        dynamic: false,
        resolver: "configured-local-base",
        reason: `Configured local base ${configuredBase[1]} was resolved to ${base}.`,
      };
    }
  }

  const templateWithBase = expression.match(/^`?\$\{([A-Za-z_$][\w$]*)\}([^`]*)`?$/);
  if (templateWithBase) {
    const base = input.constants.get(templateWithBase[1]);
    if (base?.startsWith("/")) {
      return {
        rawUrl: expression,
        url: canonicalizeTemplate(`${base}${templateWithBase[2]}`),
        dynamic: false,
        resolver: "configured-local-base",
        reason: `Configured local base ${templateWithBase[1]} was resolved to ${base}.`,
      };
    }
  }

  const constant = input.constants.get(expression);
  if (constant?.startsWith("/")) {
    return {
      rawUrl: expression,
      url: canonicalizeLocalPath(constant),
      dynamic: false,
      resolver: "constant",
      reason: `Request URL constant ${expression} was resolved.`,
    };
  }

  return {
    rawUrl: expression,
    url: expression,
    dynamic: true,
    resolver: "constant",
    reason: "Request target is dynamic or not locally configured.",
  };
}

interface RequestHelper {
  name: string;
  urlTemplate: string;
  pathParam: string | null;
  method: HttpMethod;
  bodyParam: string | null;
  headersParam: string | null;
  line: number;
  column: number;
}

function createRequestSourceFile(content: string): TsSourceFile {
  const project = new Project({
    useInMemoryFileSystem: true,
    compilerOptions: {
      allowJs: true,
      jsx: 1,
      skipLibCheck: true,
    },
  });
  return project.createSourceFile("manifest-request-source.tsx", content, { overwrite: true });
}

function normalizeExpressionText(expression: string): string {
  return expression.trim().replace(/;$/, "");
}

function getStringLiteralText(expression: Expression | undefined): string | null {
  if (!expression) {
    return null;
  }
  if (Node.isStringLiteral(expression) || Node.isNoSubstitutionTemplateLiteral(expression)) {
    return expression.getLiteralText();
  }
  return null;
}

function getObjectProperty(
  objectLiteral: ObjectLiteralExpression | undefined,
  name: string,
): Expression | null {
  if (!objectLiteral) {
    return null;
  }
  for (const property of objectLiteral.getProperties()) {
    if (!Node.isPropertyAssignment(property)) {
      continue;
    }
    const propertyName = property.getName().replace(/^["']|["']$/g, "");
    if (propertyName === name) {
      return property.getInitializer() ?? null;
    }
  }
  return null;
}

function methodFromOptions(options: ObjectLiteralExpression | undefined): HttpMethod | null {
  const methodText = getStringLiteralText(getObjectProperty(options, "method") ?? undefined);
  const method = methodText?.toUpperCase() as HttpMethod | undefined;
  return method && HTTP_METHODS.includes(method) ? method : null;
}

function expressionFromOptions(
  options: ObjectLiteralExpression | undefined,
  propertyName: "body" | "headers",
): string | undefined {
  const expression = getObjectProperty(options, propertyName);
  return expression ? normalizeExpressionText(expression.getText()) : undefined;
}

/** The literal string value of an expression (string literal or bound constant). */
function stringLiteralValue(expression: Expression, constants: Map<string, string>): string | null {
  if (Node.isStringLiteral(expression) || Node.isNoSubstitutionTemplateLiteral(expression)) {
    return expression.getLiteralText();
  }
  if (Node.isIdentifier(expression)) {
    return constants.get(expression.getText()) ?? null;
  }
  return null;
}

/** Flattens a left-nested `a + b + c` concatenation into its operand list. */
function flattenConcat(expression: Expression): Expression[] {
  if (
    Node.isBinaryExpression(expression) &&
    expression.getOperatorToken().getKind() === SyntaxKind.PlusToken
  ) {
    return [
      ...flattenConcat(expression.getLeft()),
      ...flattenConcat(expression.getRight()),
    ];
  }
  return [expression];
}

function sourceExpressionForUrl(input: {
  expression: Expression;
  constants: Map<string, string>;
}): string {
  if (Node.isIdentifier(input.expression)) {
    const constant = input.constants.get(input.expression.getText());
    return constant ? JSON.stringify(constant) : input.expression.getText();
  }
  if (
    Node.isBinaryExpression(input.expression) &&
    input.expression.getOperatorToken().getKind() === SyntaxKind.PlusToken
  ) {
    const parts = flattenConcat(input.expression);
    let template = "";
    let sawLiteral = false;
    let sawDynamic = false;
    for (const part of parts) {
      const literal = stringLiteralValue(part, input.constants);
      if (literal !== null) {
        template += literal;
        if (literal.length > 0) {
          sawLiteral = true;
        }
      } else {
        template += "${" + (Node.isIdentifier(part) ? part.getText() : "param") + "}";
        sawDynamic = true;
      }
    }
    // Fully literal concatenation folds to a literal string.
    if (sawLiteral && !sawDynamic) {
      return JSON.stringify(template);
    }
    // `"/api/users/" + id` → a parameterized LOCAL path (matchable against
    // `/api/users/:id`), but only when the concatenation starts with a literal
    // local prefix. A dynamic/absolute base stays dynamic (external/unknown),
    // never a fabricated local path.
    const firstLiteral = stringLiteralValue(parts[0], input.constants);
    if (sawLiteral && sawDynamic && firstLiteral !== null && firstLiteral.startsWith("/")) {
      return "`" + template + "`";
    }
  }
  return input.expression.getText();
}

function responseConsumptionNear(content: string, call: CallExpression): string | undefined {
  const after = content.slice(call.getEnd(), Math.min(content.length, call.getEnd() + 500));
  const match = after.match(/\.(json|text|blob|arrayBuffer)\s*\(/);
  return match ? `${match[1]}()` : undefined;
}

function locationOfTsNode(content: string, node: Node): { line: number; column: number } {
  return locationOfIndex(content, node.getStart());
}

function collectRequestHelpers(
  content: string,
  sourceFile: TsSourceFile,
): Map<string, RequestHelper> {
  const helpers = new Map<string, RequestHelper>();

  const addFunction = (fn: FunctionDeclaration): void => {
    const name = fn.getName();
    if (!name) {
      return;
    }
    const fetchCall = fn.getDescendantsOfKind(SyntaxKind.CallExpression).find((call) => {
      const expression = call.getExpression();
      return Node.isIdentifier(expression) && expression.getText() === "fetch";
    });
    if (!fetchCall) {
      return;
    }
    const params = fn.getParameters().map((param) => param.getName());
    const [urlArg, optionsArg] = fetchCall.getArguments();
    if (!urlArg || !Node.isExpression(urlArg)) {
      return;
    }
    const options = Node.isObjectLiteralExpression(optionsArg) ? optionsArg : undefined;
    const urlTemplate = urlArg.getText();
    const bodyText = expressionFromOptions(options, "body") ?? "";
    const headersText = expressionFromOptions(options, "headers") ?? "";
    const pathParam = params.find((param) => new RegExp(`\\b${param}\\b`).test(urlTemplate)) ?? null;
    const bodyParam = params.find((param) => new RegExp(`\\b${param}\\b`).test(bodyText)) ?? null;
    const headersParam = params.find((param) => new RegExp(`\\b${param}\\b`).test(headersText)) ?? null;
    const method = methodFromOptions(options) ?? "GET";
    const location = locationOfTsNode(content, fn);
    helpers.set(name, {
      name,
      urlTemplate,
      pathParam,
      method,
      bodyParam,
      headersParam,
      line: location.line,
      column: location.column,
    });
  };

  for (const fn of sourceFile.getFunctions()) {
    addFunction(fn);
  }

  return helpers;
}

function stripUrlExpression(expression: string): string {
  const trimmed = expression.trim();
  if (
    (trimmed.startsWith("`") && trimmed.endsWith("`")) ||
    (trimmed.startsWith("\"") && trimmed.endsWith("\"")) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function applyRequestHelper(input: {
  helper: RequestHelper;
  call: CallExpression;
  constants: Map<string, string>;
}): {
  urlExpression: string;
  bodyExpression?: string;
  headersExpression?: string;
} | null {
  const args = input.call.getArguments();
  if (!input.helper.pathParam) {
    return null;
  }
  const params = input.call.getExpression().getFirstAncestorByKind(SyntaxKind.FunctionDeclaration)?.getParameters() ?? [];
  void params;

  const helperDeclaration = input.call
    .getSourceFile()
    .getFunction(input.helper.name);
  const helperParamNames = helperDeclaration?.getParameters().map((param) => param.getName()) ?? [];
  const pathIndex = helperParamNames.indexOf(input.helper.pathParam);
  if (pathIndex < 0) {
    return null;
  }
  const pathArg = args[pathIndex];
  if (!pathArg || !Node.isExpression(pathArg)) {
    return null;
  }

  const helperTemplate = stripUrlExpression(input.helper.urlTemplate);
  const pathText = stripUrlExpression(sourceExpressionForUrl({ expression: pathArg, constants: input.constants }));
  const combined = helperTemplate.replace(new RegExp(`\\$\\{\\s*${input.helper.pathParam}\\s*\\}|\\b${input.helper.pathParam}\\b`, "g"), pathText);
  const bodyIndex = input.helper.bodyParam ? helperParamNames.indexOf(input.helper.bodyParam) : -1;
  const headersIndex = input.helper.headersParam ? helperParamNames.indexOf(input.helper.headersParam) : -1;

  return {
    urlExpression: `\`${combined}\``,
    bodyExpression:
      bodyIndex >= 0 && args[bodyIndex] && Node.isExpression(args[bodyIndex])
        ? normalizeExpressionText(args[bodyIndex].getText())
        : undefined,
    headersExpression:
      headersIndex >= 0 && args[headersIndex] && Node.isExpression(args[headersIndex])
        ? normalizeExpressionText(args[headersIndex].getText())
        : undefined,
  };
}

function extractAstFetchCalls(content: string): FetchCall[] {
  const sourceFile = createRequestSourceFile(content);
  const constants = localStringConstants(content);
  const hasErrorHandling = /\bcatch\s*\(|\.catch\(|isError|onError|setError/.test(content);
  const helpers = collectRequestHelpers(content, sourceFile);
  const calls: FetchCall[] = [];

  for (const call of sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const expression = call.getExpression();
    const args = call.getArguments();
    const location = locationOfTsNode(content, call);
    const after = callSlice(content, call.getStart());

    if (Node.isIdentifier(expression) && expression.getText() === "fetch") {
      const ownerFunction = call.getFirstAncestorByKind(SyntaxKind.FunctionDeclaration);
      if (ownerFunction?.getName() && helpers.has(ownerFunction.getName()!)) {
        continue;
      }
      const [urlArg, optionsArg] = args;
      if (!urlArg || !Node.isExpression(urlArg)) {
        continue;
      }
      const options = Node.isObjectLiteralExpression(optionsArg) ? optionsArg : undefined;
      const requestUrl = resolveRequestUrl({
        expression: sourceExpressionForUrl({ expression: urlArg, constants }),
        constants,
      });
      calls.push({
        ...requestUrl,
        method: methodFromOptions(options) ?? "GET",
        bodyExpression: expressionFromOptions(options, "body"),
        headersExpression: expressionFromOptions(options, "headers"),
        responseConsumption: responseConsumptionNear(content, call),
        line: location.line,
        column: location.column,
        hasErrorHandling,
        awaited: isAwaited(content, call.getStart(), after),
      });
      continue;
    }

    if (Node.isPropertyAccessExpression(expression)) {
      const methodName = expression.getName().toUpperCase() as HttpMethod;
      if (HTTP_METHODS.includes(methodName) && args[0] && Node.isExpression(args[0])) {
        const requestUrl = resolveRequestUrl({
          expression: sourceExpressionForUrl({ expression: args[0], constants }),
          constants,
        });
        // Reject look-alike member calls (`searchParams.get`, `formData.get`,
        // `headers.get`, `map.delete`) that share the `.get/.post` shape but
        // never issue a request. Only a client receiver or a real request path
        // qualifies as an HTTP call.
        if (
          !looksLikeHttpClientCall({
            receiverText: expression.getExpression().getText(),
            url: requestUrl.url,
            rawUrl: requestUrl.rawUrl,
            dynamic: requestUrl.dynamic,
          })
        ) {
          continue;
        }
        const options = Node.isObjectLiteralExpression(args[1]) ? args[1] : undefined;
        calls.push({
          ...requestUrl,
          method: methodName,
          bodyExpression: args[1] && !Node.isObjectLiteralExpression(args[1]) ? normalizeExpressionText(args[1].getText()) : expressionFromOptions(options, "body"),
          headersExpression: expressionFromOptions(options, "headers"),
          responseConsumption: responseConsumptionNear(content, call),
          line: location.line,
          column: location.column,
          hasErrorHandling,
          awaited: isAwaited(content, call.getStart(), after),
          resolver: "axios",
          reason: `Axios request URL. ${requestUrl.reason}`,
        });
      }
      continue;
    }

    if (Node.isIdentifier(expression) && helpers.has(expression.getText())) {
      const helper = helpers.get(expression.getText())!;
      const resolved = applyRequestHelper({ helper, call, constants });
      if (!resolved) {
        continue;
      }
      const requestUrl = resolveRequestUrl({
        expression: resolved.urlExpression,
        constants,
      });
      calls.push({
        ...requestUrl,
        method: helper.method,
        bodyExpression: resolved.bodyExpression,
        headersExpression: resolved.headersExpression,
        responseConsumption: responseConsumptionNear(content, call),
        helperName: helper.name,
        helperLine: helper.line,
        helperColumn: helper.column,
        line: location.line,
        column: location.column,
        hasErrorHandling,
        awaited: isAwaited(content, call.getStart(), after),
        resolver: "request-wrapper",
        reason: `Request helper ${helper.name} resolved to fetch(). ${requestUrl.reason}`,
      });
    }
  }

  return calls;
}

/** Splits a concatenation on `+` at the top level (ignoring `+` inside quotes). */
function splitTopLevelPlus(raw: string): string[] {
  const parts: string[] = [];
  let current = "";
  let quote: string | null = null;
  for (const ch of raw) {
    if (quote) {
      current += ch;
      if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "+") {
      parts.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  parts.push(current);
  return parts.map((part) => part.trim()).filter((part) => part.length > 0);
}

/**
 * Resolves a (possibly concatenated) request-URL expression from the regex
 * fallback the same way the AST path does: `"/api/users/" + id` becomes the
 * matchable parameterized path `/api/users/:id`, while a dynamic/absolute base
 * stays dynamic. Fully-literal concatenations fold to a literal.
 */
function resolveRequestExpression(
  raw: string,
  constants: Map<string, string>,
): Pick<FetchCall, "url" | "rawUrl" | "dynamic" | "resolver" | "reason"> {
  const trimmed = raw.trim();
  if (!trimmed.includes("+")) {
    return resolveRequestUrl({ expression: trimmed, constants });
  }
  const parts = splitTopLevelPlus(trimmed);
  const literalOf = (part: string): string | null => {
    const quoted = part.match(/^(['"`])([\s\S]*)\1$/);
    if (quoted) {
      return quoted[2];
    }
    return constants.get(part) ?? null;
  };
  let template = "";
  let sawLiteral = false;
  let sawDynamic = false;
  for (const part of parts) {
    const literal = literalOf(part);
    if (literal !== null) {
      template += literal;
      if (literal.length > 0) {
        sawLiteral = true;
      }
    } else {
      template += "${" + (/^[A-Za-z_$][\w$]*$/.test(part) ? part : "param") + "}";
      sawDynamic = true;
    }
  }
  if (sawLiteral && !sawDynamic) {
    return resolveRequestUrl({ expression: JSON.stringify(template), constants });
  }
  const firstLiteral = literalOf(parts[0]);
  if (sawLiteral && sawDynamic && firstLiteral !== null && firstLiteral.startsWith("/")) {
    return resolveRequestUrl({ expression: "`" + template + "`", constants });
  }
  return resolveRequestUrl({ expression: trimmed, constants });
}

export function extractFetchCalls(content: string): FetchCall[] {
  const calls: FetchCall[] = [];
  const seen = new Set<string>();
  const hasErrorHandling = /\bcatch\s*\(|\.catch\(|isError|onError|setError/.test(content);
  const constants = localStringConstants(content);
  const addCall = (call: FetchCall): void => {
    const key = `${call.line}:${call.column}:${call.method}:${call.url}:${call.resolver}`;
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    calls.push(call);
  };

  for (const astCall of extractAstFetchCalls(content)) {
    addCall(astCall);
  }
  if (calls.length > 0) {
    return calls;
  }

  const fetchRe =
    /\bfetch\(\s*((?:`[^`]*`|'[^']*'|"[^"]*"|[A-Za-z_$][\w$]*)(?:\s*\+\s*(?:`[^`]*`|'[^']*'|"[^"]*"|[A-Za-z_$][\w$.]*))*)/g;
  let match: RegExpExecArray | null;
  while ((match = fetchRe.exec(content)) !== null) {
    const arg = match[1];
    const location = locationOfIndex(content, match.index);
    const after = callSlice(content, match.index);
    const methodMatch = after.match(/method:\s*['"`](\w+)['"`]/);
    const method = (methodMatch?.[1]?.toUpperCase() as HttpMethod) ?? "GET";
    const requestUrl = resolveRequestExpression(arg, constants);
    addCall({
      ...requestUrl,
      method: HTTP_METHODS.includes(method) ? method : "GET",
      line: location.line,
      column: location.column,
      hasErrorHandling,
      awaited: isAwaited(content, match.index, after),
    });
  }

  const axiosRe = /\b([\w$]+)\.(get|post|put|patch|delete)\(\s*(`[^`]*`|'[^']*'|"[^"]*")/gi;
  while ((match = axiosRe.exec(content)) !== null) {
    const method = match[2].toUpperCase() as HttpMethod;
    const arg = match[3];
    const requestUrl = resolveRequestUrl({ expression: arg, constants });
    if (
      !looksLikeHttpClientCall({
        receiverText: match[1],
        url: requestUrl.url,
        rawUrl: requestUrl.rawUrl,
        dynamic: requestUrl.dynamic,
      })
    ) {
      continue;
    }
    const after = callSlice(content, match.index);
    addCall({
      ...requestUrl,
      method,
      line: locationOfIndex(content, match.index).line,
      column: locationOfIndex(content, match.index).column,
      hasErrorHandling,
      awaited: isAwaited(content, match.index, after),
      resolver: "axios",
      reason: `Axios request URL. ${requestUrl.reason}`,
    });
  }

  return calls;
}

/** True when the file manages an async loading/pending indicator. */
export function hasLoadingState(content: string): boolean {
  return /\b(isLoading|setLoading|loading|isPending|isFetching|useTransition|startTransition|Suspense|isSubmitting)\b/.test(
    content,
  );
}

/** True when the file shows a success outcome (toast/redirect/success state). */
export function hasSuccessIndicator(content: string): boolean {
  return /\b(setSuccess|toast\.success|router\.push|redirect\(|setSubmitted|onSuccess|showSuccess)\b/.test(
    content,
  );
}

/** True when a route/service returns hardcoded mock/placeholder data. */
export function usesMockData(content: string): boolean {
  return /\b(mockData|MOCK_[A-Z]|faker\.|dummyData|sampleData|hardcoded|__MOCK__|placeholderData)\b/.test(
    content,
  );
}

export interface EnvRef {
  name: string;
  line: number;
}

export function extractEnvRefs(content: string): EnvRef[] {
  const refs: EnvRef[] = [];
  const seen = new Set<string>();
  const re = /\b(?:process\.env|import\.meta\.env)\.([A-Z0-9_]+)\b/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(content)) !== null) {
    if (!seen.has(match[1])) {
      seen.add(match[1]);
      refs.push({ name: match[1], line: lineOfIndex(content, match.index) });
    }
  }
  return refs;
}

/** Parses documented env var names from a `.env.example`-style file body. */
export function parseEnvExample(content: string): string[] {
  const names: string[] = [];
  for (const line of content.split("\n")) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=/);
    if (match) {
      names.push(match[1]);
    }
  }
  return names;
}

export interface PrismaCall {
  model: string;
  write: boolean;
  line: number;
  column: number;
}

export function extractPrismaCalls(content: string): PrismaCall[] {
  const calls: PrismaCall[] = [];
  const re = /\b(?:prisma|db|tx)\.(\w+)\.(create|createMany|update|updateMany|upsert|delete|deleteMany|findUnique|findFirst|findMany|count|aggregate)\b/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(content)) !== null) {
    const write = /^(create|update|upsert|delete)/.test(match[2]);
    const location = locationOfIndex(content, match.index);
    calls.push({ model: match[1], write, line: location.line, column: location.column });
  }
  return calls;
}

export function isUiFile(path: string): boolean {
  return /\.(tsx|jsx|vue|svelte)$/.test(path);
}
