import {
  createCandidateCheck,
  decideAuditCandidate,
  isConfirmedCandidate,
  type AuditCandidateSourceType,
  type AuditDetectionCandidate,
} from "../candidates/candidate-verification";
import {
  Node,
  SyntaxKind,
  type CallExpression,
  type SourceFile,
} from "ts-morph";
import { getImportedByForFile } from "../graph/import-graph";
import { findFunctionContainingNode } from "../flow/cross-file/function-boundary";
import { createAstProjectFromFiles, getSourceFile } from "../ast/ast-project";
import { FileRole, type ClassifiedFile } from "../types/file-role";
import {
  analyzeControlFlow,
  type ControlFlowFinding,
  type RiskyOperationKind,
} from "../flow/control-flow";
import type { AuditV2DeepAnalysisContext } from "../deep-analysis/deep-analysis-context";
import {
  buildSecurityContext,
  hasSensitiveData,
  hasSink,
} from "../security-context/security-context";
import type {
  AuditV2DetectionResult,
  AuditV2PatternDetector,
} from "./detector-contract";
const HAS_UNPROTECTED_CALLER_ID = "has_unprotected_caller";
const ALL_CALLERS_PROTECTED_ID = "all_callers_protected";
const ABUSE_OR_RATE_LIMIT_ID = "abuse_or_rate_limit";
const NO_CALLERS_ID = "no_callers";
const RATE_LIMIT_ID = "rate_limit";
const UNVERIFIED_TEXT = "unverified";
const VERIFIED_TEXT = "verified";

const PAYMENT_ACTION = "payment_action";
const AST_CONTROL_FLOW_EVIDENCE = "AST/control-flow evidence:";
const CHECK_BEFORE_OPERATION_NO = "Check before operation: no";
const PAYMENTS_TEXT = "payments";
const PAYMENT_PROVIDER = "Payment provider";
const P12_EXTERNAL_RULE_ID = "SEC-API-RATE-LIMIT-001";

const EXPENSIVE_SIGNALS = [
  "openai.chat.completions.create(",
  "openai.responses.create(",
  "groq.chat.completions.create(",
  "anthropic.messages.create(",
  "generateText(",
  "generateObject(",
  "streamText(",
  "resend.emails.send(",
  "sendgrid.send(",
  "postmark.sendEmail(",
  "nodemailer.sendMail(",
  "twilio.messages.create(",
  "stripe.checkout.sessions.create(",
  "stripe.paymentIntents.create(",
  "stripe.charges.create(",
  "stripe.refunds.create(",
  "stripe.transfers.create(",
];

const RATE_LIMIT_SIGNALS = [
  "rateLimiter.check",
  "rateLimit.check",
  "checkRateLimit",
  "checkIpRateLimit",
  "checkUserRateLimit",
  "guardAiQuota",
  "enforceUsageBudget",
  "reserveGenerationCredit",
  "consumeRateLimit(",
  "checkUsageLimit(",
  "withRateLimit(",
  "withQuotaGuard(",
  "requireRateLimit(",
  "assertRateLimit(",
  "enforceRateLimit(",
  "rateLimit(",
  "ratelimit(",
  "quota.check",
  "checkQuota",
  "consumeQuota",
  "assertQuota",
  "enforceQuota",
  "throttle",
  "status: 429",
];

const PAYMENT_ABUSE_SIGNALS = [
  "idempotency",
  "abuse",
  "fraud",
  "paymentLimit",
  "checkoutLimit",
  "verifyPaymentAllowed",
  "allowedToPay",
  "rateLimiter.check",
  "checkRateLimit",
  "checkIpRateLimit",
  "checkUserRateLimit",
  "guardAiQuota",
  "enforceUsageBudget",
  "reserveGenerationCredit",
  "consumeRateLimit(",
  "checkUsageLimit(",
  "withRateLimit(",
  "withQuotaGuard(",
  "requireRateLimit(",
  "assertRateLimit(",
  "enforceRateLimit(",
  "checkQuota",
  "consumeQuota",
  "status: 429",
];

const EXPENSIVE_KINDS = new Set<RiskyOperationKind>([
  "ai_call",
  "email_send",
  "sms_send",
  PAYMENT_ACTION,
]);

function isRelevantRole(file: ClassifiedFile): boolean {
  return (
    file.roles.includes(FileRole.API_ROUTE) ||
    file.roles.includes(FileRole.SERVER_ACTION) ||
    file.roles.includes(FileRole.SERVICE) ||
    hasPack006FrameworkSurface(file.content)
  );
}

function hasAny(content: string, signals: readonly string[]): boolean {
  return signals.some((signal) => content.includes(signal));
}

function findRiskLine(content: string): number {
  const lines = content.split(/\r?\n/);

  const index = lines.findIndex((line) =>
    EXPENSIVE_SIGNALS.some((signal) => line.includes(signal)),
  );

  return index >= 0 ? index + 1 : 1;
}

function hasRateLimitBefore(content: string, line: number): boolean {
  const before = content
    .split(/\r?\n/)
    .slice(0, Math.max(0, line - 1))
    .join("\n");

  return hasAny(before, RATE_LIMIT_SIGNALS);
}

function hasRateLimitAfter(content: string, line: number): boolean {
  const after = content
    .split(/\r?\n/)
    .slice(Math.max(0, line))
    .join("\n");

  return hasAny(after, RATE_LIMIT_SIGNALS);
}

