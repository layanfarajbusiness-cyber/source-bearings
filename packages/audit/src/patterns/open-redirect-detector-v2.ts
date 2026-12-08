import {
  Node,
  Project,
  SyntaxKind,
  type CallExpression,
  type Expression,
  type Identifier,
  type SourceFile,
} from "ts-morph";
import { FileRole, type ClassifiedFile } from "../types/file-role";
import type {
  AuditV2DetectionResult,
  AuditV2PatternDetector,
} from "./detector-contract";

type RedirectTaint = {
  source: string;
  redirectTarget: string;
  confidence: AuditV2DetectionResult["confidence"];
  severityHint?: NonNullable<AuditV2DetectionResult["severity"]>;
  manualReview?: boolean;
};

type RedirectRisk = {
  status?: AuditV2DetectionResult["status"];
  severity: NonNullable<AuditV2DetectionResult["severity"]>;
  confidence: AuditV2DetectionResult["confidence"];
  line: number;
  surface: string;
  surfaceType: string;
  source: string;
  sink: string;
  redirectTarget: string;
  missingControl: string;
  problem: string;
  evidence: string[];
  recommendation: string;
};

type TaintState = {
  tainted: Map<string, RedirectTaint>;
  safeVariables: Set<string>;
};

type SinkCandidate = {
  expression: Expression;
  sink: string;
  line: number;
  index: number;
};

const P18_EXTERNAL_RULE_ID = "SEC-WEB-OPEN-REDIRECT-001";

const REDIRECT_PARAM_NAMES = new Set(
  [
    "next",
    "returnTo",
    "returnUrl",
    "redirect",
    "redirectUrl",
    "redirect_uri",
    "callbackUrl",
    "callback",
    "continue",
    "continueUrl",
    "destination",
    "url",
    "target",
    "to",
    "goto",
    "from",
    "back",
    "path",
    "nextUrl",
    "relayState",
    "state",
    "fwd",
    "forward",
    "return_url",
  ].map((name) => name.toLowerCase()),
);

const HEADER_SOURCE_NAMES = new Set([
  "referer",
  "referrer",
  "origin",
  "host",
  "x-forwarded-host",
  "x-return-to",
]);

const SAFE_FILE_PATH_RE =
  /(?:^|\/)(?:docs?|documentation|tests?|__tests__|fixtures?|examples?|mocks?|generated|__generated__|migrations?|seeds?)(?:\/|$)|(?:^|\/)README(?:\.[a-z0-9]+)?$|\.(?:test|spec|d)\.[cm]?[jt]sx?$/i;

const SERVER_ROLES = new Set<FileRole>([
  FileRole.API_ROUTE,
  FileRole.SERVER_ACTION,
  FileRole.SERVICE,
  FileRole.AUTH_CONFIG,
  FileRole.UNKNOWN,
]);

const CLIENT_ROLES = new Set<FileRole>([FileRole.PAGE, FileRole.COMPONENT]);

