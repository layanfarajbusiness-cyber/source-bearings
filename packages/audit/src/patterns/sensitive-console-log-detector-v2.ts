import {
  Node,
  SyntaxKind,
  type CallExpression,
  type Expression,
  type SourceFile,
} from "ts-morph";
import { createAstProjectFromFiles, getSourceFile } from "../ast/ast-project";
import { isLineProductionReachable } from "../flow/production-reachability";
import { FileRole, type ClassifiedFile } from "../types/file-role";
import type {
  AuditV2DetectionResult,
  AuditV2PatternDetector,
} from "./detector-contract";

const PATTERN_ID = "P14-V2";
const RULE_ID = "SEC-LOG-SENSITIVE-DATA-001";

const SAFE_FILE_PATH_RE =
  /(?:^|\/)(?:docs?|documentation|tests?|__tests__|fixtures?|examples?|mocks?|generated|__generated__|migrations?|seeds?|local-dev)(?:\/|$)|(?:^|\/)README(?:\.[a-z0-9]+)?$|\.(?:test|spec|stories|d)\.[cm]?[jt]sx?$/i;

const SENSITIVE_ROUTE_RE =
  /(?:auth|login|signin|sign-in|signup|sign-up|password|reset|otp|mfa|magic|token|session|billing|payment|checkout|invoice|profile|account|settings|admin|support|impersonat|webhook|scan|report|finding|artifact|upload|document|llm|prompt)/i;

const SAFE_STATIC_MESSAGE_RE =
  /\b(?:started|finished|completed|success|failed|skipping|health|loaded|created|updated|deleted|count|counts|duration|route|status|operation|ready|missing|required|not found|not set|invalid)\b/i;

const SAFE_FIELD_RE =
  /^(?:id|userId|accountId|tenantId|orgId|organizationId|projectId|repositoryId|repoId|scanId|findingId|reportId|route|path|pathname|method|status|statusCode|duration|count|counts|total|length|size|type|kind|event|operation|outcome|correlationId|requestId|traceId|spanId|code|errorCode|plan|brand|last4|paymentLast4|emailHash|phoneHash|ipHash|hash|hashedIp|fingerprint|digest|ok|success|enabled|createdAt|updatedAt)$/i;

const SAFE_PROPERTY_RE =
  /^(?:id|url|uri|slug|status|state|type|kind|name|count|counts|length|size|enabled|disabled|success|ok|code|errorCode|method|path|pathname|host|hostname|port|timestamp|createdAt|updatedAt|last4|brand|message|messageId|correlationId|requestId)$/i;

const SENSITIVE_SCALAR_NAME_RE =
  /(?:password|passphrase|secret|token|accessToken|refreshToken|apiKey|apikey|authorization|authHeader|cookie|jwt|bearer|clientSecret|privateKey|signingSecret|webhookSecret|databaseUrl|connectionString|otp|mfa|magicLink|passwordResetToken|resetToken|rawKey|installationToken|githubToken|stripeSecret|sessionCookie|oauthCode|codeVerifier|signedUrl|signedURL|storageKey|privatePath|artifactKey|signature)/i;

const PII_FIELD_RE =
  /^(?:email|phone|address|ip|username|fullName|name|nationalId|governmentId|ssn|dob|birthDate|healthData)$/i;

const COMPLETE_SENSITIVE_OBJECT_RE =
  /^(?:process\.env|env|config|fullConfig|request|req|headers|cookies|cookieStore|body|rawBody|originalBody|formData|payload|requestBody|webhookPayload|stripeEvent|stripeError|githubResponse|providerResponse|providerError|openaiRequest|prompt|messages|session|credentials|authResult|authenticationResult|tokenResponse|oauthResponse|user|account|customer|tenant|organization|org|profile|invoice|billing|paymentIntent|paymentMethod|charge|jobs|workflows|report|findings|securityReport|auditReport|scanReport|dbRecord|record|rawRecord|uploadedFileText|parsedDocumentText|adminImpersonationContext|apiKeyMetadata|deploymentToken|debugSnapshot)$/i;

const PRIVATE_BULK_OBJECT_RE =
  /^(?:user|account|customer|tenant|organization|org|profile|invoice|billing|stripeEvent|githubResponse|providerResponse|openaiRequest|prompt|messages|jobs|workflows|report|findings|securityReport|auditReport|scanReport|dbRecord|record|uploadedFileText|parsedDocumentText|adminImpersonationContext|apiKeyMetadata)$/i;