function hasStrongCostBoundaryBefore(content: string, line: number): boolean {
  const before = content
    .split(/\r?\n/)
    .slice(0, Math.max(0, line - 1))
    .join("\n");

  return (
    /\b(?:auth|getServerSession|getSession|currentUser|requireUser|requireAuth|requireSession|getServerProfile)\s*\(/i.test(
      before,
    ) ||
    /\b(?:checkApiKey|validateApiKey|verifyApiKey|assertApiKey|requireApiKey)\s*\(/i.test(
      before,
    ) ||
    /\b(?:assertTeamAccess|verifyTeamAccess|hasTeamAccess|requireTeamAccess|isAiEnabled|featureEnabled|assertFeatureEnabled)\s*\(/i.test(
      before,
    ) ||
    /\b(?:session|profile|user|team|membership)\b[\s\S]{0,160}\b(?:api[_-]?key|plan|feature|enabled|access)\b/i.test(
      before,
    )
  );
}

function hasPaymentAbuseControlBefore(
  sourceFile: SourceFile,
  line: number,
): boolean {
  const before = sourceFile
    .getFullText()
    .split(/\r?\n/)
    .slice(0, Math.max(0, line - 1))
    .join("\n");

  return PAYMENT_ABUSE_SIGNALS.some((signal) =>
    before.toLowerCase().includes(signal.toLowerCase()),
  );
}

function providerLabel(kind: RiskyOperationKind): string {
  switch (kind) {
    case "ai_call":
      return "AI provider";
    case "email_send":
      return "Email provider";
    case "sms_send":
      return "SMS provider";
    case PAYMENT_ACTION:
      return PAYMENT_PROVIDER;
    default:
      return "External provider";
  }
}

function requiredControlLabel(kind: RiskyOperationKind): string {
  return kind === PAYMENT_ACTION
    ? "abuse control or rate limit"
    : "rate limit";
}

function buildExpensiveActionContextEvidence(
  file: ClassifiedFile,
  baseEvidence: string,
  line: number,
  deepContext?: AuditV2DeepAnalysisContext,
): string {
  const context = buildSecurityContext(file, deepContext);
  const lines = [baseEvidence];

  const isPaymentOrBilling =
    hasSink(context, PAYMENT_ACTION) ||
    hasSensitiveData(context, "billing") ||
    hasSensitiveData(context, PAYMENTS_TEXT);

  if (isPaymentOrBilling) {
    lines.push(
      "Billing/payment context: this route appears to perform a payment, checkout, invoice, subscription, or billing-related action.",
    );
  }

  if (context.authorization.usesClientControlledEntitlement) {
    lines.push(
      `Client-controlled billing or entitlement fields: ${context.authorization.clientControlledEntitlementFields.join(", ")}.`,
    );
  }

  if (context.auth.strength === "strong") {
    lines.push("Auth context: strong server-side auth signal was detected.");
  } else {
    lines.push(
      "Auth context: no strong server-side auth signal was detected before the expensive action.",
    );
  }

  if (context.input.hasStrongValidation) {
    lines.push("Validation context: strong input validation was detected.");
  } else if (
    context.input.readsRequestBody ||
    context.input.readsSearchParams ||
    context.input.readsRouteParams
  ) {
    lines.push(
      "Validation context: request-controlled input is used, but no strong validation was detected.",
    );
  }

  lines.push(
    "Abuse-control context: no visible rate limit, quota check, idempotency key, fraud check, or payment-allowed check was found before this action.",
  );

  if (isPaymentOrBilling) {
    lines.push(
      "Fix direction: authenticate first, validate input, derive plan/amount from server-side records, then add rate limiting, idempotency, quota, or abuse checks before creating checkout/payment records.",
    );
  } else {
    lines.push(
      "Fix direction: add a rate limit, quota, idempotency, or abuse-control check before calling the expensive external provider.",
    );
  }

  return lines.join("\\n");
}

function withExpensiveActionContextEvidence(
  file: ClassifiedFile,
  findings: AuditV2DetectionResult[],
  deepContext?: AuditV2DeepAnalysisContext,
): AuditV2DetectionResult[] {
  return findings.map((finding) => {
    const evidence = finding.evidence ?? "";

    if (
      evidence.includes("Billing/payment context:") ||
      evidence.includes("Auth context:") ||
      evidence.includes("Abuse-control context:")
    ) {
      return finding;
    }

    const shouldAddContext =
      evidence.includes("billing") ||
      evidence.includes("checkout") ||
      evidence.includes(PAYMENT_PROVIDER) ||
      hasSink(buildSecurityContext(file, deepContext), PAYMENT_ACTION) ||
      hasSensitiveData(buildSecurityContext(file, deepContext), "billing") ||
      hasSensitiveData(buildSecurityContext(file, deepContext), PAYMENTS_TEXT);

    if (!shouldAddContext) {
      return finding;
    }

    return {
      ...finding,
      evidence: buildExpensiveActionContextEvidence(
        file,
        evidence,
        finding.line,
        deepContext,
      ),
    };
  });
}

function buildEvidence(finding: ControlFlowFinding): string {
  return [
    AST_CONTROL_FLOW_EVIDENCE,
    `Expensive sink line ${finding.operationLine}: ${finding.operationText.replace(/\s+/g, " ").trim()}`,
    `Provider: ${providerLabel(finding.riskyOperationKind)}`,
    `Required check: ${requiredControlLabel(finding.riskyOperationKind)}`,
    CHECK_BEFORE_OPERATION_NO,
    finding.reason,
  ].join("\n");
}

function dedupeAuditV2Findings(
  findings: AuditV2DetectionResult[],
): AuditV2DetectionResult[] {
  const seen = new Set<string>();
  const deduped: AuditV2DetectionResult[] = [];

  for (const finding of findings) {
    const key = [
      finding.patternId,
      finding.line,
      finding.confidence,
      finding.evidence?.replace(/\s+/g, " ").trim() ?? "",
    ].join(":");

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    deduped.push(finding);
  }

  return deduped;
}

function normalizedAuditPath(file: ClassifiedFile): string {
  return file.path.replace(/\\/g, "/").toLowerCase();
}

function isCronOrScheduledFile(file: ClassifiedFile): boolean {
  const normalizedPath = normalizedAuditPath(file);

  return (
    normalizedPath.includes("/api/cron/") ||
    normalizedPath.includes("/cron/") ||
    /\b(verifyQstashSignature|qstash|cronSecret|CRON_SECRET|verifyCron|withCronAuth)\b/.test(
      file.content,
    )
  );
}

function isInternalServiceHelper(file: ClassifiedFile): boolean {
  if (!file.roles.includes(FileRole.SERVICE)) {
    return false;
  }

  if (hasPack006FrameworkSurface(file.content)) {
    return false;
  }

  const normalizedPath = normalizedAuditPath(file);

  if (
    normalizedPath.includes("/app/api/") ||
    normalizedPath.includes("/pages/api/")
  ) {
    return false;
  }

  return !/\b(req|request)\s*:\s*Request\b|\bawait\s+(req|request)\.(json|formData|text|arrayBuffer)\s*\(/.test(
    file.content,
  );
}

function isProviderReadOnlyOperationText(text: string): boolean {
  return /\.(list|retrieve|get|search)\s*\(/i.test(text);
}

function hasStrongPaymentSafetyInOperationText(text: string): boolean {
  return /\bidempotencyKey\s*:|\bidempotency/i.test(text);
}

function shouldSuppressExpensiveControlFlowFinding(
  file: ClassifiedFile,
  finding: ControlFlowFinding,
): boolean {
  if (isProviderReadOnlyOperationText(finding.operationText)) {
    return true;
  }

  if (
    finding.riskyOperationKind === PAYMENT_ACTION &&
    hasStrongPaymentSafetyInOperationText(finding.operationText)
  ) {
    return true;
  }

  if (isCronOrScheduledFile(file)) {
    return true;
  }

  if (isInternalServiceHelper(file)) {
    return true;
  }

  return false;
}

function shouldSuppressP12FastSignalFile(file: ClassifiedFile): boolean {
  return isCronOrScheduledFile(file) || isInternalServiceHelper(file);
}

function detectWithControlFlow(
  file: ClassifiedFile,
  deepContext: AuditV2DeepAnalysisContext,
): AuditV2DetectionResult[] {
  const sourceFile = deepContext.getSourceFileForPath(file.path);

  if (!sourceFile) return [];

  const result = analyzeControlFlow(sourceFile, {
    filePath: file.path,
  });

  const findings = result.findings
    .filter((finding) => EXPENSIVE_KINDS.has(finding.riskyOperationKind))
    .filter(
      (finding) => !shouldSuppressExpensiveControlFlowFinding(file, finding),
    )
    .filter((finding) => {
      if (finding.riskyOperationKind === PAYMENT_ACTION) {
        return !hasPaymentAbuseControlBefore(sourceFile, finding.operationLine);
      }

      return (
        !finding.hasRequiredCheckBefore &&
        !hasRateLimitBefore(file.content, finding.operationLine)
      );
    })
    .map((finding) => ({
      status: "found" as const,
      patternId: "P12-V2" as const,
      line: finding.operationLine,
      confidence: finding.confidence,
      evidence: buildExpensiveActionContextEvidence(
        file,
        buildEvidence(finding),
        finding.operationLine,
        deepContext,
      ),
    }));

  return dedupeAuditV2Findings(findings);
}

const BILLING_WRAPPER_RE =
  /\b(createRecord|insertRecord|create|insert)\s*\(\s*["'`](checkout_sessions|checkout|payments|payment_intents|invoices|subscriptions|billing_events|customer_subscriptions)["'`]/i;

const BILLING_ROUTE_RE =
  /\/api\/(billing|checkout|payments?|subscriptions?|invoices?)(\/|$)/i;

const BILLING_FIELD_RE =
  /\b(body|input|parsed)\s*\.\s*(userId|customerId|stripeCustomerId|plan|priceId|amount|currency|subscription|tier|lineItems)\b/i;

function hasBillingWrapperAction(content: string): boolean {
  return (
    BILLING_WRAPPER_RE.test(content) ||
    (BILLING_ROUTE_RE.test(content) &&
      /\b(createRecord|insertRecord)\s*\(/i.test(content) &&
      BILLING_FIELD_RE.test(content))
  );
}

function findBillingWrapperLine(content: string): number {
  const lines = content.split(/\r?\n/);

  const index = lines.findIndex((line) =>
    /\b(createRecord|insertRecord|create|insert)\s*\(/i.test(line),
  );

  return index >= 0 ? index + 1 : 1;
}

function hasPaymentAbuseControlBeforeLine(
  content: string,
  line: number,
): boolean {
  const before = content
    .split(/\r?\n/)
    .slice(0, Math.max(0, line - 1))
    .join("\n");

  return PAYMENT_ABUSE_SIGNALS.some((signal) =>
    before.toLowerCase().includes(signal.toLowerCase()),
  );
}

function buildBillingWrapperEvidence(lineText: string): string {
  return [
    AST_CONTROL_FLOW_EVIDENCE,
    `Expensive sink line: ${lineText.replace(/\s+/g, " ").trim().slice(0, 220)}`,
    "Provider: Payment provider",
    "Required check: abuse control or rate limit",
    CHECK_BEFORE_OPERATION_NO,
    "payment_action appears through a billing or checkout write wrapper without a visible rate limit, quota, idempotency, or abuse-control check before it.",
  ].join("\n");
}

function detectBillingWrapperFastSignals(
  file: ClassifiedFile,
): AuditV2DetectionResult[] {
  if (!hasBillingWrapperAction(file.content)) return [];

  const line = findBillingWrapperLine(file.content);

  if (hasSafetyBeforeLine(file.content, line, ABUSE_OR_RATE_LIMIT_ID)) {
    return [];
  }

  return [
    {
      status: "found",
      patternId: "P12-V2",
      line,
      confidence: "medium",
      evidence: [
        AST_CONTROL_FLOW_EVIDENCE,
        `Expensive sink line ${line}: billing or checkout write wrapper`,
        "Provider: Payment provider",
        "Required check: abuse control or rate limit",
        CHECK_BEFORE_OPERATION_NO,
        "payment_action appears through a billing or checkout write wrapper without a visible rate limit, quota, idempotency, or abuse-control check before it.",
      ].join("\\n"),
    },
  ];
}

function detectWithFastSignals(file: ClassifiedFile): AuditV2DetectionResult[] {
  if (shouldSuppressP12FastSignalFile(file)) {
    return [];
  }

  if (hasBillingWrapperAction(file.content)) {
    const line = findBillingWrapperLine(file.content);

    if (hasPaymentAbuseControlBeforeLine(file.content, line)) {
      return [];
    }

    const lineText = file.content.split(/\r?\n/)[Math.max(0, line - 1)] ?? "";

    return [
      {
        status: "found",
        patternId: "P12-V2",
        line,
        confidence: "medium",
        evidence: buildBillingWrapperEvidence(lineText),
      },
    ];
  }

  if (!hasAny(file.content, EXPENSIVE_SIGNALS)) return [];

  const line = findRiskLine(file.content);
  const lineText = file.content.split(/\r?\n/)[Math.max(0, line - 1)] ?? "";

  if (hasRateLimitBefore(file.content, line)) {
    return [];
  }

  if (
    /\bstripe\./.test(lineText) &&
    hasPaymentAbuseControlBeforeLine(file.content, line)
  ) {
    return [];
  }

  return [
    {
      status: "found",
      patternId: "P12-V2",
      line,
      confidence: "high",
      evidence:
        "Expensive external provider call appears before a visible rate limit or abuse control",
    },
  ];
}

const P12_DIRECT_EXPENSIVE_CALL_NAMES = new Set([
  "openai.chat.completions.create",
  "openai.responses.create",
  "groq.chat.completions.create",
  "anthropic.messages.create",
  "generateText",
  "generateObject",
  "streamText",
  "resend.emails.send",
  "sendgrid.send",
  "postmark.sendEmail",
  "nodemailer.sendMail",
  "twilio.messages.create",
  "stripe.checkout.sessions.create",
  "stripe.paymentIntents.create",
  "stripe.charges.create",
  "stripe.refunds.create",
  "stripe.transfers.create",
]);

const P12_BILLING_WRAPPER_NAMES = new Set([
  "createRecord",
  "insertRecord",
  "create",
  "insert",
]);

const P12_BILLING_RESOURCE_NAMES = new Set([
  "checkout_sessions",
  "checkout",
  PAYMENTS_TEXT,
  "payment_intents",
  "invoices",
  "subscriptions",
  "billing_events",
  "customer_subscriptions",
]);

function getP12SourceFile(
  file: ClassifiedFile,
  deepContext?: AuditV2DeepAnalysisContext,
): SourceFile | null {
  const existing = deepContext?.getSourceFileForPath(file.path) ?? null;

  if (existing) {
    return existing;
  }

  const astProject = createAstProjectFromFiles([file], {
    rootDir: process.cwd(),
  });

  return getSourceFile(astProject, file.path);
}

function normalizeP12CallName(callExpression: CallExpression): string {
  return callExpression.getExpression().getText();
}

function isP12DirectExpensiveCall(callExpression: CallExpression): boolean {
  const callName = normalizeP12CallName(callExpression);

  if (P12_DIRECT_EXPENSIVE_CALL_NAMES.has(callName)) {
    return true;
  }

  return (
    callName.endsWith(".generateText") ||
    callName.endsWith(".generateObject") ||
    callName.endsWith(".streamText")
  );
}

function getP12StaticStringArgument(
  callExpression: CallExpression,
  argumentIndex: number,
): string | null {
  const argument = callExpression.getArguments()[argumentIndex];

  if (!argument) {
    return null;
  }

  if (
    Node.isStringLiteral(argument) ||
    Node.isNoSubstitutionTemplateLiteral(argument)
  ) {
    return argument.getLiteralText();
  }

  return null;
}

function isP12BillingWrapperCall(callExpression: CallExpression): boolean {
  const callName = normalizeP12CallName(callExpression);
  const simpleName = callName.split(".").at(-1) ?? callName;

  if (!P12_BILLING_WRAPPER_NAMES.has(simpleName)) {
    return false;
  }

  const resourceName = getP12StaticStringArgument(callExpression, 0);

  return (
    resourceName !== null &&
    P12_BILLING_RESOURCE_NAMES.has(resourceName.toLowerCase())
  );
}

function getP12ExecutableCallAtOrNearLine(
  sourceFile: SourceFile,
  line: number,
): CallExpression | null {
  const calls = sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression);

  const exactOrNearby = calls
    .filter((callExpression) => {
      const callLine = callExpression.getStartLineNumber();

      return Math.abs(callLine - line) <= 3;
    })
    .sort((left, right) => {
      const leftDistance = Math.abs(left.getStartLineNumber() - line);
      const rightDistance = Math.abs(right.getStartLineNumber() - line);

      return leftDistance - rightDistance;
    });

  return (
    exactOrNearby.find(
      (callExpression) =>
        isP12DirectExpensiveCall(callExpression) ||
        isP12BillingWrapperCall(callExpression),
    ) ?? null
  );
}

function findAnyP12ExecutableCall(
  sourceFile: SourceFile,
): CallExpression | null {
  return (
    sourceFile
      .getDescendantsOfKind(SyntaxKind.CallExpression)
      .find(
        (callExpression) =>
          isP12DirectExpensiveCall(callExpression) ||
          isP12BillingWrapperCall(callExpression),
      ) ?? null
  );
}

function inferP12CandidateSourceType(
  finding: AuditV2DetectionResult,
): AuditCandidateSourceType {
  const evidence = finding.evidence ?? "";

  if (evidence.includes("AST/control-flow evidence")) {
    return "control_flow";
  }

  if (
    evidence.includes("billing or checkout write wrapper") ||
    evidence.includes(PAYMENT_PROVIDER)
  ) {
    return "ast";
  }

  return "text_fallback";
}

function hasP12RequestRuntimeContext(file: ClassifiedFile): boolean {
  return (
    file.roles.includes(FileRole.API_ROUTE) ||
    file.roles.includes(FileRole.SERVER_ACTION)
  );
}

function isP12InternalScheduledBoundary(file: ClassifiedFile): boolean {
  const normalizedPath = file.path.replace(/\\/g, "/").toLowerCase();

  const looksScheduled =
    normalizedPath.includes("/api/cron/") ||
    normalizedPath.includes("/jobs/") ||
    normalizedPath.includes("/workers/");

  const hasMachineBoundary =
    /\bverifyQstashSignature\s*\(/.test(file.content) ||
    /\bverifyVercelSignature\s*\(/.test(file.content) ||
    /\bverifyCronSignature\s*\(/.test(file.content) ||
    /\bCRON_SECRET\b/.test(file.content);

  return looksScheduled && hasMachineBoundary;
}

type P12CallerAssessment = {
  status: "no_callers" | "all_callers_protected" | "has_unprotected_caller";
  evidence: string[];
};

function getP12ExportedFunctionNameForCall(
  sourceFile: SourceFile,
  callExpression: CallExpression | null,
): string | null {
  if (!callExpression) {
    return null;
  }

  const boundary = findFunctionContainingNode(sourceFile, callExpression);

  if (!boundary?.isExported || boundary.name === "anonymous") {
    return null;
  }

  return boundary.name;
}

function getImportedLocalNamesForExport(input: {
  sourceFile: SourceFile;
  exportedName: string;
  moduleSpecifiers: Set<string>;
}): Set<string> {
  const localNames = new Set<string>();

  for (const declaration of input.sourceFile.getImportDeclarations()) {
    const moduleSpecifier = declaration.getModuleSpecifierValue();

    if (!moduleSpecifier || !input.moduleSpecifiers.has(moduleSpecifier)) {
      continue;
    }

    for (const namedImport of declaration.getNamedImports()) {
      const importedName = namedImport.getName();
      const alias = namedImport.getAliasNode()?.getText() ?? importedName;

      if (importedName === input.exportedName) {
        localNames.add(alias);
      }
    }

    const defaultImport = declaration.getDefaultImport()?.getText();
    if (input.exportedName === "default" && defaultImport) {
      localNames.add(defaultImport);
    }
  }

  return localNames;
}

function assessP12ObservedCallers(input: {
  file: ClassifiedFile;
  sourceFile: SourceFile | null;
  executableCall: CallExpression | null;
  deepContext?: AuditV2DeepAnalysisContext;
}): P12CallerAssessment {
  if (!input.deepContext || !input.sourceFile) {
    return { status: NO_CALLERS_ID, evidence: [] };
  }

  const exportedName = getP12ExportedFunctionNameForCall(
    input.sourceFile,
    input.executableCall,
  );

  if (!exportedName) {
    return { status: NO_CALLERS_ID, evidence: [] };
  }

  const importerEdges = getImportedByForFile(
    input.deepContext.importGraph,
    input.file.path,
  );

  if (importerEdges.length === 0) {
    return { status: NO_CALLERS_ID, evidence: [] };
  }

  const evidence: string[] = [];
  let observedCallerCount = 0;
  let runtimeCallerCount = 0;
  let unprotectedCallerCount = 0;

  for (const importerPath of new Set(importerEdges.map((edge) => edge.fromPath))) {
    const importerFile = input.deepContext.fileMap.get(importerPath);
    const importerSourceFile = input.deepContext.getSourceFileForPath(importerPath);

    if (!importerFile || !importerSourceFile) {
      continue;
    }

    const moduleSpecifiers = new Set(
      importerEdges
        .filter((edge) => edge.fromPath === importerPath)
        .map((edge) => edge.moduleSpecifier),
    );
    const localNames = getImportedLocalNamesForExport({
      sourceFile: importerSourceFile,
      exportedName,
      moduleSpecifiers,
    });

    if (localNames.size === 0) {
      continue;
    }

    for (const call of importerSourceFile.getDescendantsOfKind(
      SyntaxKind.CallExpression,
    )) {
      const callName = normalizeP12CallName(call);

      if (!localNames.has(callName)) {
        continue;
      }

      observedCallerCount += 1;
      const callLine = call.getStartLineNumber();
      const callerRuntimeContext = hasP12RequestRuntimeContext(importerFile);
      const callerProtected = hasSafetyBeforeLine(
        importerFile.content,
        callLine,
        RATE_LIMIT_ID,
      );

      if (callerRuntimeContext) {
        runtimeCallerCount += 1;
      }

      evidence.push(
        `${importerPath}:${callLine} calls ${exportedName}() ` +
          `${callerProtected ? "after" : "without"} a visible rate-limit or quota guard.`,
      );

      if (callerRuntimeContext && !callerProtected) {
        unprotectedCallerCount += 1;
      }
    }
  }

  if (observedCallerCount === 0 || runtimeCallerCount === 0) {
    return { status: NO_CALLERS_ID, evidence };
  }

  if (unprotectedCallerCount === 0) {
    return { status: ALL_CALLERS_PROTECTED_ID, evidence };
  }

  return { status: HAS_UNPROTECTED_CALLER_ID, evidence };
}

function buildP12Candidate(
  file: ClassifiedFile,
  finding: AuditV2DetectionResult,
): AuditDetectionCandidate {
  return {
    patternId: "P12-V2",
    filePath: file.path,
    line: finding.line,
    signal: finding.evidence ?? "Potential expensive provider operation",
    sourceType: inferP12CandidateSourceType(finding),
    metadata: {
      confidence: finding.confidence,
    },
  };
}

function verifyP12Candidate(
  file: ClassifiedFile,
  finding: AuditV2DetectionResult,
  deepContext?: AuditV2DeepAnalysisContext,
): boolean {
  const sourceFile = getP12SourceFile(file, deepContext);

  const executableCall = sourceFile
    ? (getP12ExecutableCallAtOrNearLine(sourceFile, finding.line) ??
      findAnyP12ExecutableCall(sourceFile))
    : null;

  const directProviderCall =
    executableCall !== null && isP12DirectExpensiveCall(executableCall);

  const billingWrapperCall =
    executableCall !== null && isP12BillingWrapperCall(executableCall);

  const runtimeContext = hasP12RequestRuntimeContext(file);

  const internalScheduledBoundary = isP12InternalScheduledBoundary(file);
  const callerAssessment = assessP12ObservedCallers({
    file,
    sourceFile,
    executableCall,
    deepContext,
  });

  const safetyBeforeOperation = hasSafetyBeforeLine(
    file.content,
    finding.line,
    directProviderCall &&
      normalizeP12CallName(executableCall).startsWith("stripe.")
      ? ABUSE_OR_RATE_LIMIT_ID
      : billingWrapperCall
        ? ABUSE_OR_RATE_LIMIT_ID
        : RATE_LIMIT_ID,
  );

  const contradictoryEvidence: string[] = [];

  if (internalScheduledBoundary) {
    contradictoryEvidence.push(
      "The operation is protected by an authenticated scheduled or machine-to-machine execution boundary.",
    );
  }

  if (safetyBeforeOperation) {
    contradictoryEvidence.push(
      "A rate limit, quota, idempotency, or abuse-control check exists before the expensive operation.",
    );
  }

  if (callerAssessment.status === ALL_CALLERS_PROTECTED_ID) {
    contradictoryEvidence.push(
      "All observed runtime callers invoke this expensive helper only after a rate-limit or quota guard.",
    );
  }

  if (file.roles.includes(FileRole.SERVICE) && !runtimeContext) {
    contradictoryEvidence.push(
      "The provider operation is inside an internal service module and is not proven to be directly request-triggered.",
    );
  }

  const baseCandidate = buildP12Candidate(file, finding);

  const verifiedCandidate: AuditDetectionCandidate = {
    ...baseCandidate,
    sourceType: executableCall
      ? (finding.evidence ?? "").includes("AST/control-flow evidence")
        ? "control_flow"
        : "ast"
      : baseCandidate.sourceType,
  };

  const decision = decideAuditCandidate(
    verifiedCandidate,
    {
      checks: [
        createCandidateCheck(
          "runtime_context",
          runtimeContext ? VERIFIED_TEXT : UNVERIFIED_TEXT,
          runtimeContext
            ? "The operation executes inside an API route or server action."
            : "No directly request-triggered runtime boundary was proven.",
        ),
        createCandidateCheck(
          "source_type",
          sourceFile ? VERIFIED_TEXT : UNVERIFIED_TEXT,
          sourceFile
            ? "The candidate was evaluated against parsed executable syntax."
            : "No parsed source file was available.",
        ),
        createCandidateCheck(
          "call_identity",
          executableCall ? VERIFIED_TEXT : UNVERIFIED_TEXT,
          executableCall
            ? `Executable expensive call: ${normalizeP12CallName(
                executableCall,
              )}.`
            : "No executable provider or billing-wrapper call matched the candidate.",
        ),
        createCandidateCheck(
          "file_role",
          runtimeContext
            ? VERIFIED_TEXT
            : file.roles.includes(FileRole.SERVICE)
              ? UNVERIFIED_TEXT
              : "contradicted",
          `Observed roles: ${file.roles.join(", ")}.`,
        ),
        createCandidateCheck(
          "reachability",
          runtimeContext ? VERIFIED_TEXT : UNVERIFIED_TEXT,
          runtimeContext
            ? "The operation is directly reachable from a request entrypoint."
            : "Direct request reachability was not established.",
        ),
      ],
      supportingEvidence: executableCall
        ? [
            `Executable call line ${executableCall.getStartLineNumber()}: ${executableCall
              .getText()
              .replace(/\s+/g, " ")
              .slice(0, 220)}`,
            ...callerAssessment.evidence,
          ]
        : [],
      contradictoryEvidence,
    },
    {
      requiredChecks: [
        "runtime_context",
        "source_type",
        "call_identity",
        "file_role",
        "reachability",
      ],
      allowManualReview: false,
      suppressOnContradiction: true,
      allowTextFallbackConfirmation: false,
    },
  );

  return isConfirmedCandidate(decision);
}

function shouldDowngradeP12ServerActionFinding(
  file: ClassifiedFile,
  finding: AuditV2DetectionResult,
  deepContext?: AuditV2DeepAnalysisContext,
): boolean {
  if (!file.roles.includes(FileRole.SERVER_ACTION)) {
    return false;
  }

  if (file.roles.includes(FileRole.API_ROUTE)) {
    return false;
  }

  const sourceFile = getP12SourceFile(file, deepContext);
  const executableCall = sourceFile
    ? (getP12ExecutableCallAtOrNearLine(sourceFile, finding.line) ??
      findAnyP12ExecutableCall(sourceFile))
    : null;
  const callerAssessment = assessP12ObservedCallers({
    file,
    sourceFile,
    executableCall,
    deepContext,
  });

  return callerAssessment.status !== HAS_UNPROTECTED_CALLER_ID;
}

function calibrateP12ReachabilityFinding(
  file: ClassifiedFile,
  finding: AuditV2DetectionResult,
  deepContext?: AuditV2DeepAnalysisContext,
): AuditV2DetectionResult {
  if (!shouldDowngradeP12ServerActionFinding(file, finding, deepContext)) {
    return finding;
  }

  return {
    ...finding,
    status: "low_confidence",
    severity: "warning",
    confidence: "medium",
    evidence: [
      finding.evidence ??
        "Expensive provider call exists in an exported server action.",
      "Reachability context: exported server action contains an expensive provider call, but direct public abuse reachability was not proven. Treat as a review item unless a direct unprotected caller is found.",
    ].join("\n"),
  };
}

function calibrateP12CostBoundaryFinding(
  file: ClassifiedFile,
  finding: AuditV2DetectionResult,
): AuditV2DetectionResult {
  if (finding.confidence === "low") {
    return finding;
  }

  if (!hasStrongCostBoundaryBefore(file.content, finding.line)) {
    return finding;
  }

  if (hasRateLimitAfter(file.content, finding.line)) {
    return finding;
  }

  return {
    ...finding,
    status: "low_confidence",
    severity: "warning",
    confidence: "medium",
    evidence: [
      finding.evidence ??
        "Expensive provider call appears before a visible rate limit or abuse control.",
      "Confidence calibration: strong server-side auth, API-key, team-access, or feature-gating evidence appears before the provider call, but a rate limit or quota guard was not proven.",
    ].join("\n"),
  };
}

function applyP12CandidateVerification(
  file: ClassifiedFile,
  findings: AuditV2DetectionResult[],
  deepContext?: AuditV2DeepAnalysisContext,
): AuditV2DetectionResult[] {
  return findings
    .filter((finding) => verifyP12Candidate(file, finding, deepContext))
    .map((finding) =>
      calibrateP12ReachabilityFinding(file, finding, deepContext),
    )
    .map((finding) => calibrateP12CostBoundaryFinding(file, finding));
}

export const expensiveRateLimitV2Detector: AuditV2PatternDetector = {
  patternId: "P12-V2",

  detect(
    file: ClassifiedFile,
    _projectFiles?: ClassifiedFile[],
    deepContext?: AuditV2DeepAnalysisContext,
  ): AuditV2DetectionResult[] {
    if (file.content.trim().length === 0) return [];
    if (isP12SafePack006File(file)) return [];
    if (!isRelevantRole(file)) return [];

    if (deepContext) {
      if (shouldSuppressP12FastSignalFile(file)) {
        return [];
      }

      const legacyFindings = applyP12CandidateVerification(
        file,
        withExpensiveActionContextEvidence(
          file,
          dedupeAuditV2Findings([
            ...detectWithControlFlow(file, deepContext),
            ...detectBillingWrapperFastSignals(file),
          ]),
          deepContext,
        ),
        deepContext,
      );

      if (legacyFindings.length > 0) {
        return withPack006ContractEvidence(file, legacyFindings);
      }

      return detectPack006MissingControls(file, _projectFiles, deepContext);
    }

    const legacyFindings = applyP12CandidateVerification(
      file,
      withExpensiveActionContextEvidence(
        file,
        detectWithFastSignals(file),
        deepContext,
      ),
      deepContext,
    );

    if (legacyFindings.length > 0) {
      return withPack006ContractEvidence(file, legacyFindings);
    }

    return detectPack006MissingControls(file, _projectFiles, deepContext);
  },
};

function hasSafetyBeforeLine(
  content: string,
  line: number,
  required: "rate_limit" | "abuse_or_rate_limit",
): boolean {
  const before = content
    .split(/\r?\n/)
    .slice(0, Math.max(0, line - 1))
    .join("\n");

  const hasRateLimit =
    /\bcheckRateLimit\s*\(/i.test(before) ||
    /\bcheckIpRateLimit\s*\(/i.test(before) ||
    /\bcheckUserRateLimit\s*\(/i.test(before) ||
    /\bguardAiQuota\s*\(/i.test(before) ||
    /\benforceUsageBudget\s*\(/i.test(before) ||
    /\breserveGenerationCredit\s*\(/i.test(before) ||
    /\benforceRateLimit\s*\(/i.test(before) ||
    /\bassertRateLimit\s*\(/i.test(before) ||
    /\brequireRateLimit\s*\(/i.test(before) ||
    /\bwithRateLimit\s*\(/i.test(before) ||
    /\bwithQuotaGuard\s*\(/i.test(before) ||
    /\bcheckUsageLimit\s*\(/i.test(before) ||
    /\bconsumeRateLimit\s*\(/i.test(before) ||
    /\brateLimiter\.check\s*\(/i.test(before) ||
    /\brateLimit\s*\(/i.test(before) ||
    /\bratelimit\s*\(/i.test(before) ||
    /\bcheckQuota\s*\(/i.test(before) ||
    /\bconsumeQuota\s*\(/i.test(before) ||
    /\bthrottle\s*\(/i.test(before) ||
    /status\s*:\s*429/i.test(before);

  const hasAbuseControl =
    /\bidempotency/i.test(before) ||
    /\babuse/i.test(before) ||
    /\bfraud/i.test(before) ||
    /\bverifyPaymentAllowed\s*\(/i.test(before) ||
    /\ballowedToPay\s*\(/i.test(before) ||
    /\bpaymentLimit/i.test(before) ||
    /\bcheckoutLimit/i.test(before);

  if (required === ABUSE_OR_RATE_LIMIT_ID) {
    return hasRateLimit || hasAbuseControl;
  }

  return hasRateLimit;
}

type Pack006ControlKind =
  | "rate_limit"
  | "quota"
  | "upload_cap"
  | "result_cap"
  | "date_range"
  | "webhook_dedupe"
  | "payment_idempotency"
  | "graphql_complexity";

type Pack006Operation = {
  operation: string;
  missingControl: string;
  problem: string;
  recommendation: string;
  line: number;
  lineText: string;
  controlKind: Pack006ControlKind;
  severity: "critical" | "high" | "warning" | "info";
  confidence: "high" | "medium" | "low";
};

type Pack006LineMatch = {
  line: number;
  lineText: string;
};

const PACK006_SAFE_PATH_RE =
  /(^|\/)(?:docs?|documentation|readme|tests?|__tests__|fixtures?|mocks?|examples?|generated|__generated__|migrations?|seeds?|storybook|stories)(?:\/|$)/i;

const PACK006_AUTH_PATH_RE =
  /\/(?:api\/)?(?:auth|login|signin|sign-in|signup|sign-up|password|reset|magic-link|otp|mfa|verify|verification)(?:\/|$)/i;

const PACK006_WEBHOOK_PATH_RE = /\/webhooks?\//i;

const PACK006_RATE_CONTROL_CALL_RE =
  /\b(?:checkRateLimit|checkIpRateLimit|checkUserRateLimit|guardAiQuota|enforceUsageBudget|reserveGenerationCredit|consumeRateLimit|checkUsageLimit|withRateLimit|withQuotaGuard|requireRateLimit|assertRateLimit|enforceRateLimit|checkQuota|consumeQuota|assertQuota|enforceQuota|throttle|checkCooldown|assertCooldown|enforceCooldown|limitRequests|rateLimiter\.check|rateLimit\.check|limiter\.check|limiter\.consume|ratelimit\.limit)\s*\(/i;

const PACK006_ENFORCING_RATE_CONTROL_RE =
  /\bawait\s+(?:checkIpRateLimit|checkUserRateLimit|guardAiQuota|enforceUsageBudget|reserveGenerationCredit|consumeRateLimit|checkUsageLimit|requireRateLimit|assertRateLimit|enforceRateLimit|checkQuota|consumeQuota|assertQuota|enforceQuota|throttle|checkCooldown|assertCooldown|enforceCooldown|limitRequests|limiter\.consume)\s*\(/i;

function isP12SafePack006File(file: ClassifiedFile): boolean {
  const normalizedPath = normalizedAuditPath(file);

  return (
    PACK006_SAFE_PATH_RE.test(normalizedPath) ||
    /\b(?:@generated|generated by|do not edit)\b/i.test(file.content)
  );
}

function hasPack006FrameworkSurface(content: string): boolean {
  return (
    /\bexport\s+(?:async\s+)?function\s+(?:GET|POST|PUT|PATCH|DELETE)\b/.test(
      content,
    ) ||
    /\b(?:app|router)\.(?:get|post|put|patch|delete)\s*\(/i.test(content) ||
    /\bfastify\.(?:get|post|put|patch|delete)\s*\(/i.test(content) ||
    /\b@Post\s*\(|\b@Put\s*\(|\b@Patch\s*\(|\b@Delete\s*\(/.test(content) ||
    /\.(?:mutation|query)\s*\(\s*(?:async|\{)/i.test(content) ||
    /\b(?:Mutation|Query)\s*:\s*(?:async\s*)?\(/.test(content) ||
    /\bGraphQL(?:ObjectType|Schema|Resolver)\b/.test(content)
  );
}

function hasPack006RequestSurface(file: ClassifiedFile): boolean {
  return (
    file.roles.includes(FileRole.API_ROUTE) ||
    file.roles.includes(FileRole.SERVER_ACTION) ||
    hasPack006FrameworkSurface(file.content)
  );
}

function stripInlineComment(line: string): string {
  const index = line.indexOf("//");

  return index >= 0 ? line.slice(0, index) : line;
}

function isLikelyExecutablePack006Line(line: string, matchIndex: number): boolean {
  const trimmed = line.trim();

  if (
    trimmed.length === 0 ||
    trimmed.startsWith("//") ||
    trimmed.startsWith("*") ||
    trimmed.startsWith("\"") ||
    trimmed.startsWith("'") ||
    trimmed.startsWith("`")
  ) {
    return false;
  }

  const prefix = line.slice(0, matchIndex);

  return !/["'`][^"'`]*$/.test(prefix);
}

function findPack006Line(
  content: string,
  patterns: readonly RegExp[],
): Pack006LineMatch | null {
  const lines = content.split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    const executableLine = stripInlineComment(lines[index] ?? "");

    for (const pattern of patterns) {
      const match = pattern.exec(executableLine);

      if (match && isLikelyExecutablePack006Line(executableLine, match.index)) {
        return {
          line: index + 1,
          lineText: executableLine,
        };
      }
    }
  }

  return null;
}

function makePack006Operation(
  match: Pack006LineMatch,
  details: Omit<Pack006Operation, "line" | "lineText">,
): Pack006Operation {
  return {
    ...details,
    line: match.line,
    lineText: match.lineText,
  };
}

function findPack006Operation(file: ClassifiedFile): Pack006Operation | null {
  const content = file.content;
  const normalizedPath = normalizedAuditPath(file);
  const isAuthPath = PACK006_AUTH_PATH_RE.test(normalizedPath);
  const isWebhookPath = PACK006_WEBHOOK_PATH_RE.test(normalizedPath);

  if (isWebhookPath) {
    const match = findPack006Line(content, [
      /\b(?:queue|jobs|taskQueue)\.(?:add|create|enqueue|publish)\s*\(/i,
      /\b(?:createJob|enqueueJob|processWebhook|handleWebhookEvent)\s*\(/i,
      /\bstripe\.(?:checkout\.sessions|paymentIntents|refunds|charges)\.(?:create|update)\s*\(/i,
    ]);

    if (match) {
      return makePack006Operation(match, {
        operation: "webhook-triggered job or provider effect",
        missingControl: "trusted webhook signature verification and event idempotency/dedupe before work",
        problem:
          "A webhook request can trigger jobs or provider effects without visible authenticity and duplicate-event controls before the effect.",
        recommendation:
          "Verify the provider signature and enforce idempotency or event dedupe before queuing jobs or mutating provider/business state.",
        controlKind: "webhook_dedupe",
        severity: "high",
        confidence: "high",
      });
    }
  }

  const otpVerify = findPack006Line(content, [
    /\b(?:verifyOtp|verifyOTP|checkOtp|otp\.verify|mfa\.verify|totp\.verify)\s*\(/,
  ]);

  if (otpVerify) {
    return makePack006Operation(otpVerify, {
      operation: "OTP or MFA verification attempt",
      missingControl: "server-side attempt counter, lockout, or cooldown before verification",
      problem:
        "An OTP/MFA verification surface accepts repeated attempts without a visible server-side attempt cap or lockout before verification.",
      recommendation:
        "Track attempts per account/phone/IP and lock or cool down the challenge before running verification.",
      controlKind: "rate_limit",
      severity: "critical",
      confidence: "high",
    });
  }

  const otpSend = findPack006Line(content, [
    /\b(?:sendOtp|sendOTP|sendSms|sendSMS|sendMfaCode|twilio\.messages\.create)\s*\(/,
  ]);

  if (otpSend) {
    return makePack006Operation(otpSend, {
      operation: "OTP or SMS send",
      missingControl: "per-phone and per-IP server-side cooldown or quota before SMS send",
      problem:
        "An OTP/SMS surface can send provider-cost messages without a visible server-side cooldown or quota first.",
      recommendation:
        "Apply a per-phone and per-IP cooldown/quota before sending the OTP/SMS and return 429 on exhaustion.",
      controlKind: "rate_limit",
      severity: "critical",
      confidence: "high",
    });
  }

  const authEmail = findPack006Line(content, [
    /\b(?:sendPasswordResetEmail|sendResetEmail|sendMagicLink|sendVerificationEmail|resendVerificationEmail)\s*\(/i,
    /\b(?:resend\.emails\.send|sendgrid\.send|postmark\.sendEmail|nodemailer\.sendMail|sendEmail)\s*\(/i,
  ]);

  if (
    authEmail &&
    (isAuthPath ||
      /\b(?:password\s*reset|magic\s*link|verification|verify email|resend verification)\b/i.test(
        content,
      ))
  ) {
    return makePack006Operation(authEmail, {
      operation: "authentication email send",
      missingControl: "per-account/email/IP cooldown or quota before email send",
      problem:
        "An authentication email surface can repeatedly send provider-cost or account-sensitive email without a visible server-side cooldown first.",
      recommendation:
        "Apply per-email/account and per-IP cooldowns before sending authentication email.",
      controlKind: "rate_limit",
      severity: "critical",
      confidence: "high",
    });
  }

  const login = findPack006Line(content, [
    /\b(?:verifyPassword|comparePassword|bcrypt\.compare|argon2\.verify|signIn|loginUser|createSession)\s*\(/i,
  ]);

  if (login && (isAuthPath || /\blogin\b|\bsignIn\b|\bsignin\b/i.test(content))) {
    return makePack006Operation(login, {
      operation: "login or session creation attempt",
      missingControl: "server-side per-IP/account rate limit before credential verification",
      problem:
        "A login surface verifies credentials or creates sessions without a visible server-side rate limit before the attempt.",
      recommendation:
        "Apply per-IP and per-account login throttling before credential verification and return 429 on exhaustion.",
      controlKind: "rate_limit",
      severity: "critical",
      confidence: "high",
    });
  }

  const signup = findPack006Line(content, [
    /\b(?:createUser|registerUser|prisma\.user\.create|db\.user\.create|auth\.createUser)\s*\(/i,
  ]);

  if (signup && (isAuthPath || /\bsignup\b|\bsign-up\b|\bregister\b/i.test(content))) {
    return makePack006Operation(signup, {
      operation: "account signup or user creation",
      missingControl: "server-side signup throttle or account-creation quota before user creation",
      problem:
        "A signup surface creates accounts without a visible server-side throttle or quota before creation.",
      recommendation:
        "Throttle signup attempts per IP/device/account fingerprint before account creation.",
      controlKind: "rate_limit",
      severity: "high",
      confidence: "high",
    });
  }

  const inviteOrContact = findPack006Line(content, [
    /\b(?:sendInvite|sendInvitation|inviteUser|createInvitation|sendContactEmail|subscribeNewsletter|newsletter\.subscribe|mailchimp\.(?:lists|audiences)|resend\.emails\.send|sendEmail)\s*\(/i,
  ]);

  if (
    inviteOrContact &&
    (/\b(?:invite|invitation|contact|newsletter|subscribe|verification)\b/i.test(
      `${normalizedPath}\n${content}`,
    ) ||
      /\b(?:sendInvite|sendInvitation|inviteUser|createInvitation)\s*\(/i.test(
        content,
      ))
  ) {
    return makePack006Operation(inviteOrContact, {
      operation: "public email, invitation, contact, or newsletter action",
      missingControl: "server-side rate limit, cooldown, or quota before provider action",
      problem:
        "A public or user-triggered email/invitation/contact/newsletter surface can call a provider without a visible server-side throttle.",
      recommendation:
        "Enforce per-IP/user/org quotas or cooldowns before invoking the provider.",
      controlKind: "rate_limit",
      severity: "high",
      confidence: "high",
    });
  }

  const aiCall = findPack006Line(content, [
    /\b(?:openai\.chat\.completions\.create|openai\.responses\.create|anthropic\.messages\.create|groq\.chat\.completions\.create|generateText|generateObject|streamText)\s*\(/,
  ]);

  if (aiCall) {
    return makePack006Operation(aiCall, {
      operation: "LLM generation request",
      missingControl: "server-side per-user/tenant quota before LLM provider call",
      problem:
        "A user-controllable LLM request can invoke provider-cost generation without a visible request quota before the provider call.",
      recommendation:
        "Check a per-user or per-tenant quota before the LLM call and pair it with token budgets.",
      controlKind: "quota",
      severity: "high",
      confidence: "high",
    });
  }

  const embeddingOrImage = findPack006Line(content, [
    /\b(?:embeddings\.create|openai\.embeddings\.create|createEmbedding|embedMany|embed)\s*\(/,
    /\b(?:images\.generate|openai\.images\.generate|generateImage|imageGeneration)\s*\(/,
  ]);

  if (embeddingOrImage) {
    return makePack006Operation(embeddingOrImage, {
      operation: "embedding or image generation request",
      missingControl: "server-side quota or usage budget before provider call",
      problem:
        "A user-controllable embedding/image generation surface can call a provider without a visible quota or usage budget.",
      recommendation:
        "Reserve quota or credits before invoking the provider and return 429/402 on exhaustion.",
      controlKind: "quota",
      severity: "high",
      confidence: "high",
    });
  }

  const jobOrScan = findPack006Line(content, [
    /\b(?:queue|jobs|taskQueue|scanQueue)\.(?:add|create|enqueue|publish)\s*\(/i,
    /\b(?:createScan|startScan|runScan|startAudit|runAudit|analyzeRepo|analyzeRepository|triggerRepoAnalysis|startImport|runImport)\s*\(/i,
  ]);

  if (jobOrScan) {
    return makePack006Operation(jobOrScan, {
      operation: "resource-intensive job, scan, import, or repository analysis trigger",
      missingControl: "per-user/tenant quota, active-job cap, or concurrency limit before enqueue",
      problem:
        "A request surface can enqueue expensive jobs or scans without a visible per-user/tenant quota or concurrency cap first.",
      recommendation:
        "Check quota and active-job/concurrency limits before enqueueing the job.",
      controlKind: "quota",
      severity: "high",
      confidence: "high",
    });
  }

  const upload = findPack006Line(content, [
    /\b(?:busboy|multer|formidable|file\.arrayBuffer|parseUpload|processUpload|uploadFile)\s*\(/i,
  ]);

  if (upload && /\b(?:file|upload|formData|multipart|arrayBuffer)\b/i.test(content)) {
    return makePack006Operation(upload, {
      operation: "file upload or multipart processing",
      missingControl: "server-side file size/count cap before parsing or processing",
      problem:
        "A file upload surface processes request-controlled files without a visible size/count cap before expensive processing.",
      recommendation:
        "Enforce maximum request size, file size, and file count before parsing, storing, or processing uploads.",
      controlKind: "upload_cap",
      severity: "high",
      confidence: "high",
    });
  }

  const pdfOrArchive = findPack006Line(content, [
    /\b(?:pdfParse|parsePdf|PDFDocument\.load|extractPages|renderPdf)\s*\(/i,
    /\b(?:unzip|extractArchive|admZip|yauzl|decompress|tar\.extract)\s*\(/i,
  ]);

  if (pdfOrArchive) {
    return makePack006Operation(pdfOrArchive, {
      operation: "PDF or archive parsing",
      missingControl: "server-side byte, page, file-count, or expansion cap before parsing",
      problem:
        "A request-controlled PDF/archive can be parsed without visible size/page/file-count caps first.",
      recommendation:
        "Reject oversized PDFs/archives and cap pages, entries, and extracted bytes before parsing.",
      controlKind: "upload_cap",
      severity: "high",
      confidence: "high",
    });
  }

  const search = findPack006Line(content, [
    /\b(?:search|autocomplete|suggest)\s*\(/i,
    /\b(?:searchClient|searchIndex|elastic|meilisearch|algolia)\.(?:search|query)\s*\(/i,
  ]);

  if (
    search &&
    /\b(?:query|q|pageSize|limit|take|offset|cursor|autocomplete|search)\b/i.test(
      content,
    ) &&
    /\b(?:request|req)\.(?:json|formData|url|nextUrl)|\b(?:searchParams|body|input|params|req\.query)\b/i.test(
      content,
    )
  ) {
    return makePack006Operation(search, {
      operation: "public search or autocomplete query",
      missingControl: "server-side query length, page size, and result cap before search",
      problem:
        "A search/autocomplete surface uses request-controlled query or pagination without visible server-side caps.",
      recommendation:
        "Clamp query length, page size, result count, and date/page windows before executing search.",
      controlKind: "result_cap",
      severity: "warning",
      confidence: "medium",
    });
  }

  const exportOrRange = findPack006Line(content, [
    /\b(?:exportReport|generateReport|createExport|exportCsv|exportData|generatePdf|renderReport)\s*\(/i,
    /\b(?:startDate|fromDate|dateRange|pageSize|limit|take)\b.*\b(?:findMany|export|report|search)\s*\(/i,
  ]);

  if (exportOrRange) {
    return makePack006Operation(exportOrRange, {
      operation: "export/report generation or unbounded request range",
      missingControl: "server-side date range, page size, result, or export quota before work",
      problem:
        "An export/report/range surface can process unbounded request-controlled ranges or result sizes.",
      recommendation:
        "Clamp ranges and page sizes and enforce per-user export quotas before generation.",
      controlKind: "date_range",
      severity: "high",
      confidence: "medium",
    });
  }

  const graphql = findPack006Line(content, [
    /\b(?:Mutation|Query)\s*:\s*(?:async\s*)?\(/,
    /\b(?:Mutation|Query)\s*:\s*\{/,
    /\b(?:createYoga|ApolloServer|makeExecutableSchema)\s*\(/,
  ]);

  if (graphql && /\b(?:search|findMany|generateText|queue|sendEmail|resolver)\b/i.test(content)) {
    return makePack006Operation(graphql, {
      operation: "GraphQL resolver with expensive or high-cardinality work",
      missingControl: "GraphQL depth/complexity/rate controls before resolver execution",
      problem:
        "A GraphQL surface exposes expensive resolver work without visible depth, complexity, or rate controls.",
      recommendation:
        "Add GraphQL depth and complexity limits plus a request rate limiter before resolver execution.",
      controlKind: "graphql_complexity",
      severity: "high",
      confidence: "medium",
    });
  }

  const trpc = findPack006Line(content, [
    /\.(?:mutation|query)\s*\(\s*(?:async|\{)/i,
  ]);

  if (trpc && /\b(?:protectedProcedure|publicProcedure|generateText|sendEmail|queue|jobs|search)\b/i.test(content)) {
    return makePack006Operation(trpc, {
      operation: "tRPC procedure with provider-cost or expensive work",
      missingControl: "tRPC middleware quota or rate limit before resolver work",
      problem:
        "A tRPC procedure performs expensive/provider work without a visible rate-limit or quota middleware before the resolver.",
      recommendation:
        "Attach a tRPC rate-limit/quota middleware before the mutation/query resolver.",
      controlKind: "quota",
      severity: "high",
      confidence: "medium",
    });
  }

  const payment = findPack006Line(content, [
    /\bstripe\.(?:checkout\.sessions|paymentIntents|charges|refunds|transfers)\.(?:create|update)\s*\(/i,
    /\b(?:createCheckout|createPayment|refundPayment|createRefund|startCheckout)\s*\(/i,
  ]);

  if (payment) {
    return makePack006Operation(payment, {
      operation: "payment, checkout, refund, or provider-cost action",
      missingControl: "server-side rate limit, abuse check, or idempotency before provider action",
      problem:
        "A request surface can trigger a payment/provider action without visible abuse control or idempotency first.",
      recommendation:
        "Require server-derived payment state plus rate limiting/idempotency before the provider action.",
      controlKind: "payment_idempotency",
      severity: "critical",
      confidence: "high",
    });
  }

  const ambiguous = findPack006Line(content, [
    /\b(?:runExpensiveOperation|callProvider|sendProviderRequest|createProviderCall|wrapperService\.(?:run|execute)|gatewayLimitedAction|externalGatewayAction)\s*\(/i,
  ]);

  if (ambiguous) {
    return makePack006Operation(ambiguous, {
      operation: "possibly expensive provider or gateway-backed operation",
      missingControl: "locally visible server-side limiter or covered gateway route",
      problem:
        "This request surface appears to call an expensive provider or gateway-backed operation, but local rate-limit coverage is not proven.",
      recommendation:
        "Verify gateway or wrapper coverage and add a local pre-call quota/rate-limit fixture if this is user-triggered.",
      controlKind: "rate_limit",
      severity: "info",
      confidence: "low",
    });
  }

  return null;
}

function beforePack006Line(content: string, line: number): string {
  return content
    .split(/\r?\n/)
    .slice(0, Math.max(0, line - 1))
    .join("\n");
}

function scopedBeforePack006Line(content: string, line: number): string {
  const lines = content.split(/\r?\n/);
  const end = Math.max(0, line - 1);
  const beforeLines = lines.slice(0, end);
  let start = 0;

  for (let index = beforeLines.length - 1; index >= 0; index -= 1) {
    if (
      /\bexport\s+(?:async\s+)?function\s+(?:GET|POST|PUT|PATCH|DELETE)\b/.test(
        beforeLines[index] ?? "",
      ) ||
      /\b(?:app|router|fastify)\.(?:get|post|put|patch|delete)\s*\(/i.test(
        beforeLines[index] ?? "",
      ) ||
      /\.(?:mutation|query)\s*\(/i.test(beforeLines[index] ?? "") ||
      /\b(?:async\s+)?(?:login|signup|reset|send|verify|POST|GET)\s*\(/i.test(
        beforeLines[index] ?? "",
      )
    ) {
      start = index;
      while (
        start > 0 &&
        /^\s*(?:@\w+|\.\w+|\s*$)/.test(beforeLines[start - 1] ?? "")
      ) {
        start -= 1;
      }
      break;
    }
  }

  return beforeLines.slice(start).join("\n");
}

function hasPack006UntrustedLimiterKey(before: string): boolean {
  return /(?:rate|limit|quota|throttle|cooldown)[\s\S]{0,220}(?:body|input|parsed|req\.body|requestBody)\.(?:userId|accountId|tenantId|orgId)\b/i.test(
    before,
  ) || /(?:rate|limit|quota|throttle|cooldown)[\s\S]{0,220}(?:headers\.get\s*\(\s*["']x-user-id["']|req\.headers\[['"]x-user-id['"])/i.test(
    before,
  );
}

function hasPack006InMemoryLimiter(file: ClassifiedFile, before: string): boolean {
  return (
    /\bnew\s+Map\s*\(|\bMap<|\bconst\s+\w+\s*=\s*\{\s*\}/.test(before) &&
    /\b(?:rate|limit|attempts?|cooldown|quota|bucket|window)\b/i.test(before) &&
    /(?:^|\/)app\/api\/|(?:^|\/)pages\/api\/|serverless|edge/i.test(
      normalizedAuditPath(file),
    )
  );
}

function hasPack006DecisionVariable(before: string): boolean {
  const decisionMatch =
    /\b(?:const|let)\s+(\w+)\s*=\s*await\s+(?:checkRateLimit|checkIpRateLimit|checkUserRateLimit|rateLimit|rateLimiter\.check|limiter\.check|limiter\.consume|ratelimit\.limit|checkQuota|checkUsageLimit)\s*\(/i.exec(
      before,
    );

  if (!decisionMatch) {
    return false;
  }

  const variableName = decisionMatch[1];
  const decisionRe = new RegExp(
    `if\\s*\\(\\s*(?:!${variableName}|!${variableName}\\.(?:success|allowed)|${variableName}\\.(?:limited|blocked|denied))\\s*\\)`,
    "i",
  );

  return decisionRe.test(before) && /\b(?:return|throw)\b[\s\S]{0,160}\b429\b/i.test(before);
}

function hasDirectThrowingCheckRateLimit(before: string): boolean {
  return /^\s*await\s+checkRateLimit\s*\(/im.test(before);
}

function hasPack006EnforcedRateLimitBefore(
  file: ClassifiedFile,
  scopedBefore: string,
  globalBefore: string,
): boolean {
  if (
    hasPack006UntrustedLimiterKey(scopedBefore) ||
    hasPack006InMemoryLimiter(file, scopedBefore)
  ) {
    return false;
  }

  return (
    PACK006_ENFORCING_RATE_CONTROL_RE.test(scopedBefore) ||
    hasDirectThrowingCheckRateLimit(scopedBefore) ||
    /\b(?:withRateLimit|withQuotaGuard)\s*\(/i.test(scopedBefore) ||
    hasPack006DecisionVariable(scopedBefore) ||
    /\b(?:app|router)\.(?:get|post|put|patch|delete)\s*\([^)]*\b(?:rateLimit|expressRateLimit|limiter|throttle)\b/i.test(
      scopedBefore,
    ) ||
    /\bapp\.use\s*\(\s*(?:expressRateLimit|rateLimit|limiter|throttle)\s*\(/i.test(
      globalBefore,
    ) ||
    /\bfastify\.register\s*\(\s*(?:rateLimit|fastifyRateLimit)\b/i.test(
      globalBefore,
    ) ||
    /\brateLimit\s*:\s*\{/i.test(scopedBefore) ||
    /@(?:UseGuards\s*\(\s*ThrottlerGuard|Throttle)\b/.test(scopedBefore) ||
    /\.(?:use|middleware)\s*\(\s*(?:rateLimit|rateLimitMiddleware|quotaMiddleware|throttleMiddleware)\b/i.test(
      scopedBefore,
    )
  );
}

function hasPack006UploadCapBefore(scopedBefore: string): boolean {
  return (
    /\b(?:MAX_UPLOAD|MAX_FILE|MAX_BYTES|maxFileSize|maxSize|sizeLimit|maxFiles|maxFileCount|maxPages|maxEntries|maxUncompressedBytes)\b/i.test(
      scopedBefore,
    ) ||
    /\bfile\.size\b[\s\S]{0,80}[<>]=?\s*(?:MAX|\d)/i.test(scopedBefore) ||
    /\b(?:content-length|Content-Length)\b[\s\S]{0,120}[<>]=?\s*(?:MAX|\d)/i.test(
      scopedBefore,
    ) ||
    /\b(?:body|buffer|bytes)\.byteLength\b[\s\S]{0,120}[<>]=?\s*(?:MAX|\d)/i.test(
      scopedBefore,
    ) ||
    /\b(?:pageCount|pages\.length|entries\.length|files\.length)\b[\s\S]{0,80}[<>]=?\s*(?:MAX|\d)/i.test(
      scopedBefore,
    )
  );
}

function hasPack006ResultCapBefore(scopedBefore: string): boolean {
  return (
    /\bMath\.min\s*\([^)]*(?:pageSize|limit|take|first|count)[^)]*,\s*\d+/i.test(
      scopedBefore,
    ) ||
    /\b(?:pageSize|limit|take|first|count)\b[\s\S]{0,80}\.max\s*\(\s*\d+\s*\)/i.test(
      scopedBefore,
    ) ||
    /\b(?:query|q)\.length\b[\s\S]{0,80}[<>]=?\s*\d+/i.test(scopedBefore) ||
    /\b(?:MAX_PAGE_SIZE|MAX_RESULTS|MAX_QUERY_LENGTH)\b/i.test(scopedBefore)
  );
}

function hasPack006DateRangeCapBefore(scopedBefore: string): boolean {
  return (
    hasPack006ResultCapBefore(scopedBefore) ||
    /\b(?:daysBetween|dateRangeDays|differenceInDays)\s*\([^)]*\)[\s\S]{0,120}[<>]=?\s*\d+/i.test(
      scopedBefore,
    ) ||
    /\b(?:MAX_EXPORT_DAYS|MAX_DATE_RANGE|EXPORT_QUOTA|exportQuota)\b/i.test(
      scopedBefore,
    )
  );
}

function hasPack006WebhookProtectionBefore(scopedBefore: string): boolean {
  const hasSignature =
    /\b(?:verifyWebhookSignature|constructEvent|verifySignature|verifyProviderSignature|verifyHmac|svix\.verify|stripe\.webhooks\.constructEvent)\s*\(/i.test(
      scopedBefore,
    ) ||
    /\b(?:WEBHOOK_SECRET|SIGNATURE_HEADER|x-signature|stripe-signature)\b/i.test(
      scopedBefore,
    );
  const hasDedupe =
    /\b(?:idempotency|dedupe|deduplicate|eventId|event\.id|processedEvents|alreadyProcessed|findUnique|upsert)\b/i.test(
      scopedBefore,
    );

  return hasSignature && hasDedupe;
}

function hasPack006PaymentProtectionBefore(scopedBefore: string): boolean {
  return (
    hasPack006EnforcedRateLimitBefore(
      { ...({} as ClassifiedFile), path: "src/app/api/payment/route.ts", content: scopedBefore, roles: [FileRole.API_ROUTE] },
      scopedBefore,
      scopedBefore,
    ) ||
    /\b(?:requireIdempotencyKey|idempotencyKey|idempotency|verifyPaymentAllowed|allowedToPay|paymentLimit|checkoutLimit|fraud|abuse)\b/i.test(
      scopedBefore,
    )
  );
}

function hasPack006GraphqlControls(content: string): boolean {
  return (
    /\bvalidationRules\s*:\s*\[[\s\S]{0,240}\b(?:depthLimit|createComplexityLimitRule|queryComplexity|graphqlRateLimit)\s*\(/i.test(
      content,
    ) ||
    /\b(?:depthLimit|createComplexityLimitRule|queryComplexity|graphqlRateLimit|rateLimitDirective)\s*\(/i.test(
      content,
    )
  );
}

function hasPack006CoveringMiddleware(
  file: ClassifiedFile,
  projectFiles: ClassifiedFile[] | undefined,
): boolean {
  if (!projectFiles || projectFiles.length === 0) {
    return false;
  }

  const routePath = routePathForPack006(file);

  if (!routePath) {
    return false;
  }

  return projectFiles.some((candidate) => {
    if (
      !candidate.roles.includes(FileRole.MIDDLEWARE) &&
      !/\/(?:middleware|proxy)\.[tj]s$/i.test(normalizedAuditPath(candidate))
    ) {
      return false;
    }

    if (!PACK006_RATE_CONTROL_CALL_RE.test(candidate.content)) {
      return false;
    }

    if (!/\b(?:return|NextResponse|Response|429)\b/i.test(candidate.content)) {
      return false;
    }

    return middlewareMatcherCoversPack006Route(candidate.content, routePath);
  });
}

function routePathForPack006(file: ClassifiedFile): string | null {
  const normalizedPath = normalizedAuditPath(file);
  const appApi = /(?:^|\/)app\/api\/(.+?)\/route\.[tj]sx?$/.exec(normalizedPath);

  if (appApi) {
    return `/api/${appApi[1]}`;
  }

  const pagesApi = /(?:^|\/)pages\/api\/(.+?)\.[tj]sx?$/.exec(normalizedPath);

  if (pagesApi) {
    return `/api/${pagesApi[1]}`;
  }

  const apiSegment = /(?:^|\/)api\/(.+?)\.[tj]sx?$/.exec(normalizedPath);

  if (apiSegment) {
    return `/api/${apiSegment[1]}`;
  }

  return null;
}

function middlewareMatcherCoversPack006Route(
  middlewareContent: string,
  routePath: string,
): boolean {
  const matcherIndex = middlewareContent.search(/\bmatcher\s*:/);

  if (matcherIndex < 0) {
    return true;
  }

  const matcherSection = middlewareContent.slice(matcherIndex, matcherIndex + 600);
  const matcherStrings = [...matcherSection.matchAll(/["'`]([^"'`]+)["'`]/g)].map(
    (match) => match[1],
  );

  return matcherStrings.some((matcher) => {
    if (matcher === routePath || matcher === "/:path*" || matcher === "/(.*)") {
      return true;
    }

    if (matcher.endsWith("/:path*")) {
      const prefix = matcher.slice(0, -"/:path*".length);

      return routePath === prefix || routePath.startsWith(`${prefix}/`);
    }

    if (matcher.endsWith("/(.*)")) {
      const prefix = matcher.slice(0, -"/(.*)".length);

      return routePath === prefix || routePath.startsWith(`${prefix}/`);
    }

    return false;
  });
}

function hasPack006ValidProtection(
  file: ClassifiedFile,
  projectFiles: ClassifiedFile[] | undefined,
  operation: Pack006Operation,
): boolean {
  const scopedBefore = scopedBeforePack006Line(file.content, operation.line);
  const globalBefore = beforePack006Line(file.content, operation.line);

  switch (operation.controlKind) {
    case "upload_cap":
      return hasPack006UploadCapBefore(scopedBefore);
    case "result_cap":
      return (
        hasPack006ResultCapBefore(scopedBefore) ||
        hasPack006EnforcedRateLimitBefore(file, scopedBefore, globalBefore) ||
        hasPack006CoveringMiddleware(file, projectFiles)
      );
    case "date_range":
      return (
        hasPack006DateRangeCapBefore(scopedBefore) ||
        hasPack006EnforcedRateLimitBefore(file, scopedBefore, globalBefore)
      );
    case "webhook_dedupe":
      return hasPack006WebhookProtectionBefore(scopedBefore);
    case "payment_idempotency":
      return hasPack006PaymentProtectionBefore(scopedBefore);
    case "graphql_complexity":
      return (
        hasPack006GraphqlControls(file.content) ||
        hasPack006EnforcedRateLimitBefore(file, scopedBefore, globalBefore)
      );
    case "quota":
      return (
        hasPack006EnforcedRateLimitBefore(file, scopedBefore, globalBefore) ||
        hasPack006CoveringMiddleware(file, projectFiles) ||
        /\b(?:activeJob|activeJobs|concurrency|quota|credits|usageBudget|tokenBudget|dailyLimit|tenantBudget|organizationQuota)\b[\s\S]{0,160}\b(?:return|throw|429|reserve|consume|decrement|limit)\b/i.test(
          scopedBefore,
        )
      );
    case "rate_limit":
      if (
        hasPack006InMemoryLimiter(
          file,
          `${globalBefore}\n${scopedBefore}`,
        )
      ) {
        return false;
      }

      return (
        hasPack006EnforcedRateLimitBefore(file, scopedBefore, globalBefore) ||
        hasPack006CoveringMiddleware(file, projectFiles) ||
        /\b(?:attempts?|maxAttempts|lockout|lockedUntil|cooldown)\b[\s\S]{0,160}\b(?:return|throw|429|increment|consume|lock)\b/i.test(
          scopedBefore,
        )
      );
    default:
      return false;
  }
}

function inferPack006SurfaceType(file: ClassifiedFile): string {
  const content = file.content;
  const normalizedPath = normalizedAuditPath(file);

  if (PACK006_WEBHOOK_PATH_RE.test(normalizedPath)) return "webhook";
  if (file.roles.includes(FileRole.SERVER_ACTION)) return "server_action";
  if (/\b(?:app|router)\.(?:get|post|put|patch|delete)\s*\(/i.test(content)) {
    return "express";
  }
  if (/\bfastify\.(?:get|post|put|patch|delete)\s*\(/i.test(content)) {
    return "fastify";
  }
  if (/\b@Post\s*\(|\b@Throttle\b|\b@UseGuards\b/.test(content)) return "nest";
  if (/\b(?:Mutation|Query)\s*:\s*(?:async\s*)?\(|\bGraphQL\b/.test(content)) {
    return "graphql";
  }
  if (/\.(?:mutation|query)\s*\(/i.test(content)) return "trpc";
  if (file.roles.includes(FileRole.API_ROUTE)) return "api_route";

  return "request_surface";
}

function inferPack006Surface(file: ClassifiedFile): string {
  const routePath = routePathForPack006(file);

  if (routePath) {
    return routePath;
  }

  const routeMatch =
    /\b(?:app|router|fastify)\.(get|post|put|patch|delete)\s*\(\s*["'`]([^"'`]+)["'`]/i.exec(
      file.content,
    );

  if (routeMatch) {
    return `${routeMatch[1].toUpperCase()} ${routeMatch[2]}`;
  }

  return file.path;
}

function buildPack006Evidence(
  file: ClassifiedFile,
  operation: Pack006Operation,
): string {
  const surface = inferPack006Surface(file);
  const surfaceType = inferPack006SurfaceType(file);
  const executableLine = operation.lineText.replace(/\s+/g, " ").trim().slice(0, 220);

  return [
    P12_EXTERNAL_RULE_ID,
    `surface=${surface}`,
    `surfaceType=${surfaceType}`,
    `operation=${operation.operation}`,
    `missingControl=${operation.missingControl}`,
    `problem=${operation.problem}`,
    `evidence=Executable operation line ${operation.line}: ${executableLine}`,
    `recommendation=${operation.recommendation}`,
  ].join("\n");
}

function withPack006ContractEvidence(
  file: ClassifiedFile,
  findings: AuditV2DetectionResult[],
): AuditV2DetectionResult[] {
  return findings.map((finding) => {
    if ((finding.evidence ?? "").includes(P12_EXTERNAL_RULE_ID)) {
      return finding;
    }

    const operation: Pack006Operation = {
      operation: "expensive or abuse-prone provider action",
      missingControl:
        "server-side rate limit, quota, idempotency, or abuse control before the operation",
      problem:
        "A user-controllable request surface can trigger an expensive, abuse-prone, or provider-cost operation before visible server-side throttling.",
      recommendation:
        "Move rate limiting, quota, idempotency, or abuse checks before the expensive operation and key them to a trusted server-side principal.",
      line: finding.line,
      lineText:
        file.content.split(/\r?\n/)[Math.max(0, finding.line - 1)] ??
        "expensive operation",
      controlKind: "rate_limit",
      severity: finding.severity ?? "high",
      confidence: finding.confidence,
    };

    return {
      ...finding,
      evidence: [finding.evidence, buildPack006Evidence(file, operation)]
        .filter(Boolean)
        .join("\n"),
    };
  });
}

function detectPack006MissingControls(
  file: ClassifiedFile,
  projectFiles?: ClassifiedFile[],
  deepContext?: AuditV2DeepAnalysisContext,
): AuditV2DetectionResult[] {
  if (!hasPack006RequestSurface(file)) {
    return [];
  }

  if (isCronOrScheduledFile(file) || isInternalServiceHelper(file)) {
    return [];
  }

  const operation = findPack006Operation(file);

  if (!operation) {
    return [];
  }

  if (hasPack006ValidProtection(file, projectFiles, operation)) {
    return [];
  }

  const callerAssessment = assessPack006ObservedServerActionCallers(
    file,
    operation,
    deepContext,
  );

  if (callerAssessment === ALL_CALLERS_PROTECTED_ID) {
    return [];
  }

  return [
    {
      status:
        operation.confidence === "low" ||
        callerAssessment === NO_CALLERS_ID
          ? "low_confidence"
          : "found",
      patternId: "P12-V2",
      line: operation.line,
      severity:
        callerAssessment === NO_CALLERS_ID ? "warning" : operation.severity,
      confidence:
        callerAssessment === NO_CALLERS_ID ? "medium" : operation.confidence,
      evidence: buildPack006Evidence(file, operation),
    },
  ];
}

function assessPack006ObservedServerActionCallers(
  file: ClassifiedFile,
  operation: Pack006Operation,
  deepContext?: AuditV2DeepAnalysisContext,
): P12CallerAssessment["status"] | null {
  if (!file.roles.includes(FileRole.SERVER_ACTION)) {
    return null;
  }

  const sourceFile = getP12SourceFile(file, deepContext);
  const executableCall = sourceFile
    ? getP12ExecutableCallAtOrNearLine(sourceFile, operation.line)
    : null;

  return assessP12ObservedCallers({
    file,
    sourceFile,
    executableCall,
    deepContext,
  }).status;
}