const SAFE_HELPER_RE =
  /\b(?:safeRedirect|validateRedirectUrl|isSafeRedirectTarget|isAllowedRedirect|assertSafeReturnTo|assertSafeRedirect|ensureSafeRedirect|normalizeSafeRedirect|safeReturnTo|sanitizeRedirectUrl|sanitizeRedirect|sanitizeRedirectTarget|sanitizeReturnTo|sanitizeReturnUrl|sanitizeNextUrl)\s*\(/i;

const SAFE_ASSERT_HELPER_RE =
  /\b(?:assertSafeReturnTo|assertSafeRedirect|ensureSafeRedirect)\s*\(/i;

const UNRESOLVED_HELPER_RE =
  /\b(?:normalizeRedirect|resolveRedirect|resolveReturnTo|redirectTargetFor|getRedirectTarget|buildRedirectTarget|getCallbackUrl|authRedirect|providerRedirect|redirectForTenant|verifyRedirectCookie|decodeSignedCookie|isTenantRedirectAllowed)\s*\(/i;

const SIGNED_STATE_RE =
  /\b(?:verifySignedState|decodeSignedState|decryptState|consumeOAuthState|getSafeRedirectForState|stateStore\.get|serverStateStore\.get|validateRelayState|verifyRelayState)\s*\(/i;

const ROUTE_TOKEN_MAP_RE =
  /\[[^\]]+\]\s*\?\?\s*["']\/(?!\/)[^"']*["']/;

const AUTH_FLOW_RE =
  /(?:auth|oauth|oidc|saml|login|logout|signin|sign-in|signup|sign-up|password|reset|magic|mfa|invite|session|callback|checkout|payment|admin)/i;

function normalizeDetectorPath(pathValue: string): string {
  return pathValue
    .replace(/\\/g, "/")
    .replace(/^\.\/+/, "")
    .replace(/^\/+/, "");
}

function normalizedPath(file: ClassifiedFile): string {
  return normalizeDetectorPath(file.path || file.fileName);
}

function normalizedLowerPath(file: ClassifiedFile): string {
  return normalizedPath(file).toLowerCase();
}

function shouldSkipFile(file: ClassifiedFile): boolean {
  const path = normalizedPath(file);

  return (
    SAFE_FILE_PATH_RE.test(path) ||
    (/(?:safe[-_]?redirect|redirect[-_]?utils?)\.[cm]?[jt]s$/i.test(path) &&
      /\b(?:safeRedirect|isSafeRedirectTarget|validateRedirectUrl)\b/.test(
        file.content,
      ))
  );
}

function hasRelevantRole(file: ClassifiedFile): boolean {
  return file.roles.some((role) => SERVER_ROLES.has(role) || CLIENT_ROLES.has(role));
}

function isClientReachableFile(file: ClassifiedFile): boolean {
  return (
    file.roles.some((role) => CLIENT_ROLES.has(role)) ||
    /^\s*["']use client["'];?/m.test(file.content)
  );
}

function createSourceFile(file: ClassifiedFile): SourceFile {
  const project = new Project({
    useInMemoryFileSystem: true,
    skipAddingFilesFromTsConfig: true,
  });

  return project.createSourceFile(file.path || file.fileName, file.content, {
    overwrite: true,
  });
}

function callName(call: CallExpression): string {
  return call.getExpression().getText().replace(/\s+/g, "");
}

function literalValue(expression: Expression | undefined): string | null {
  if (!expression) return null;

  if (
    Node.isStringLiteral(expression) ||
    Node.isNoSubstitutionTemplateLiteral(expression)
  ) {
    return expression.getLiteralText();
  }

  return null;
}

function normalizeParamName(value: string): string {
  return value.replace(/[_-]/g, "").toLowerCase();
}

function isRedirectLikeName(name: string | undefined): boolean {
  if (!name) return false;

  const normalized = name.toLowerCase();

  if (REDIRECT_PARAM_NAMES.has(normalized)) return true;

  const compact = normalizeParamName(name);

  return [
    "returnto",
    "returnurl",
    "redirecturl",
    "callbackurl",
    "continueurl",
    "nexturl",
    "relaystate",
    "returnurl",
    "returnuri",
  ].includes(compact);
}

function rootIdentifier(expression: Expression | undefined): string | null {
  if (!expression) return null;

  if (Node.isIdentifier(expression)) {
    return expression.getText();
  }

  if (Node.isPropertyAccessExpression(expression)) {
    return rootIdentifier(expression.getExpression());
  }

  if (Node.isElementAccessExpression(expression)) {
    return rootIdentifier(expression.getExpression());
  }

  if (Node.isCallExpression(expression)) {
    return rootIdentifier(expression.getExpression());
  }

  return null;
}

function unwrapExpression(expression: Expression): Expression {
  if (
    Node.isParenthesizedExpression(expression) ||
    Node.isAsExpression(expression) ||
    Node.isNonNullExpression(expression)
  ) {
    return unwrapExpression(expression.getExpression());
  }

  return expression;
}

function propertyNameFromExpression(expression: Expression): string | null {
  if (Node.isPropertyAccessExpression(expression)) {
    return expression.getName();
  }

  if (Node.isElementAccessExpression(expression)) {
    const argument = expression.getArgumentExpression();

    if (argument && Node.isExpression(argument)) {
      return literalValue(argument);
    }
  }

  return null;
}

function findVariableDeclaration(
  sourceFile: SourceFile,
  identifier: Identifier,
) {
  return sourceFile
    .getDescendantsOfKind(SyntaxKind.VariableDeclaration)
    .find((declaration) => declaration.getName() === identifier.getText());
}

function sourceFromText(text: string): RedirectTaint | null {
  const compact = text.replace(/\s+/g, "");

  const getCall = /(?:searchParams|queryParams|useSearchParams\(\)|newURLSearchParams\([^)]*\))\.get\(\s*["'`]([^"'`]+)["'`]\s*\)/i.exec(
    compact,
  );

  if (getCall?.[1] && isRedirectLikeName(getCall[1])) {
    return highTaint(`query parameter: ${getCall[1]}`, getCall[1]);
  }

  const searchParamsGet = /(?:^|\.)(?:nextUrl|url)\.searchParams\.get\(\s*["'`]([^"'`]+)["'`]\s*\)/i.exec(
    compact,
  );

  if (searchParamsGet?.[1] && isRedirectLikeName(searchParamsGet[1])) {
    return highTaint(`query parameter: ${searchParamsGet[1]}`, searchParamsGet[1]);
  }

  const requestQuery = /\b(?:req|request|ctx|c)\.query(?:\.([A-Za-z_$][\w$]*)|\[\s*["'`]([^"'`]+)["'`]\s*\])/i.exec(
    text,
  );
  const queryName = requestQuery?.[1] ?? requestQuery?.[2];

  if (queryName && isRedirectLikeName(queryName)) {
    return highTaint(`query parameter: ${queryName}`, queryName);
  }

  const queryMethod = /\b(?:ctx|c|request|req)\.?(?:req\.)?query\s*\(\s*["'`]([^"'`]+)["'`]\s*\)/i.exec(
    text,
  );

  if (queryMethod?.[1] && isRedirectLikeName(queryMethod[1])) {
    return highTaint(`query parameter: ${queryMethod[1]}`, queryMethod[1]);
  }

  const bodyField = /\b(?:req|request|ctx|c)?\.?body(?:\.([A-Za-z_$][\w$]*)|\[\s*["'`]([^"'`]+)["'`]\s*\])|\bbody(?:\.([A-Za-z_$][\w$]*)|\[\s*["'`]([^"'`]+)["'`]\s*\])/i.exec(
    text,
  );
  const bodyName = bodyField?.[1] ?? bodyField?.[2] ?? bodyField?.[3] ?? bodyField?.[4];

  if (bodyName && isRedirectLikeName(bodyName)) {
    return highTaint(`request body field: ${bodyName}`, bodyName);
  }

  const paramsField = /\b(?:params|routeParams)(?:\.([A-Za-z_$][\w$]*)|\[\s*["'`]([^"'`]+)["'`]\s*\])/i.exec(
    text,
  );
  const paramsName = paramsField?.[1] ?? paramsField?.[2];

  if (paramsName && isRedirectLikeName(paramsName)) {
    return highTaint(`route parameter: ${paramsName}`, paramsName);
  }

  const formDataGet = /\bformData\.get\(\s*["'`]([^"'`]+)["'`]\s*\)/i.exec(text);

  if (formDataGet?.[1] && isRedirectLikeName(formDataGet[1])) {
    return highTaint(`formData field: ${formDataGet[1]}`, formDataGet[1]);
  }

  const cookieGet = /(?:cookies\(\)|cookies|req\.cookies|request\.cookies)(?:\.get\(\s*["'`]([^"'`]+)["'`]\s*\)|\.([A-Za-z_$][\w$]*))/i.exec(
    text,
  );
  const cookieName = cookieGet?.[1] ?? cookieGet?.[2];

  if (cookieName && isRedirectLikeName(cookieName)) {
    return highTaint(`client-controlled cookie: ${cookieName}`, cookieName);
  }

  const headerGet = /(?:headers\(\)|headers|req\.headers|request\.headers)(?:\.get\(\s*["'`]([^"'`]+)["'`]\s*\)|\.([A-Za-z_$][\w$]*))/i.exec(
    text,
  );
  const headerName = (headerGet?.[1] ?? headerGet?.[2])?.toLowerCase();

  if (headerName && HEADER_SOURCE_NAMES.has(headerName)) {
    return highTaint(`request header: ${headerName}`, headerName);
  }

  const storedRedirect =
    /\b(?:link|shortlink|destination)\.(?:url|targetUrl|destination|redirectUrl)\b|\b(?:user|profile|tenant|org|workspace|account|branding|settings|destination|shortlink|link)\.[A-Za-z_$][\w$.]*(?:redirectUrl|callbackUrl|returnUrl|website|destination|targetUrl|url)\b/i.exec(
      text,
    );

  if (storedRedirect) {
    return {
      source: "stored user-controlled redirect URL",
      redirectTarget: storedRedirect[0],
      confidence: "medium",
      severityHint: "warning",
    };
  }

  return null;
}

function highTaint(source: string, redirectTarget: string): RedirectTaint {
  return {
    source,
    redirectTarget,
    confidence: "high",
  };
}

function combineTaint(
  first: RedirectTaint | null,
  second: RedirectTaint | null,
): RedirectTaint | null {
  if (!first) return second;
  if (!second) return first;

  if (first.confidence === "low" || second.confidence === "low") {
    return {
      ...first,
      confidence: "low",
      severityHint: first.severityHint ?? second.severityHint ?? "info",
      manualReview: true,
    };
  }

  if (first.confidence === "medium" || second.confidence === "medium") {
    return {
      ...first,
      confidence: "medium",
      severityHint: first.severityHint ?? second.severityHint,
    };
  }

  return first;
}

function safeHelperCall(expression: Expression): boolean {
  return SAFE_HELPER_RE.test(expression.getText());
}

function unresolvedHelperCallWithTaint(
  expression: Expression,
  state: TaintState,
): RedirectTaint | null {
  if (!Node.isCallExpression(expression)) return null;
  if (!UNRESOLVED_HELPER_RE.test(expression.getExpression().getText())) return null;

  const taintedArg = expression
    .getArguments()
    .filter(Node.isExpression)
    .map((arg) => taintForExpression(arg, state))
    .find(Boolean);

  if (!taintedArg) return null;

  return {
    ...taintedArg,
    confidence: "low",
    severityHint: "info",
    manualReview: true,
  };
}

function taintForExpression(
  expression: Expression,
  state: TaintState,
): RedirectTaint | null {
  const current = unwrapExpression(expression);
  const literal = literalValue(current);

  if (literal !== null) return null;

  if (safeHelperCall(current)) return null;

  if (Node.isIdentifier(current)) {
    if (state.safeVariables.has(current.getText())) return null;

    return state.tainted.get(current.getText()) ?? null;
  }

  const textTaint = sourceFromText(current.getText());
  if (textTaint) return textTaint;

  const unresolved = unresolvedHelperCallWithTaint(current, state);
  if (unresolved) return unresolved;

  if (Node.isPropertyAccessExpression(current) || Node.isElementAccessExpression(current)) {
    const root = rootIdentifier(current);

    if (root && state.tainted.has(root)) {
      return state.tainted.get(root) ?? null;
    }
  }

  if (Node.isCallExpression(current)) {
    const name = callName(current);

    if (
      /^(?:decodeURIComponent|decodeURI|atob|JSON\.parse|String|String\.raw)$/.test(
        name,
      ) ||
      /\.toString$/.test(name)
    ) {
      return current
        .getArguments()
        .filter(Node.isExpression)
        .map((arg) => taintForExpression(arg, state))
        .find(Boolean) ?? null;
    }

    const receiverRoot = rootIdentifier(current.getExpression());
    if (receiverRoot && state.tainted.has(receiverRoot)) {
      return state.tainted.get(receiverRoot) ?? null;
    }
  }

  if (Node.isNewExpression(current)) {
    return current
      .getArguments()
      .filter(Node.isExpression)
      .map((arg) => taintForExpression(arg, state))
      .reduce<RedirectTaint | null>(combineTaint, null);
  }

  if (Node.isBinaryExpression(current)) {
    return combineTaint(
      taintForExpression(current.getLeft(), state),
      taintForExpression(current.getRight(), state),
    );
  }

  if (Node.isConditionalExpression(current)) {
    return [current.getCondition(), current.getWhenTrue(), current.getWhenFalse()]
      .map((part) => taintForExpression(part, state))
      .reduce<RedirectTaint | null>(combineTaint, null);
  }

  if (Node.isTemplateExpression(current)) {
    return current
      .getTemplateSpans()
      .map((span) => taintForExpression(span.getExpression(), state))
      .reduce<RedirectTaint | null>(combineTaint, null);
  }

  return current
    .getDescendants()
    .filter(Node.isExpression)
    .map((descendant) => taintForExpression(descendant, state))
    .reduce<RedirectTaint | null>(combineTaint, null);
}

function isInternalPathLiteral(value: string): boolean {
  return (
    value.startsWith("/") &&
    !value.startsWith("//") &&
    !/^[a-z][a-z0-9+.-]*:/i.test(value)
  );
}

function initializerLooksSafeRedirectMap(expression: Expression): boolean {
  const text = expression.getText();

  return (
    ROUTE_TOKEN_MAP_RE.test(text) &&
    /["']\/(?!\/)[^"']*["']/.test(text) &&
    !/https?:\/\//i.test(text)
  );
}

function newUrlTargetIsEnvBackedInternalPath(expression: Expression): boolean {
  if (!Node.isTemplateExpression(expression)) {
    return false;
  }

  const literalText = [
    expression.getHead().getLiteralText(),
    ...expression.getTemplateSpans().map((span) =>
      span.getLiteral().getLiteralText(),
    ),
  ].join("${}");

  return literalText.startsWith("${}") && isInternalPathLiteral(literalText.slice(3));
}

function expressionIsCurrentRequestOrigin(
  expression: Expression,
  sourceFile: SourceFile,
): boolean {
  if (!Node.isPropertyAccessExpression(expression)) {
    return false;
  }

  if (expression.getName() !== "origin") return false;

  const receiver = expression.getExpression();
  const receiverText = receiver.getText().replace(/\s+/g, "");

  if (/^(?:req|request)\.nextUrl$/.test(receiverText)) return true;

  if (!Node.isIdentifier(receiver)) return false;

  const declaration = findVariableDeclaration(sourceFile, receiver);
  const initializerText = declaration?.getInitializer()?.getText() ?? "";

  return (
    /\bnew\s+URL\s*\(\s*(?:req|request)\.url\s*\)/.test(initializerText) ||
    /^(?:req|request)\.nextUrl$/.test(initializerText.replace(/\s+/g, ""))
  );
}

function expressionIsSameOriginConcatenation(
  expression: Expression,
  sourceFile: SourceFile,
): boolean {
  if (!Node.isBinaryExpression(expression)) return false;

  if (expression.getOperatorToken().getKind() !== SyntaxKind.PlusToken) {
    return false;
  }

  return expressionIsCurrentRequestOrigin(expression.getLeft(), sourceFile);
}

function expressionIsClearlySafe(
  expression: Expression,
  sourceFile: SourceFile,
  state: TaintState,
): boolean {
  const current = unwrapExpression(expression);
  const literal = literalValue(current);

  if (literal !== null) {
    return isInternalPathLiteral(literal);
  }

  if (safeHelperCall(current)) return true;
  if (initializerLooksSafeRedirectMap(current)) return true;
  if (expressionIsSameOriginConcatenation(current, sourceFile)) return true;

  if (Node.isIdentifier(current)) {
    if (state.safeVariables.has(current.getText())) return true;

    const declaration = findVariableDeclaration(sourceFile, current);
    const initializer = declaration?.getInitializer();

    if (!initializer) return false;

    return expressionIsClearlySafe(initializer, sourceFile, state);
  }

  if (Node.isCallExpression(current)) {
    const receiverRoot = rootIdentifier(current.getExpression());

    if (receiverRoot && state.safeVariables.has(receiverRoot)) {
      return true;
    }
  }

  if (Node.isNewExpression(current)) {
    const [target, base] = current.getArguments().filter(Node.isExpression);
    const targetLiteral = literalValue(target);

    if (targetLiteral !== null && isInternalPathLiteral(targetLiteral)) {
      return true;
    }

    if (target && newUrlTargetIsEnvBackedInternalPath(target) && base) {
      return true;
    }
  }

  return false;
}

function variableLooksSafe(
  initializer: Expression,
  sourceFile: SourceFile,
  state: TaintState,
): boolean {
  return expressionIsClearlySafe(initializer, sourceFile, state);
}

function collectTaintState(sourceFile: SourceFile): TaintState {
  const state: TaintState = {
    tainted: new Map(),
    safeVariables: new Set(),
  };

  for (let iteration = 0; iteration < 4; iteration += 1) {
    let changed = false;

    for (const declaration of sourceFile.getDescendantsOfKind(
      SyntaxKind.VariableDeclaration,
    )) {
      const initializer = declaration.getInitializer();
      if (!initializer) continue;

      const nameNode = declaration.getNameNode();

      if (Node.isObjectBindingPattern(nameNode)) {
        const initializerTaint = taintForExpression(initializer, state);

        if (!initializerTaint && !/req|request|body|json|formData|query|params/i.test(initializer.getText())) {
          continue;
        }

        for (const element of nameNode.getElements()) {
          const name = element.getNameNode().getText();
          const sourceName = element.getPropertyNameNode()?.getText() ?? name;

          if (!isRedirectLikeName(sourceName)) continue;

          if (!state.tainted.has(name)) {
            state.tainted.set(
              name,
              initializerTaint ?? highTaint(`request field: ${sourceName}`, sourceName),
            );
            changed = true;
          }
        }

        continue;
      }

      const name = declaration.getName();

      if (state.safeVariables.has(name)) continue;

      if (variableLooksSafe(initializer, sourceFile, state)) {
        state.safeVariables.add(name);
        changed = true;
        continue;
      }

      const taint = taintForExpression(initializer, state);

      if (taint && !state.tainted.has(name)) {
        state.tainted.set(name, {
          ...taint,
          redirectTarget: isRedirectLikeName(name) ? name : taint.redirectTarget,
        });
        changed = true;
      }
    }

    for (const binary of sourceFile.getDescendantsOfKind(SyntaxKind.BinaryExpression)) {
      if (binary.getOperatorToken().getKind() !== SyntaxKind.EqualsToken) continue;

      const left = binary.getLeft();
      if (!Node.isIdentifier(left)) continue;

      const right = binary.getRight();
      if (!Node.isExpression(right)) continue;

      const taint = taintForExpression(right, state);
      if (taint && !state.tainted.has(left.getText())) {
        state.tainted.set(left.getText(), taint);
        changed = true;
      }
    }

    for (const call of sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression)) {
      if (!/\.searchParams\.set$/i.test(callName(call))) continue;

      const [nameArg, valueArg] = call.getArguments();
      if (!valueArg || !Node.isExpression(valueArg)) continue;

      const name = literalValue(Node.isExpression(nameArg) ? nameArg : undefined);
      if (!name || !isRedirectLikeName(name)) continue;

      const valueTaint = taintForExpression(valueArg, state);
      if (!valueTaint) continue;

      const owner = rootIdentifier(call.getExpression());
      if (!owner || state.tainted.has(owner)) continue;

      state.tainted.set(owner, {
        ...valueTaint,
        source: `OAuth/provider parameter: ${name}`,
        redirectTarget: owner,
      });
      changed = true;
    }

    if (!changed) break;
  }

  return state;
}

function routePathFor(file: ClassifiedFile): string {
  const path = normalizedPath(file);
  const appApi = /(?:^|\/)app\/api\/(.+?)\/route\.[cm]?[jt]sx?$/i.exec(path);

  if (appApi?.[1]) return `/api/${appApi[1]}`;

  const pagesApi = /(?:^|\/)pages\/api\/(.+?)\.[cm]?[jt]sx?$/i.exec(path);

  if (pagesApi?.[1]) return `/api/${pagesApi[1]}`;

  const appPage = /(?:^|\/)app\/(.+?)\/page\.[cm]?[jt]sx?$/i.exec(path);

  if (appPage?.[1]) {
    return `/${appPage[1]
      .split("/")
      .filter((segment) => segment && !segment.startsWith("("))
      .join("/")}`;
  }

  return path;
}

function surfaceTypeFor(file: ClassifiedFile): string {
  if (file.roles.includes(FileRole.API_ROUTE)) return "api-route";
  if (file.roles.includes(FileRole.SERVER_ACTION)) return "server-action";
  if (file.roles.includes(FileRole.COMPONENT)) return "client-component";
  if (file.roles.includes(FileRole.PAGE)) return "page";
  if (file.roles.includes(FileRole.AUTH_CONFIG)) return "auth-config";

  return "service";
}

function isRedirectSink(call: CallExpression): boolean {
  const name = callName(call);

  return (
    name === "redirect" ||
    name === "permanentRedirect" ||
    name === "NextResponse.redirect" ||
    name === "Response.redirect" ||
    name.endsWith(".redirect") ||
    name.endsWith(".redirectTo") ||
    name === "redirectTo" ||
    name.endsWith(".rewrite") ||
    name === "rewrite"
  );
}

function isClientNavigationSink(call: CallExpression, file: ClassifiedFile): boolean {
  if (!isClientReachableFile(file)) return false;

  const name = callName(call);

  return (
    name.endsWith(".push") ||
    name.endsWith(".replace") ||
    name === "navigate" ||
    name.endsWith(".navigate") ||
    name === "location.assign" ||
    name === "window.location.assign" ||
    name === "location.replace" ||
    name === "window.location.replace" ||
    name === "history.pushState" ||
    name === "window.history.pushState"
  );
}

function firstRedirectArgument(call: CallExpression, file: ClassifiedFile): Expression | null {
  if (isRedirectSink(call)) {
    const [target] = call.getArguments();

    return target && Node.isExpression(target) ? target : null;
  }

  if (isClientNavigationSink(call, file)) {
    const name = callName(call);
    const index = /history\.pushState$/.test(name) ? 2 : 0;
    const target = call.getArguments()[index];

    return target && Node.isExpression(target) ? target : null;
  }

  const name = callName(call);

  if (/\.(?:setHeader|header|set)\s*$/i.test(name)) {
    const [header, value] = call.getArguments();
    const headerName = literalValue(Node.isExpression(header) ? header : undefined);

    if (headerName?.toLowerCase() === "location" && value && Node.isExpression(value)) {
      return value;
    }
  }

  return null;
}

function sinkNameForCall(call: CallExpression, file: ClassifiedFile): string | null {
  if (isRedirectSink(call) || isClientNavigationSink(call, file)) {
    return callName(call);
  }

  const name = callName(call);

  if (/\.(?:setHeader|header|set)\s*$/i.test(name)) {
    const [header] = call.getArguments();
    const headerName = literalValue(Node.isExpression(header) ? header : undefined);

    if (headerName?.toLowerCase() === "location") {
      return `${name}(Location)`;
    }
  }

  return null;
}

function collectCallSinks(sourceFile: SourceFile, file: ClassifiedFile): SinkCandidate[] {
  const sinks: SinkCandidate[] = [];

  for (const call of sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const target = firstRedirectArgument(call, file);
    const sink = sinkNameForCall(call, file);

    if (!target || !sink) continue;

    sinks.push({
      expression: target,
      sink,
      line: call.getStartLineNumber(),
      index: call.getStart(),
    });
  }

  return sinks;
}

function collectLocationAssignmentSinks(
  sourceFile: SourceFile,
  file: ClassifiedFile,
): SinkCandidate[] {
  if (!isClientReachableFile(file)) return [];

  const sinks: SinkCandidate[] = [];

  for (const binary of sourceFile.getDescendantsOfKind(SyntaxKind.BinaryExpression)) {
    if (binary.getOperatorToken().getKind() !== SyntaxKind.EqualsToken) continue;

    const left = binary.getLeft().getText().replace(/\s+/g, "");

    if (!/^(?:window\.)?location\.(?:href|assign|replace)$/.test(left)) {
      continue;
    }

    const right = binary.getRight();
    if (!Node.isExpression(right)) continue;

    sinks.push({
      expression: right,
      sink: `${left}=`,
      line: binary.getStartLineNumber(),
      index: binary.getStart(),
    });
  }

  return sinks;
}

function collectResponseLocationSinks(sourceFile: SourceFile): SinkCandidate[] {
  const sinks: SinkCandidate[] = [];

  for (const node of sourceFile.getDescendantsOfKind(SyntaxKind.NewExpression)) {
    const expression = node.getExpression().getText();

    if (!/^(?:Response|NextResponse)$/.test(expression)) continue;

    const options = node.getArguments()[1];
    if (!options || !Node.isObjectLiteralExpression(options)) continue;

    const statusText = options.getText();
    if (!/\bstatus\s*:\s*3\d\d\b/.test(statusText)) continue;

    for (const property of options.getProperties()) {
      if (!Node.isPropertyAssignment(property)) continue;

      if (!/headers/i.test(property.getName())) continue;

      const initializer = property.getInitializer();
      if (!initializer || !Node.isObjectLiteralExpression(initializer)) continue;

      for (const headerProperty of initializer.getProperties()) {
        if (!Node.isPropertyAssignment(headerProperty)) continue;

        if (!/^["']?location["']?$/i.test(headerProperty.getName())) continue;

        const target = headerProperty.getInitializer();
        if (!target || !Node.isExpression(target)) continue;

        sinks.push({
          expression: target,
          sink: "Response Location header",
          line: headerProperty.getStartLineNumber(),
          index: headerProperty.getStart(),
        });
      }
    }
  }

  return sinks;
}

function collectNestRedirectSinks(sourceFile: SourceFile): SinkCandidate[] {
  const sinks: SinkCandidate[] = [];
  const hasRedirectDecorator = sourceFile.getFullText().includes("@Redirect");

  if (!hasRedirectDecorator) return sinks;

  for (const property of sourceFile.getDescendantsOfKind(SyntaxKind.PropertyAssignment)) {
    if (property.getName() !== "url") continue;

    const initializer = property.getInitializer();
    if (!initializer || !Node.isExpression(initializer)) continue;

    sinks.push({
      expression: initializer,
      sink: "@Redirect() return url",
      line: property.getStartLineNumber(),
      index: property.getStart(),
    });
  }

  return sinks;
}

function collectSinks(sourceFile: SourceFile, file: ClassifiedFile): SinkCandidate[] {
  return [
    ...collectCallSinks(sourceFile, file),
    ...collectLocationAssignmentSinks(sourceFile, file),
    ...collectResponseLocationSinks(sourceFile),
    ...collectNestRedirectSinks(sourceFile),
  ];
}

function lineText(content: string, line: number): string {
  return content.split(/\r?\n/)[Math.max(0, line - 1)]?.trim() ?? "";
}

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function priorContent(content: string, index: number): string {
  return content.slice(0, Math.max(0, index));
}

function hasStrictRelativeValidation(prior: string, targetText: string): boolean {
  const target = escaped(targetText);
  const startsSingle = new RegExp(`${target}\\.startsWith\\(\\s*["']/["']\\s*\\)`).test(
    prior,
  );
  const rejectsProtocolRelative = new RegExp(
    `!\\s*${target}\\.startsWith\\(\\s*["']//["']\\s*\\)|${target}\\.startsWith\\(\\s*["']//["']\\s*\\)\\s*={2,3}\\s*false`,
  ).test(prior);
  const rejectsBackslash =
    new RegExp(`!\\s*${target}\\.includes\\(\\s*["']\\\\\\\\["']\\s*\\)`).test(prior) ||
    /%5c/i.test(prior) ||
    /\\\\/.test(prior);
  const rejectsEncodedSlash =
    /%2f/i.test(prior) ||
    /decodeURIComponent/i.test(prior) ||
    /encoded/i.test(prior);
  const rejectsScheme =
    /[a-z]\[a-z0-9\+\.-\]\*:|javascript|data:|vbscript|file:/i.test(prior) ||
    /URL_PATTERN|scheme/i.test(prior);

  return startsSingle && rejectsProtocolRelative && (rejectsBackslash || rejectsEncodedSlash || rejectsScheme);
}

function hasSameOriginValidation(prior: string, targetText: string): boolean {
  const target = escaped(targetText);

  return (
    new RegExp(`${target}\\.(?:origin|host|hostname)\\s*={2,3}\\s*(?:appOrigin|APP_ORIGIN|baseUrl|BASE_URL|origin|trustedOrigin|new\\s+URL\\([^)]*\\)\\.origin)`).test(
      prior,
    ) ||
    new RegExp(`(?:appOrigin|APP_ORIGIN|baseUrl|BASE_URL|origin|trustedOrigin|new\\s+URL\\([^)]*\\)\\.origin)\\s*={2,3}\\s*${target}\\.(?:origin|host|hostname)`).test(
      prior,
    ) ||
    /\burl\.origin\s*={2,3}\s*(?:appOrigin|APP_ORIGIN|baseUrl|BASE_URL|origin|trustedOrigin)/i.test(
      prior,
    )
  );
}

function hasExactAllowlistValidation(prior: string): boolean {
  return /\b(?:allowedOrigins|allowedHosts|allowedRedirects|trustedOrigins|trustedHosts|redirectAllowlist|callbackAllowlist)\.includes\s*\(\s*[A-Za-z_$][\w$]*\.(?:origin|host|hostname)\s*\)/.test(
    prior,
  );
}

function hasSafeHelperGuard(prior: string, targetText: string): boolean {
  const target = escaped(targetText);

  return (
    SAFE_ASSERT_HELPER_RE.test(prior) &&
    new RegExp(`(?:assertSafeReturnTo|assertSafeRedirect|ensureSafeRedirect)\\s*\\(\\s*${target}`).test(
      prior,
    )
  ) ||
    new RegExp(`if\\s*\\([^)]*(?:isSafeRedirectTarget|isAllowedRedirect|validateRedirectUrl)\\s*\\([^)]*${target}[^)]*\\)[^)]*\\)`).test(
      prior,
    ) ||
    new RegExp(`if\\s*\\(\\s*!\\s*(?:isSafeRedirectTarget|isAllowedRedirect|validateRedirectUrl)\\s*\\([^)]*${target}[^)]*\\)`).test(
      prior,
    );
}

function hasSignedStateMapping(prior: string): boolean {
  return SIGNED_STATE_RE.test(prior);
}

function hasInterstitialRedirect(expression: Expression): boolean {
  return /(?:confirm|interstitial|leaving|external-redirect)/i.test(expression.getText());
}

function middlewareMatcherCoversRoute(
  middlewareContent: string,
  routePath: string,
): boolean {
  const matcherIndex = middlewareContent.search(/\bmatcher\s*:/i);

  if (matcherIndex < 0) return true;

  const matcherSection = middlewareContent.slice(matcherIndex, matcherIndex + 800);
  const matcherStrings = [...matcherSection.matchAll(/["'`]([^"'`]+)["'`]/g)].map(
    (match) => match[1] ?? "",
  );
  const normalizedRoute = routePath.toLowerCase();

  return matcherStrings.some((matcher) => {
    const normalizedMatcher = matcher.toLowerCase();

    if (
      normalizedMatcher === normalizedRoute ||
      normalizedMatcher === "/:path*" ||
      normalizedMatcher === "/(.*)"
    ) {
      return true;
    }

    if (normalizedMatcher.endsWith("/:path*")) {
      const prefix = normalizedMatcher.slice(0, -"/:path*".length);

      return normalizedRoute === prefix || normalizedRoute.startsWith(`${prefix}/`);
    }

    if (normalizedMatcher.endsWith("/(.*)")) {
      const prefix = normalizedMatcher.slice(0, -"/(.*)".length);

      return normalizedRoute === prefix || normalizedRoute.startsWith(`${prefix}/`);
    }

    return false;
  });
}

function middlewareProtectsRoute(
  file: ClassifiedFile,
  projectFiles?: readonly ClassifiedFile[],
): boolean {
  if (!projectFiles) return false;

  const routePath = routePathFor(file);

  return projectFiles.some((candidate) => {
    const path = normalizedLowerPath(candidate);

    if (
      !candidate.roles.includes(FileRole.MIDDLEWARE) &&
      !/(?:^|\/)(?:middleware|proxy)\.[cm]?[jt]s$/i.test(path)
    ) {
      return false;
    }

    return (
      middlewareMatcherCoversRoute(candidate.content, routePath) &&
      (SAFE_HELPER_RE.test(candidate.content) ||
        hasExactAllowlistValidation(candidate.content) ||
        SIGNED_STATE_RE.test(candidate.content))
    );
  });
}

function hasSafeValidationBefore(input: {
  file: ClassifiedFile;
  sourceFile: SourceFile;
  state: TaintState;
  candidate: SinkCandidate;
  projectFiles?: readonly ClassifiedFile[];
}): boolean {
  const targetText = input.candidate.expression.getText();
  const targetRoot = rootIdentifier(input.candidate.expression);
  const targetTexts = [...new Set([targetText, targetRoot].filter(Boolean))] as string[];
  const prior = priorContent(input.file.content, input.candidate.index);

  if (expressionIsClearlySafe(input.candidate.expression, input.sourceFile, input.state)) {
    return true;
  }

  if (hasInterstitialRedirect(input.candidate.expression)) return true;
  if (targetTexts.some((target) => hasSafeHelperGuard(prior, target))) return true;
  if (targetTexts.some((target) => hasStrictRelativeValidation(prior, target))) return true;
  if (targetTexts.some((target) => hasSameOriginValidation(prior, target))) return true;
  if (hasExactAllowlistValidation(prior)) return true;
  if (hasSignedStateMapping(prior)) return true;
  if (middlewareProtectsRoute(input.file, input.projectFiles)) return true;

  return false;
}

function missingControlFor(prior: string, targetText: string): string {
  const target = escaped(targetText);

  if (new RegExp(`${target}\\.startsWith\\(\\s*["']/["']\\s*\\)`).test(prior)) {
    return "strict relative-path validation rejecting protocol-relative, encoded, backslash, control-character, and scheme bypasses";
  }

  if (new RegExp(`${target}\\.(?:includes|endsWith)\\s*\\(`).test(prior)) {
    return "exact hostname/origin allowlist instead of substring or unsafe suffix validation";
  }

  if (/\bz\.(?:string\(\)\.)?url\s*\(/i.test(prior)) {
    return "same-origin or exact allowlist validation after URL schema parsing";
  }

  if (new RegExp(`new\\s+URL\\s*\\(\\s*${target}`).test(prior)) {
    return "same-origin, strict relative-path, or exact allowlist enforcement after URL parsing";
  }

  if (/\b(?:Host|host|x-forwarded-host|X-Forwarded-Host)\b/.test(prior)) {
    return "trusted configured application origin instead of request Host or X-Forwarded-Host";
  }

  return "strict same-origin, strict relative-path, server-side route mapping, signed state, or exact allowlist validation";
}

function severityFor(file: ClassifiedFile, taint: RedirectTaint, candidate: SinkCandidate) {
  const path = normalizedPath(file);
  const context = `${path}\n${file.content.slice(Math.max(0, candidate.index - 500), candidate.index + 200)}`;

  if (taint.severityHint) return taint.severityHint;

  if (AUTH_FLOW_RE.test(context)) return "critical";
  if (/admin|internal|privileged|forwards?|rewrite/i.test(context)) return "critical";
  if (isClientReachableFile(file)) return "high";

  return "high";
}

function confidenceFor(taint: RedirectTaint): AuditV2DetectionResult["confidence"] {
  return taint.confidence;
}

function isClickOnlyClientNavigation(
  file: ClassifiedFile,
  candidate: SinkCandidate,
): boolean {
  if (!isClientReachableFile(file)) return false;

  const nearby = file.content.slice(
    Math.max(0, candidate.index - 180),
    candidate.index + 120,
  );

  return /\bonClick\s*=|addEventListener\s*\(\s*["']click["']|handleClick|onSubmit\s*=/i.test(
    nearby,
  );
}

function createRisk(
  file: ClassifiedFile,
  sourceFile: SourceFile,
  candidate: SinkCandidate,
  taint: RedirectTaint,
): RedirectRisk {
  const targetText = candidate.expression.getText();
  const prior = priorContent(file.content, candidate.index);
  const confidence = confidenceFor(taint);
  const severity = severityFor(file, taint, candidate);
  const missingControl = missingControlFor(prior, targetText);
  const clickOnly = isClickOnlyClientNavigation(file, candidate);
  const unresolvedHelper = UNRESOLVED_HELPER_RE.test(prior) || UNRESOLVED_HELPER_RE.test(targetText);
  const manualReview =
    taint.manualReview || confidence === "low" || clickOnly || unresolvedHelper;

  return {
    status: manualReview ? "low_confidence" : "found",
    severity: clickOnly ? "info" : severity,
    confidence: clickOnly || unresolvedHelper ? "low" : confidence,
    line: candidate.line,
    surface: routePathFor(file),
    surfaceType: surfaceTypeFor(file),
    source: taint.source,
    sink: candidate.sink,
    redirectTarget: targetText,
    missingControl,
    problem:
      "A user-controlled redirect target reaches a redirect, navigation, Location, callback, or forward sink without proving the destination is same-origin, strictly relative, allowlisted, or mapped server-side before the sink.",
    evidence: [
      `${taint.source} flows into ${candidate.sink}`,
      lineText(sourceFile.getFullText(), candidate.line),
      `No ${missingControl} was found before the redirect sink.`,
    ],
    recommendation:
      "Validate redirect targets with strict same-origin or relative-path rules, map short server-side tokens to allowed destinations, verify signed state server-side, and fall back to a safe internal route when validation fails.",
  };
}

function riskToFinding(risk: RedirectRisk): AuditV2DetectionResult {
  return {
    status: risk.status ?? "found",
    patternId: "P18-V2",
    severity: risk.severity,
    confidence: risk.confidence,
    line: risk.line,
    evidence: [
      `ruleId: ${P18_EXTERNAL_RULE_ID}`,
      "title: User-controlled redirect target is not safely validated",
      `surface: ${risk.surface}`,
      `surfaceType: ${risk.surfaceType}`,
      `source: ${risk.source}`,
      `sink: ${risk.sink}`,
      `redirectTarget: ${risk.redirectTarget}`,
      `missingControl: ${risk.missingControl}`,
      `problem: ${risk.problem}`,
      ...risk.evidence.map((entry) => `evidence: ${entry}`),
      `severity: ${risk.severity}`,
      `confidence: ${risk.confidence}`,
      `recommendation: ${risk.recommendation}`,
    ].join("\n"),
  };
}

function dedupeFindings(findings: AuditV2DetectionResult[]): AuditV2DetectionResult[] {
  const seen = new Set<string>();
  const output: AuditV2DetectionResult[] = [];

  for (const finding of findings) {
    const key = `${finding.patternId}:${finding.line}:${finding.evidence}`;

    if (seen.has(key)) continue;

    seen.add(key);
    output.push(finding);
  }

  return output;
}

function detectOpenRedirects(
  file: ClassifiedFile,
  projectFiles?: readonly ClassifiedFile[],
): AuditV2DetectionResult[] {
  if (!hasRelevantRole(file) || shouldSkipFile(file)) return [];

  if (file.roles.some((role) => CLIENT_ROLES.has(role)) && !isClientReachableFile(file)) {
    return [];
  }

  const sourceFile = createSourceFile(file);
  const state = collectTaintState(sourceFile);
  const risks: RedirectRisk[] = [];

  for (const candidate of collectSinks(sourceFile, file)) {
    if (expressionIsClearlySafe(candidate.expression, sourceFile, state)) {
      continue;
    }

    const taint = taintForExpression(candidate.expression, state);

    if (!taint) continue;

    if (
      hasSafeValidationBefore({
        file,
        sourceFile,
        state,
        candidate,
        projectFiles,
      })
    ) {
      continue;
    }

    risks.push(createRisk(file, sourceFile, candidate, taint));
  }

  return dedupeFindings(risks.map(riskToFinding));
}

export const openRedirectV2Detector: AuditV2PatternDetector = {
  patternId: "P18-V2",
  detect: detectOpenRedirects,
};