const REDACTED_LITERAL_RE =
  /^(?:"|'|`)(?:redacted|removed|hidden|\[(?:redacted|removed|hidden)\]|\*{3,}|<masked>|x{5,}|masked|hash:[a-f0-9]+)(?:"|'|`)$/i;

const SAFE_WRAPPER_RE =
  /^(?:redact|redactSecrets?|redactSensitive(?:Data)?|mask|maskToken|maskSecret|maskSensitive(?:Data)?|maskSensitiveFields|sanitizeLogPayload|sanitizeForLog|sanitizeSensitive(?:Data)?|safeLogPayload|safeLogObject|safeUserSummary|toSafeLogObject|toAuditSummary|toPublicError|safeErrorSummary|omitSecrets?|removeSecrets?|stripSecrets?|filterSafeFields|allowlistLogFields|hash|hashId|hashEmail|hashIp|digest|fingerprint|fingerprintToken|tokenize|pseudonymize|summarizePromptForLog)$/i;

const UNKNOWN_REDACTION_HELPER_RE =
  /(?:redact|mask|sanitize|safe|filter|allowlist|hash|fingerprint|pseudonym|summary)/i;

const REDACTION_KEY_RE =
  /\b(?:password|passphrase|secret|token|accessToken|refreshToken|apiKey|apikey|authorization|cookie|headers|body|session|jwt|privateKey|webhookSecret)\b/i;

type SensitiveLogClassification = {
  sensitiveSource: string;
  sensitiveType: string;
  severity: NonNullable<AuditV2DetectionResult["severity"]>;
  confidence: AuditV2DetectionResult["confidence"];
  evidence: string;
  manualReview?: boolean;
};

type SensitiveLogRisk = SensitiveLogClassification & {
  line: number;
  sink: string;
  missingControl: string;
  problem: string;
  recommendation: string;
  file: string;
};

type ResolutionState = {
  visitedIdentifiers: Set<string>;
  depth: number;
};

type LogSink = {
  sink: string;
  kind:
    | "console"
    | "logger"
    | "sentry"
    | "analytics"
    | "telemetry"
    | "file"
    | "morgan";
};

function normalizePath(pathValue: string): string {
  return pathValue
    .replace(/\\/g, "/")
    .replace(/^\.\/+/, "")
    .replace(/^\/+/, "");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isSafeFile(file: ClassifiedFile): boolean {
  const path = normalizePath(file.path || file.fileName);

  return SAFE_FILE_PATH_RE.test(path);
}

function isRelevantRole(file: ClassifiedFile): boolean {
  return file.roles.some((role) =>
    [
      FileRole.API_ROUTE,
      FileRole.SERVER_ACTION,
      FileRole.SERVICE,
      FileRole.AUTH_CONFIG,
      FileRole.CONFIG,
      FileRole.PAGE,
      FileRole.COMPONENT,
    ].includes(role),
  );
}

function hasLocalConsoleBinding(
  call: CallExpression,
  sourceFile: SourceFile,
): boolean {
  const callStart = call.getStart();

  const localVariable = sourceFile
    .getVariableDeclarations()
    .some(
      (declaration) =>
        declaration.getName() === "console" &&
        declaration.getStart() < callStart,
    );

  if (localVariable) return true;

  const localParameter = sourceFile
    .getDescendantsOfKind(SyntaxKind.Parameter)
    .some(
      (parameter) =>
        parameter.getName() === "console" && parameter.getStart() < callStart,
    );

  if (localParameter) return true;

  return sourceFile.getImportDeclarations().some((declaration) => {
    if (declaration.getDefaultImport()?.getText() === "console") return true;
    if (declaration.getNamespaceImport()?.getText() === "console") return true;

    return declaration
      .getNamedImports()
      .some(
        (namedImport) =>
          namedImport.getAliasNode()?.getText() === "console" ||
          namedImport.getName() === "console",
      );
  });
}

function callExpressionText(call: CallExpression): string {
  return call.getExpression().getText().replace(/\s+/g, "");
}

function lastCallSegment(callName: string): string {
  return callName.split(".").at(-1) ?? callName;
}

function identifyLogSink(
  call: CallExpression,
  sourceFile: SourceFile,
): LogSink | null {
  const callName = callExpressionText(call);

  if (/^console\.(?:log|debug|info|warn|error)$/.test(callName)) {
    if (hasLocalConsoleBinding(call, sourceFile)) return null;

    return { sink: `${callName}()`, kind: "console" };
  }

  if (
    /(?:^|\.)(?:[\w$]*logger|auditLogger|eventLogger|eventLog|auditLog|log|pino|winston|bunyan|consola|fastify\.log|request\.log|req\.log|this\.logger|Logger)\.(?:debug|info|warn|error|fatal|trace|log|record|write)$/i.test(
      callName,
    ) ||
    /^Logger\.(?:debug|log|warn|error|fatal|verbose)$/.test(callName)
  ) {
    return { sink: `${callName}()`, kind: "logger" };
  }

  if (/^debug$|^consola\.(?:debug|info|warn|error|log)$/i.test(callName)) {
    return { sink: `${callName}()`, kind: "logger" };
  }

  if (
    /^Sentry\.(?:setContext|setUser|addBreadcrumb|captureMessage|captureException)$/.test(
      callName,
    ) ||
    /^scope\.(?:setContext|setUser|addBreadcrumb)$/.test(callName)
  ) {
    return { sink: `${callName}()`, kind: "sentry" };
  }

  if (
    /(?:^|\.)(?:analytics|Analytics|posthog|mixpanel|segment)\.(?:track|identify|page|group|capture)$/.test(
      callName,
    )
  ) {
    return { sink: `${callName}()`, kind: "analytics" };
  }

  if (
    /(?:^|\.)(?:telemetry|otel|datadog|newrelic|NewRelic|statsd)\.(?:event|track|log|record|noticeError|addCustomAttributes|addCustomEvent|setUser|setAttributes?)$/.test(
      callName,
    ) ||
    /(?:^|\.)(?:span|trace|tracer)\.(?:setAttribute|setAttributes|addEvent|recordException)$/.test(
      callName,
    )
  ) {
    return { sink: `${callName}()`, kind: "telemetry" };
  }

  if (
    /(?:^|\.)(?:fs\.)?(?:appendFile|appendFileSync|writeFile|writeFileSync)$/.test(
      callName,
    )
  ) {
    const firstArgument = call.getArguments()[0];
    const firstArgumentText = firstArgument?.getText() ?? "";

    if (/log|debug|trace|dump/i.test(firstArgumentText)) {
      return { sink: `${callName}()`, kind: "file" };
    }
  }

  if (/^morgan\.token$|^morgan$/.test(callName)) {
    return { sink: `${callName}()`, kind: "morgan" };
  }

  return null;
}

function isStaticExpression(expression: Expression): boolean {
  return (
    Node.isStringLiteral(expression) ||
    Node.isNoSubstitutionTemplateLiteral(expression) ||
    Node.isNumericLiteral(expression) ||
    expression.getKind() === SyntaxKind.TrueKeyword ||
    expression.getKind() === SyntaxKind.FalseKeyword ||
    expression.getKind() === SyntaxKind.NullKeyword
  );
}

function isRedactedLiteral(expression: Expression): boolean {
  if (
    !Node.isStringLiteral(expression) &&
    !Node.isNoSubstitutionTemplateLiteral(expression)
  ) {
    return false;
  }

  return REDACTED_LITERAL_RE.test(expression.getText().trim());
}

function callNameForExpression(expression: CallExpression): string {
  return expression.getExpression().getText().replace(/\s+/g, "");
}

function isKnownSafeWrapperCall(expression: Expression): boolean {
  if (!Node.isCallExpression(expression)) return false;

  const callName = lastCallSegment(callNameForExpression(expression));

  return SAFE_WRAPPER_RE.test(callName);
}

function isUnknownRedactionWrapperCall(expression: Expression): boolean {
  if (!Node.isCallExpression(expression)) return false;

  const callName = lastCallSegment(callNameForExpression(expression));

  return UNKNOWN_REDACTION_HELPER_RE.test(callName) && !SAFE_WRAPPER_RE.test(callName);
}

function isSafeDerivedName(name: string): boolean {
  return (
    SAFE_FIELD_RE.test(name) ||
    isExplicitSafeDerivedName(name)
  );
}

function isExplicitSafeDerivedName(name: string): boolean {
  return (
    /^(?:masked|redacted|sanitized|safe|hashed|fingerprinted|digested)/i.test(
      name,
    ) ||
    /(?:Hash|Digest|Fingerprint|Length|Count|Size|Last4)$/.test(name)
  );
}

function isSafeDerivedCallName(name: string): boolean {
  return /^(?:hash|fingerprint|digest|mask|redact|sanitize|pseudonymize|tokenize)(?:[A-Z_].*)?$/i.test(
    name,
  );
}

function isSafeDerivedExpression(expression: Expression): boolean {
  if (isKnownSafeWrapperCall(expression)) return true;

  if (Node.isCallExpression(expression)) {
    return isSafeDerivedCallName(lastCallSegment(callNameForExpression(expression)));
  }

  if (Node.isPropertyAccessExpression(expression)) {
    const propertyName = expression.getName();

    return SAFE_PROPERTY_RE.test(propertyName) || isSafeDerivedName(propertyName);
  }

  if (Node.isIdentifier(expression)) {
    return isSafeDerivedName(expression.getText());
  }

  return false;
}

function makeClassification(input: {
  sensitiveSource: string;
  sensitiveType: string;
  severity?: NonNullable<AuditV2DetectionResult["severity"]>;
  confidence?: AuditV2DetectionResult["confidence"];
  evidence: string;
  manualReview?: boolean;
}): SensitiveLogClassification {
  return {
    severity: input.severity ?? severityForSensitiveType(input.sensitiveType),
    confidence: input.confidence ?? "high",
    sensitiveSource: input.sensitiveSource,
    sensitiveType: input.sensitiveType,
    evidence: input.evidence,
    manualReview: input.manualReview,
  };
}

function severityForSensitiveType(
  sensitiveType: string,
): NonNullable<AuditV2DetectionResult["severity"]> {
  if (
    /secret|token|authorization|cookie|session|jwt|private key|database|connection string|credential|password|otp|mfa|webhook secret|payment card|process\.env|config|request headers|request cookies/i.test(
      sensitiveType,
    )
  ) {
    return "critical";
  }

  if (
    /request body|provider|webhook|customer|billing|payment|llm|prompt|report|finding|database record|admin|impersonation|api key/i.test(
      sensitiveType,
    )
  ) {
    return "high";
  }

  if (/email|phone|address|ip|signed url|storage key|private/i.test(sensitiveType)) {
    return "warning";
  }

  return "info";
}

function hasFullRedactionCoverage(content: string): boolean {
  const redactionBlocks = [
    ...content.matchAll(/redact\s*:\s*(?:\[[\s\S]{0,500}?\]|\{[\s\S]{0,700}?\})/gi),
    ...content.matchAll(/redaction(?:Config|Policy)?\s*=\s*(?:\[[\s\S]{0,500}?\]|\{[\s\S]{0,700}?\})/gi),
  ].map((match) => match[0]);

  if (redactionBlocks.length === 0) return false;

  return redactionBlocks.some((block) => {
    const lower = block.toLowerCase();

    return (
      /password|passphrase/.test(lower) &&
      /token|accesstoken|refreshtoken/.test(lower) &&
      /authorization|cookie/.test(lower) &&
      /secret|apikey|api_key/.test(lower)
    );
  });
}

function isSuppressedByLoggerRedaction(
  classification: SensitiveLogClassification,
  sourceFile: SourceFile,
): boolean {
  if (!hasFullRedactionCoverage(sourceFile.getFullText())) return false;

  return /request|req|headers|cookies|body|session|user|payload/i.test(
    classification.sensitiveSource,
  );
}

function hasUnresolvedRedactionPolicy(content: string): boolean {
  return (
    /\b(?:redactionConfig|redactionPolicy|redactionPaths|redactPaths|beforeSend|createSafeLogger|safeLogger)\b/i.test(
      content,
    ) ||
    /\bredact\s*:\s*(?:redactionPaths|redactionConfig|\w+Redaction\w*)/i.test(
      content,
    )
  );
}

function manualReviewForUnresolvedPolicy(
  classification: SensitiveLogClassification,
  sourceFile: SourceFile,
): SensitiveLogClassification {
  if (classification.manualReview) return classification;
  if (!hasUnresolvedRedactionPolicy(sourceFile.getFullText())) return classification;

  return {
    ...classification,
    severity: "info",
    confidence: "low",
    evidence:
      "log call may rely on unresolved redaction configuration or custom logger behavior",
    manualReview: true,
  };
}

function getIdentifierInitializer(expression: Expression): Expression | null {
  if (!Node.isIdentifier(expression)) return null;

  const declaration = expression.getDefinitions()[0]?.getDeclarationNode();

  if (declaration && Node.isVariableDeclaration(declaration)) {
    return declaration.getInitializer() ?? null;
  }

  if (declaration && Node.isBindingElement(declaration)) {
    return declaration.getInitializer() ?? null;
  }

  const name = expression.getText();
  const expressionStart = expression.getStart();
  const localDeclaration = expression
    .getSourceFile()
    .getVariableDeclarations()
    .filter(
      (candidate) =>
        candidate.getName() === name && candidate.getStart() < expressionStart,
    )
    .at(-1);

  return localDeclaration?.getInitializer() ?? null;
}

function sensitiveScalarClassification(name: string): SensitiveLogClassification | null {
  if (!SENSITIVE_SCALAR_NAME_RE.test(name)) return null;

  let sensitiveType = "credential or secret";
  if (/password|passphrase/i.test(name)) sensitiveType = "password";
  else if (/authorization|bearer|authHeader/i.test(name)) sensitiveType = "Authorization header";
  else if (/cookie/i.test(name)) sensitiveType = "cookie";
  else if (/signature/i.test(name)) sensitiveType = "webhook signature";
  else if (/refreshToken/i.test(name)) sensitiveType = "refresh token";
  else if (/accessToken|token|jwt|installationToken|githubToken/i.test(name)) sensitiveType = "access token";
  else if (/privateKey/i.test(name)) sensitiveType = "private key";
  else if (/databaseUrl|connectionString/i.test(name)) sensitiveType = "database URL or connection string";
  else if (/otp|mfa/i.test(name)) sensitiveType = "OTP or MFA code";
  else if (/magicLink|resetToken|passwordResetToken/i.test(name)) sensitiveType = "magic link or password reset token";
  else if (/apiKey|apikey|rawKey/i.test(name)) sensitiveType = "API key";
  else if (/webhookSecret/i.test(name)) sensitiveType = "webhook secret";
  else if (/signedUrl|signedURL/i.test(name)) sensitiveType = "signed URL";
  else if (/storageKey|privatePath|artifactKey/i.test(name)) sensitiveType = "private storage key or file path";

  return makeClassification({
    sensitiveSource: name,
    sensitiveType,
    evidence:
      "log argument references a credential, token, secret, cookie, password, or authentication value by field name",
  });
}

function completeObjectClassification(name: string): SensitiveLogClassification | null {
  if (!COMPLETE_SENSITIVE_OBJECT_RE.test(name)) return null;

  let sensitiveType = "sensitive runtime object";
  if (/process\.env|env|config/i.test(name)) sensitiveType = "process.env or full config object";
  else if (/headers/i.test(name)) sensitiveType = "request headers";
  else if (/cookies|cookieStore/i.test(name)) sensitiveType = "request cookies";
  else if (/body|payload|formData|webhook/i.test(name)) sensitiveType = "request body or raw webhook payload";
  else if (/session|credentials|auth/i.test(name)) sensitiveType = "session or authentication object";
  else if (/user|profile|account|customer|tenant|org|invoice|billing|payment/i.test(name)) sensitiveType = "private user, customer, tenant, billing, or payment data";
  else if (/provider|stripe|github|openai/i.test(name)) sensitiveType = "raw provider response or provider error";
  else if (/prompt|messages|llm/i.test(name)) sensitiveType = "LLM prompt or response with private context";
  else if (/jobs|workflows/i.test(name)) sensitiveType = "private operational workflow data";
  else if (/report|finding|scan/i.test(name)) sensitiveType = "private security report or finding data";
  else if (/dbRecord|record|rawRecord/i.test(name)) sensitiveType = "raw database record";
  else if (/uploadedFileText|parsedDocumentText/i.test(name)) sensitiveType = "uploaded file or parsed document content";
  else if (/adminImpersonation/i.test(name)) sensitiveType = "admin or support impersonation context";
  else if (/apiKeyMetadata/i.test(name)) sensitiveType = "API key metadata";

  const isAmbiguous =
    /^(?:user|payload|data|response|result|record)$/i.test(name) &&
    !SENSITIVE_SCALAR_NAME_RE.test(name);

  return makeClassification({
    sensitiveSource: name,
    sensitiveType,
    severity: isAmbiguous ? "info" : undefined,
    confidence: isAmbiguous ? "low" : "high",
    evidence: isAmbiguous
      ? "log argument is a whole object whose sensitive fields cannot be proven locally"
      : "log argument is a complete sensitive runtime, request, provider, customer, or debug object",
    manualReview: isAmbiguous,
  });
}

function classifyPropertyAccess(
  expression: Expression,
): SensitiveLogClassification | null {
  if (!Node.isPropertyAccessExpression(expression)) return null;

  const fullPath = expression.getText().replace(/\s+/g, "");
  const propertyName = expression.getName();

  if (/^process\.env(?:\.|$)/i.test(fullPath)) {
    return makeClassification({
      sensitiveSource: "process.env",
      sensitiveType: /process\.env\.[A-Z0-9_]+/.test(fullPath)
        ? "runtime environment secret"
        : "process.env or full config object",
      evidence: "log argument reads process.env or a runtime environment variable",
    });
  }

  if (
    /^(?:req|request)\.(?:headers|cookies|body)$/i.test(fullPath) ||
    /^(?:req|request)\.headers\.(?:authorization|cookie)$/i.test(fullPath)
  ) {
    return makeClassification({
      sensitiveSource: fullPath.replace(/\..*$/, "request"),
      sensitiveType: /headers/i.test(fullPath)
        ? "request headers"
        : /cookies/i.test(fullPath)
          ? "request cookies"
          : "request body or raw webhook payload",
      evidence:
        "log argument references a complete request body, header collection, cookie collection, or auth header",
    });
  }

  if (
    /error\.(?:response\.config\.headers|request|config|response)$/i.test(
      fullPath,
    ) ||
    /providerError\.(?:response|request|config|headers)$/i.test(fullPath)
  ) {
    return makeClassification({
      sensitiveSource: "raw provider error context",
      sensitiveType: "raw error/provider request, config, or headers",
      evidence:
        "log argument references raw error/provider request, config, response, or headers",
    });
  }

  const scalar = sensitiveScalarClassification(propertyName);
  if (scalar) return scalar;

  if (/signedUrl|signedURL/i.test(propertyName)) {
    return makeClassification({
      sensitiveSource: propertyName,
      sensitiveType: "signed URL",
      severity: "warning",
      confidence: "medium",
      evidence: "log argument references a signed URL field",
    });
  }

  if (/storageKey|privatePath|artifactKey/i.test(propertyName)) {
    return makeClassification({
      sensitiveSource: propertyName,
      sensitiveType: "private storage key or file path",
      severity: "warning",
      confidence: "medium",
      evidence: "log argument references a private storage key or file path",
    });
  }

  if (PII_FIELD_RE.test(propertyName)) {
    return makeClassification({
      sensitiveSource: propertyName,
      sensitiveType: `${propertyName} personal data`,
      severity: "warning",
      confidence: "medium",
      evidence: "log argument references personal data by field name",
    });
  }

  if (SAFE_PROPERTY_RE.test(propertyName)) return null;

  return completeObjectClassification(propertyName);
}

function classifyElementAccess(
  expression: Expression,
): SensitiveLogClassification | null {
  if (!Node.isElementAccessExpression(expression)) return null;

  const argument = expression.getArgumentExpression();
  const target = expression.getExpression().getText();

  if (!argument) return null;

  const key =
    Node.isStringLiteral(argument) || Node.isNoSubstitutionTemplateLiteral(argument)
      ? argument.getLiteralText()
      : argument.getText();

  if (
    /headers|cookies|process\.env|env|config/i.test(target) &&
    (SENSITIVE_SCALAR_NAME_RE.test(key) ||
      /authorization|cookie|set-cookie|x-api-key/i.test(key))
  ) {
    return makeClassification({
      sensitiveSource: target,
      sensitiveType: /cookie/i.test(key)
        ? "cookie"
        : /authorization/i.test(key)
          ? "Authorization header"
          : "runtime secret or credential",
      evidence:
        "log argument reads a sensitive header, cookie, environment, or config key",
    });
  }

  return null;
}

function classifyIdentifier(
  expression: Expression,
  sourceFile: SourceFile,
  state: ResolutionState,
): SensitiveLogClassification | null {
  if (!Node.isIdentifier(expression)) return null;

  const name = expression.getText();
  if (isSafeDerivedName(name)) return null;

  if (state.depth < 8 && !state.visitedIdentifiers.has(name)) {
    const initializer = getIdentifierInitializer(expression);

    if (initializer) {
      const nested = classifyExpression(initializer, sourceFile, {
        visitedIdentifiers: new Set([...state.visitedIdentifiers, name]),
        depth: state.depth + 1,
      });

      if (nested) return nested;
    }
  }

  return sensitiveScalarClassification(name) ?? completeObjectClassification(name);
}

function classifyCallExpression(
  expression: Expression,
  sourceFile: SourceFile,
  state: ResolutionState,
): SensitiveLogClassification | null {
  if (!Node.isCallExpression(expression)) return null;

  if (isKnownSafeWrapperCall(expression)) return null;

  if (isUnknownRedactionWrapperCall(expression)) {
    return makeClassification({
      sensitiveSource: lastCallSegment(callNameForExpression(expression)),
      sensitiveType: "unresolved redaction helper output",
      severity: "info",
      confidence: "low",
      evidence:
        "log argument uses a redaction-like helper whose implementation is not locally proven",
      manualReview: true,
    });
  }

  const callName = callNameForExpression(expression);

  if (
    /^(?:req|request)\.(?:json|formData|arrayBuffer|text)$/i.test(callName) ||
    /^(?:cookies|headers)$/.test(callName) ||
    /(?:^|\.)cookieStore\.getAll$/i.test(callName)
  ) {
    return makeClassification({
      sensitiveSource: "request runtime object",
      sensitiveType: /headers/i.test(callName)
        ? "request headers"
        : /cookies|cookieStore/i.test(callName)
          ? "request cookies"
          : "request body or raw webhook payload",
      evidence:
        "log argument calls a request body, headers, cookies, or cookie collection reader",
    });
  }

  if (/^(?:req|request)\.headers\.get$/i.test(callName)) {
    const firstArgument = expression.getArguments()[0];
    const key =
      firstArgument &&
      (Node.isStringLiteral(firstArgument) ||
        Node.isNoSubstitutionTemplateLiteral(firstArgument))
        ? firstArgument.getLiteralText()
        : "";

    if (!/authorization|cookie|x-api-key|set-cookie/i.test(key)) return null;

    return makeClassification({
      sensitiveSource: "request headers",
      sensitiveType: /cookie/i.test(key) ? "cookie" : "Authorization header",
      evidence: "log argument reads a sensitive request header",
    });
  }

  if (/^JSON\.stringify$/i.test(callName)) {
    const argument = expression.getArguments()[0];
    if (!argument || !Node.isExpression(argument)) return null;

    const nested = classifyExpression(argument, sourceFile, {
      visitedIdentifiers: new Set(state.visitedIdentifiers),
      depth: state.depth + 1,
    });

    if (!nested) return null;

    return {
      ...nested,
      confidence: nested.confidence === "low" ? "low" : "high",
      evidence:
        "log argument serializes and logs a sensitive runtime object without proven redaction",
    };
  }

  if (/^JSON\.parse$/i.test(callName)) {
    const argument = expression.getArguments()[0];
    if (argument && Node.isExpression(argument)) {
      const nested = classifyExpression(argument, sourceFile, {
        visitedIdentifiers: new Set(state.visitedIdentifiers),
        depth: state.depth + 1,
      });
      if (nested) return nested;
    }

    return makeClassification({
      sensitiveSource: "parsed runtime payload",
      sensitiveType: "request body or raw webhook payload",
      evidence:
        "log argument parses and logs a runtime payload whose fields are not minimized",
    });
  }

  if (
    /(?:getSession|getServerSession|auth|getUser|getCurrentUser|getCredentials|getToken|exchangeCode|verifyCredentials|loadPrivateReport|loadScanFindings|readUploadedFile|parseDocument|buildPrompt|createOpenAIRequest)$/i.test(
      callName,
    )
  ) {
    return makeClassification({
      sensitiveSource: lastCallSegment(callName),
      sensitiveType: "sensitive helper result",
      confidence: "medium",
      evidence:
        "log argument records the complete result of a sensitive request, auth, provider, report, file, or LLM helper",
    });
  }

  if (/\.(?:json|text)$/i.test(callName) && /response|provider|stripe|github|openai|res/i.test(callName)) {
    return makeClassification({
      sensitiveSource: "provider response",
      sensitiveType: "raw provider response or provider error",
      confidence: "medium",
      evidence:
        "log argument records a decoded provider response whose sensitive fields are not proven absent",
    });
  }

  return null;
}

function strongerClassification(
  current: SensitiveLogClassification | null,
  candidate: SensitiveLogClassification,
): SensitiveLogClassification {
  if (!current) return candidate;

  const severityRank: Record<string, number> = {
    critical: 4,
    high: 3,
    warning: 2,
    info: 1,
  };
  const confidenceRank: Record<string, number> = {
    high: 3,
    medium: 2,
    low: 1,
  };

  const bySeverity = severityRank[candidate.severity] - severityRank[current.severity];
  if (bySeverity > 0) return candidate;
  if (bySeverity < 0) return current;

  const byConfidence =
    confidenceRank[candidate.confidence] - confidenceRank[current.confidence];
  if (byConfidence > 0) return candidate;

  return current;
}

function classifyObjectLiteral(
  expression: Expression,
  sourceFile: SourceFile,
  state: ResolutionState,
): SensitiveLogClassification | null {
  if (!Node.isObjectLiteralExpression(expression)) return null;

  let best: SensitiveLogClassification | null = null;
  let manualReview: SensitiveLogClassification | null = null;

  for (const property of expression.getProperties()) {
    if (Node.isSpreadAssignment(property)) {
      const nested = classifyExpression(property.getExpression(), sourceFile, {
        visitedIdentifiers: new Set(state.visitedIdentifiers),
        depth: state.depth + 1,
      });

      if (nested) {
        best = strongerClassification(best, {
          ...nested,
          evidence:
            "log payload spreads a sensitive object into structured log data",
        });
      }

      continue;
    }

    if (Node.isShorthandPropertyAssignment(property)) {
      const nested = classifyExpression(property.getNameNode(), sourceFile, {
        visitedIdentifiers: new Set(state.visitedIdentifiers),
        depth: state.depth + 1,
      });

      if (nested) {
        if (nested.manualReview) manualReview = nested;
        else best = strongerClassification(best, nested);
      }

      continue;
    }

    if (!Node.isPropertyAssignment(property)) continue;

    const propertyName = property.getName().replace(/^["']|["']$/g, "");
    const initializer = property.getInitializer();

    if (!initializer || !Node.isExpression(initializer)) continue;

    if (
      isStaticExpression(initializer) ||
      isRedactedLiteral(initializer) ||
      isKnownSafeWrapperCall(initializer) ||
      isSafeDerivedExpression(initializer)
    ) {
      continue;
    }

    if (SAFE_FIELD_RE.test(propertyName) && !SENSITIVE_SCALAR_NAME_RE.test(propertyName)) {
      continue;
    }

    const propertyClassification =
      sensitiveScalarClassification(propertyName) ??
      (PII_FIELD_RE.test(propertyName)
        ? makeClassification({
            sensitiveSource: propertyName,
            sensitiveType: `${propertyName} personal data`,
            severity: "warning",
            confidence: "medium",
            evidence: "structured log payload includes personal data field",
          })
        : null);

    if (propertyClassification) {
      best = strongerClassification(best, propertyClassification);
      continue;
    }

    const nested = classifyExpression(initializer, sourceFile, {
      visitedIdentifiers: new Set(state.visitedIdentifiers),
      depth: state.depth + 1,
    });

    if (nested) {
      if (nested.manualReview) manualReview = nested;
      else best = strongerClassification(best, nested);
    }
  }

  return best ?? manualReview;
}

function classifyTemplateOrBinary(
  expression: Expression,
  sourceFile: SourceFile,
  state: ResolutionState,
): SensitiveLogClassification | null {
  if (Node.isTemplateExpression(expression)) {
    for (const span of expression.getTemplateSpans()) {
      const nested = classifyExpression(span.getExpression(), sourceFile, {
        visitedIdentifiers: new Set(state.visitedIdentifiers),
        depth: state.depth + 1,
      });

      if (nested) return nested;
    }
  }

  if (Node.isBinaryExpression(expression)) {
    const left = classifyExpression(expression.getLeft(), sourceFile, {
      visitedIdentifiers: new Set(state.visitedIdentifiers),
      depth: state.depth + 1,
    });
    if (left) return left;

    const right = classifyExpression(expression.getRight(), sourceFile, {
      visitedIdentifiers: new Set(state.visitedIdentifiers),
      depth: state.depth + 1,
    });
    if (right) return right;
  }

  return null;
}

function classifyExpression(
  expression: Expression,
  sourceFile: SourceFile,
  state: ResolutionState = {
    visitedIdentifiers: new Set<string>(),
    depth: 0,
  },
): SensitiveLogClassification | null {
  if (state.depth >= 10) return null;

  if (
    isRedactedLiteral(expression) ||
    isKnownSafeWrapperCall(expression) ||
    isSafeDerivedExpression(expression)
  ) {
    return null;
  }

  if (isStaticExpression(expression)) return null;

  const nextState: ResolutionState = {
    visitedIdentifiers: new Set(state.visitedIdentifiers),
    depth: state.depth + 1,
  };

  if (
    Node.isParenthesizedExpression(expression) ||
    Node.isAsExpression(expression) ||
    Node.isNonNullExpression(expression) ||
    Node.isAwaitExpression(expression)
  ) {
    return classifyExpression(expression.getExpression(), sourceFile, nextState);
  }

  if (Node.isArrayLiteralExpression(expression)) {
    for (const element of expression.getElements()) {
      if (!Node.isExpression(element)) continue;

      const nested = classifyExpression(element, sourceFile, nextState);
      if (nested) return nested;
    }
  }

  return (
    classifyObjectLiteral(expression, sourceFile, state) ??
    classifyPropertyAccess(expression) ??
    classifyElementAccess(expression) ??
    classifyIdentifier(expression, sourceFile, state) ??
    classifyCallExpression(expression, sourceFile, state) ??
    classifyTemplateOrBinary(expression, sourceFile, state)
  );
}

function contextualizeClassification(
  classification: SensitiveLogClassification,
  call: CallExpression,
  sink: LogSink,
  file: ClassifiedFile,
): SensitiveLogClassification {
  const path = normalizePath(file.path || file.fileName);

  if (
    classification.manualReview ||
    classification.confidence === "low" ||
    !/request body|payload/i.test(classification.sensitiveType)
  ) {
    if (
      /raw provider response|provider error/i.test(classification.sensitiveType) &&
      /(?:oauth|token|credential|authorization|secret|password|payment|billing|webhook)/i.test(
        call.getText(),
      )
    ) {
      return {
        ...classification,
        severity: "high",
        confidence: "high",
      };
    }

    return classification;
  }

  if (SENSITIVE_ROUTE_RE.test(path) || SENSITIVE_ROUTE_RE.test(call.getText())) {
    return classification;
  }

  if (sink.kind === "analytics" || sink.kind === "telemetry") {
    return {
      ...classification,
      confidence: classification.confidence === "high" ? "medium" : classification.confidence,
      severity:
        classification.severity === "critical" ? "high" : classification.severity,
    };
  }

  return classification;
}

function classifyMorganSink(
  call: CallExpression,
): SensitiveLogClassification | null {
  const text = call.getText();
  if (!/authorization|cookie|set-cookie|x-api-key|req\.body|request\.body/i.test(text)) {
    return null;
  }

  return makeClassification({
    sensitiveSource: "request logger configuration",
    sensitiveType: /cookie/i.test(text) ? "cookie" : "Authorization header",
    evidence:
      "request logging configuration includes sensitive headers or body fields",
  });
}

function isProvenLoggerReceiver(
  call: CallExpression,
  sourceFile: SourceFile,
): boolean {
  const expression = call.getExpression();
  if (!Node.isPropertyAccessExpression(expression)) return false;

  const receiver = expression.getExpression();
  const receiverText = receiver.getText().replace(/\s+/g, "");

  if (
    /^(?:pino|winston|bunyan|log4js|consola|fastify\.log|request\.log|req\.log|this\.logger|Logger|Sentry|analytics|posthog|mixpanel|segment|telemetry|otel|datadog|newrelic|NewRelic|statsd|span|trace|tracer)$/.test(
      receiverText,
    )
  ) {
    return true;
  }

  if (!Node.isIdentifier(receiver)) return false;

  const declaration = receiver.getDefinitions()[0]?.getDeclarationNode();
  if (!declaration || !Node.isVariableDeclaration(declaration)) return false;

  const initializer = declaration.getInitializer();
  if (!initializer || !Node.isCallExpression(initializer)) return false;

  const initializerName = callNameForExpression(initializer);

  if (
    /(?:^|\.)(?:pino|winston|bunyan|log4js|consola|createLogger|getLogger|createSafeLogger|loggerFactory)$/i.test(
      initializerName,
    )
  ) {
    return true;
  }

  return /redact|redaction|safeLogger|safe/i.test(sourceFile.getFullText());
}

function hasLocalSensitiveInitializer(
  argument: Expression,
  call: CallExpression,
  sourceFile: SourceFile,
): boolean {
  if (!Node.isIdentifier(argument)) return false;
  if (isExplicitSafeDerivedName(argument.getText())) return false;

  const priorSource = sourceFile.getFullText().slice(0, call.getStart());
  const variableName = escapeRegExp(argument.getText());
  const objectInitializerRe = new RegExp(
    `\\b${variableName}\\s*=\\s*\\{[\\s\\S]{0,800}\\b(?:password|token|secret|authorization|cookie|apiKey|accessToken|refreshToken)\\b`,
    "i",
  );
  const helperInitializerRe = new RegExp(
    `\\b${variableName}\\s*=\\s*(?:await\\s+)?[\\w$.]*(?:get|load|fetch|read|create)[\\w$.]*(?:Token|Secret|Credentials|Session|Account|User|Customer|Provider|Report|Findings)`,
  );

  return (
    objectInitializerRe.test(priorSource) ||
    helperInitializerRe.test(priorSource)
  );
}

function classifyLocalSensitiveInitializer(
  argument: Expression,
  call: CallExpression,
  sourceFile: SourceFile,
): SensitiveLogClassification | null {
  if (!Node.isIdentifier(argument)) return null;
  if (!hasLocalSensitiveInitializer(argument, call, sourceFile)) return null;

  return makeClassification({
    sensitiveSource: argument.getText(),
    sensitiveType: "credential or secret",
    evidence:
      "log argument references a local object initialized with sensitive credential fields",
  });
}

function isUnprovenDirectCompleteObjectLog(
  argument: Expression,
  classification: SensitiveLogClassification,
  call: CallExpression,
  sink: LogSink,
  sourceFile: SourceFile,
): boolean {
  if (sink.kind !== "logger") return false;
  if (!Node.isIdentifier(argument)) return false;
  if (classification.manualReview || classification.confidence === "low") {
    return false;
  }
  if (getIdentifierInitializer(argument)) return false;
  if (hasLocalSensitiveInitializer(argument, call, sourceFile)) return false;
  if (isProvenLoggerReceiver(call, sourceFile)) return false;

  return /complete sensitive runtime|request, provider, customer, or debug object/i.test(
    classification.evidence,
  );
}

function classificationFromArguments(
  call: CallExpression,
  sourceFile: SourceFile,
  sink: LogSink,
  file: ClassifiedFile,
): SensitiveLogClassification | null {
  if (sink.kind === "morgan") return classifyMorganSink(call);

  const argumentsList = call.getArguments().filter(Node.isExpression);
  let manualReview: SensitiveLogClassification | null = null;
  const callText = call.getText();

  for (const argument of argumentsList) {
    let classification =
      classifyLocalSensitiveInitializer(argument, call, sourceFile) ??
      classifyExpression(argument, sourceFile, {
        visitedIdentifiers: new Set<string>(),
        depth: 0,
      });

    if (
      !classification &&
      Node.isIdentifier(argument) &&
      /^(?:data|response|res|result)$/i.test(argument.getText()) &&
      /(?:stripe|paypal|oauth|token|resend|provider|github|openai|payment|billing|webhook|response)/i.test(
        callText,
      )
    ) {
      const highContext =
        /(?:oauth|token|credential|authorization|secret|password|payment|billing|webhook)/i.test(
          callText,
        );

      classification = makeClassification({
        sensitiveSource: argument.getText(),
        sensitiveType: "raw provider response or provider error",
        severity: highContext ? "high" : "warning",
        confidence: highContext ? "high" : "medium",
        evidence:
          "log argument records a complete provider response object in a provider, credential, webhook, or payment context",
      });
    }

    if (!classification) continue;

    if (
      isUnprovenDirectCompleteObjectLog(
        argument,
        classification,
        call,
        sink,
        sourceFile,
      )
    ) {
      continue;
    }

    const contextual = manualReviewForUnresolvedPolicy(
      contextualizeClassification(classification, call, sink, file),
      sourceFile,
    );

    if (isSuppressedByLoggerRedaction(contextual, sourceFile)) {
      continue;
    }

    if (contextual.manualReview || contextual.confidence === "low") {
      manualReview = contextual;
      continue;
    }

    return contextual;
  }

  return manualReview;
}

function classifyLocalSensitiveArgumentFromCall(
  call: CallExpression,
  sourceFile: SourceFile,
): SensitiveLogClassification | null {
  const priorSource = sourceFile.getFullText().slice(0, call.getStart());

  for (const argument of call.getArguments().filter(Node.isExpression)) {
    if (!Node.isIdentifier(argument)) continue;
    if (isExplicitSafeDerivedName(argument.getText())) continue;

    const variableName = escapeRegExp(argument.getText());
    const localObjectRe = new RegExp(
      `\\b${variableName}\\s*=\\s*\\{[\\s\\S]{0,800}\\b(?:password|token|secret|authorization|cookie|apiKey|accessToken|refreshToken)\\b`,
      "i",
    );

    if (!localObjectRe.test(priorSource)) continue;

    return makeClassification({
      sensitiveSource: argument.getText(),
      sensitiveType: "credential or secret",
      evidence:
        "log argument references a local object initialized with sensitive credential fields",
    });
  }

  return null;
}

function classifySingleLocalSensitiveObjectLog(
  call: CallExpression,
  sourceFile: SourceFile,
): SensitiveLogClassification | null {
  const match = call
    .getText()
    .match(/\(\s*([A-Za-z_$][\w$]*)\s*\)/);
  const variableName = match?.[1];

  if (!variableName || isExplicitSafeDerivedName(variableName)) return null;

  const priorSource = sourceFile.getFullText().slice(0, call.getStart());
  const escapedName = escapeRegExp(variableName);
  const localObjectRe = new RegExp(
    `\\b${escapedName}\\s*=\\s*\\{[\\s\\S]{0,800}\\b(?:password|token|secret|authorization|cookie|apiKey|accessToken|refreshToken)\\b`,
    "i",
  );

  if (!localObjectRe.test(priorSource)) return null;

  return makeClassification({
    sensitiveSource: variableName,
    sensitiveType: "credential or secret",
    evidence:
      "log argument references a local object initialized with sensitive credential fields",
  });
}

function recommendationFor(classification: SensitiveLogClassification): string {
  if (classification.manualReview) {
    return "Verify the logger or helper redacts sensitive fields before logging, or log only safe metadata such as event type, status, count, and correlation ID.";
  }

  return "Log only safe metadata such as event type, status, count, and correlation ID. Redact, mask, hash, or field-allowlist sensitive data before it reaches console, logger, telemetry, monitoring, analytics, or log-file sinks.";
}

function problemFor(classification: SensitiveLogClassification): string {
  if (classification.manualReview) {
    return "The log call may write sensitive data, but local analysis cannot prove the logged value is safely minimized or redacted.";
  }

  return "The code writes sensitive runtime, credential, request, provider, customer, or private data to a log-like sink without proven redaction.";
}

function formatEvidence(risk: SensitiveLogRisk): string {
  return [
    `ruleId: ${RULE_ID}`,
    "title: Sensitive data is written to logs",
    `sink: ${risk.sink}`,
    `sensitiveSource: ${risk.sensitiveSource}`,
    `sensitiveType: ${risk.sensitiveType}`,
    `missingControl: ${risk.missingControl}`,
    `problem: ${risk.problem}`,
    `evidence: ${risk.evidence}`,
    `severity: ${risk.severity}`,
    `confidence: ${risk.confidence}`,
    `file: ${risk.file}`,
    `line: ${risk.line}`,
    `recommendation: ${risk.recommendation}`,
  ].join("; ");
}

function toFinding(risk: SensitiveLogRisk): AuditV2DetectionResult {
  return {
    status: "found",
    patternId: PATTERN_ID,
    severity: risk.severity,
    line: risk.line,
    confidence: risk.confidence,
    evidence: formatEvidence(risk),
  };
}

function findSensitiveLogRisks(file: ClassifiedFile): SensitiveLogRisk[] {
  const astProject = createAstProjectFromFiles([file]);
  const sourceFile = getSourceFile(astProject, file.path);
  if (!sourceFile) return [];

  const risks: SensitiveLogRisk[] = [];

  for (const call of sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const sink = identifyLogSink(call, sourceFile);
    if (!sink) continue;

    const classification =
      classifySingleLocalSensitiveObjectLog(call, sourceFile) ??
      classificationFromArguments(call, sourceFile, sink, file) ??
      classifyLocalSensitiveArgumentFromCall(call, sourceFile);
    if (!classification) continue;

    if (!isLineProductionReachable(file.content, call.getStartLineNumber())) {
      continue;
    }

    risks.push({
      ...classification,
      line: call.getStartLineNumber(),
      sink: sink.sink,
      missingControl:
        "redaction, masking, hashing, field allowlist, or safe logging wrapper",
      problem: problemFor(classification),
      recommendation: recommendationFor(classification),
      file: normalizePath(file.path || file.fileName),
    });
  }

  return risks;
}

function sortRisks(risks: SensitiveLogRisk[]): SensitiveLogRisk[] {
  const severityRank: Record<string, number> = {
    critical: 4,
    high: 3,
    warning: 2,
    info: 1,
  };
  const confidenceRank: Record<string, number> = {
    high: 3,
    medium: 2,
    low: 1,
  };

  return [...risks].sort((left, right) => {
    const bySeverity = severityRank[right.severity] - severityRank[left.severity];
    if (bySeverity !== 0) return bySeverity;

    const byConfidence =
      confidenceRank[right.confidence] - confidenceRank[left.confidence];
    if (byConfidence !== 0) return byConfidence;

    return left.line - right.line;
  });
}

export const sensitiveConsoleLogV2Detector: AuditV2PatternDetector = {
  patternId: PATTERN_ID,

  detect(file: ClassifiedFile): AuditV2DetectionResult[] {
    if (file.content.trim().length === 0) return [];
    if (isSafeFile(file)) return [];
    if (!isRelevantRole(file)) return [];

    try {
      return sortRisks(findSensitiveLogRisks(file)).slice(0, 3).map(toFinding);
    } catch {
      return [];
    }
  },
};
