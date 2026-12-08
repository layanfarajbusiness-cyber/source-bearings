import { Node, SyntaxKind, type SourceFile } from "ts-morph";
import {
  createCandidateCheck,
  decideAuditCandidate,
  isConfirmedCandidate,
  type AuditCandidateSourceType,
  type AuditDetectionCandidate,
} from "../candidates/candidate-verification";
import { createAstProjectFromFiles, getSourceFile } from "../ast/ast-project";
import { FileRole, type ClassifiedFile } from "../types/file-role";
import { analyzeTaint } from "../flow/taint-tracker";
import type { TaintFlow } from "../flow/taint";
import type {
  AuditV2DetectionResult,
  AuditV2PatternDetector,
} from "./detector-contract";
import type { AuditV2DeepAnalysisContext } from "../deep-analysis/deep-analysis-context";
import {
  buildSecurityContext,
  hasSensitiveData,
  hasSink,
} from "../security-context/security-context";
import {
  hasRiskyResolvedBillingHelper,
  resolveCalledHelperContexts,
} from "../security-context/helper-context";

const TEXT_FALLBACK_ID = "text_fallback";
const UNVERIFIED_TEXT = "unverified";
const VERIFIED_TEXT = "verified";
const THRESHOLD_12 = 12;
const THRESHOLD_177 = 177;
const THRESHOLD_180 = 180;

const CLIENT_TRUSTED_ACCESS_SIGNALS = [
  "body.plan",
  "body.role",
  "body.isPro",
  "body.isAdmin",
  "body.subscription",
  "body.tier",
  "req.body.plan",
  "req.body.role",
  "req.body.isPro",
  "req.body.isAdmin",
  "params.tier",
  "params.plan",
  "searchParams.get('role')",
  'searchParams.get("role")',
  "searchParams.get('plan')",
  'searchParams.get("plan")',
  "formData.get('isAdmin')",
  'formData.get("isAdmin")',
  "formData.get('role')",
  'formData.get("role")',
  "formData.get('plan')",
  'formData.get("plan")',
  "formData.get('priceId')",
  'formData.get("priceId")',
];

const ACCESS_DECISION_SIGNALS = [
  "=== 'admin'",
  '=== "admin"',
  "=== 'pro'",
  '=== "pro"',
  "=== 'premium'",
  '=== "premium"',
  "=== 'active'",
  '=== "active"',
  "if (",
  "if(",
  "canAccess",
  "hasAccess",
  "allowAccess",
  "isAllowed",
  "isAdmin",
  "isPro",
];

const TRUSTED_SERVER_ROLE_PATTERNS = [
  /\bsession\.user\.role\b/,
  /\bsession\.user\.plan\b/,
  /\buser\.role\b/,
  /\buser\.plan\b/,
  /\buser\.publicMetadata\.role\b/,
  /\buser\.publicMetadata\.plan\b/,
  /\buser\.privateMetadata\.role\b/,
  /\buser\.privateMetadata\.plan\b/,
  /\bpublicMetadata\.role\b/,
  /\bpublicMetadata\.plan\b/,
  /\bprivateMetadata\.role\b/,
  /\bprivateMetadata\.plan\b/,
  /\bdb\.[a-zA-Z0-9_$]+\.findUnique\s*\([^)]*(role|plan|tier|subscription)/s,
  /\bdb\.[a-zA-Z0-9_$]+\.findFirst\s*\([^)]*(role|plan|tier|subscription)/s,
  /\bgetUserRole\s*\(/,
  /\bgetUserPlan\s*\(/,
  /\bgetSubscription\s*\(/,
  /\brequireAdmin\s*\(/,
  /\brequireRole\s*\(/,
  /\brequirePermission\s*\(/,
  /\brequirePermissions\s*\(/,
  /\bassertPermission\s*\(/,
  /\bcanGrantRole\s*\(/,
  /\bassertCanGrantRole\s*\(/,
  /\bensureRoleHierarchy\s*\(/,
  /\benforceRoleHierarchy\s*\(/,
  /\bblockSelfPromotion\s*\(/,
  /\bpreventSelfPromotion\s*\(/,
  /\brequireMembership\s*\(/,
  /\bverifyMembership\s*\(/,
  /\bcheckMembership\s*\(/,
];

function isRelevantRole(file: ClassifiedFile): boolean {
  return (
    file.roles.includes(FileRole.API_ROUTE) ||
    file.roles.includes(FileRole.SERVER_ACTION) ||
    file.roles.includes(FileRole.SERVICE) ||
    file.roles.includes(FileRole.MIDDLEWARE) ||
    file.roles.includes(FileRole.PAGE)
  );
}

function hasAny(content: string, signals: readonly string[]): boolean {
  return signals.some((signal) => content.includes(signal));
}

function hasFastSignal(content: string): boolean {
  return (
    hasAny(content, CLIENT_TRUSTED_ACCESS_SIGNALS) &&
    hasAny(content, ACCESS_DECISION_SIGNALS)
  );
}

function findRiskLine(content: string): number {
  const lines = content.split(/\r?\n/);

  const index = lines.findIndex((line) =>
    CLIENT_TRUSTED_ACCESS_SIGNALS.some((signal) => line.includes(signal)),
  );

  return index >= 0 ? index + 1 : 1;
}

function inferFastConfidence(content: string): "high" | "medium" {
  const directConditional = content.split(/\r?\n/).some((line) => {
    return (
      CLIENT_TRUSTED_ACCESS_SIGNALS.some((signal) => line.includes(signal)) &&
      ACCESS_DECISION_SIGNALS.some((signal) => line.includes(signal))
    );
  });

  return directConditional ? "high" : "medium";
}

function isClientTrustedRoleFlow(flow: TaintFlow): boolean {
  return (
    flow.riskKind === "client_trusted_role" &&
    (flow.sink.kind === "admin_decision" ||
      flow.sink.kind === "role_or_plan_decision")
  );
}

function hasTrustedServerRoleSourceNearSink(
  sourceFile: SourceFile,
  flow: TaintFlow,
): boolean {
  const lines = sourceFile.getFullText().split(/\r?\n/);
  const start = Math.max(0, flow.sink.line - THRESHOLD_12);
  const end = Math.min(lines.length, flow.sink.line + 4);
  const nearbyText = lines.slice(start, end).join("\n");

  return TRUSTED_SERVER_ROLE_PATTERNS.some((pattern) =>
    pattern.test(nearbyText),
  );
}

function buildClientTrustedRoleEvidence(flow: TaintFlow): string {
  const sourceText = compact(flow.source.text);
  const sinkText = compact(flow.sink.text);

  const propagationLines =
    flow.propagations.length === 0
      ? "No intermediate assignment was needed; the client-controlled value is used directly."
      : flow.propagations
          .map(
            (propagation) =>
              `Flow line ${propagation.line}: ${compact(propagation.text)}`,
          )
          .join("\n");

  return [
    "AST/taint evidence:",
    `Source line ${flow.source.line}: ${sourceText}`,
    propagationLines,
    `Sink line ${flow.sink.line}: ${sinkText}`,
  ].join("\n");
}

function compact(text: string): string {
  const value = text.replace(/\s+/g, " ").trim();

  if (value.length <= THRESHOLD_180) {
    return value;
  }

  return `${value.slice(0, THRESHOLD_177)}...`;
}

function detectWithAstTaint(
  file: ClassifiedFile,
  deepContext: AuditV2DeepAnalysisContext,
): AuditV2DetectionResult[] {
  const sourceFile = deepContext.getSourceFileForPath(file.path);

  if (!sourceFile) return [];

  const taintResult = analyzeTaint(sourceFile, {
    filePath: file.path,
  });

  return taintResult.flows
    .filter(isClientTrustedRoleFlow)
    .filter((flow) => !hasTrustedServerRoleSourceNearSink(sourceFile, flow))
    .map((flow) => ({
      status: "found" as const,
      patternId: "P10-V2" as const,
      line: flow.sink.line,
      confidence: flow.confidence,
      evidence: buildClientTrustedRoleEvidence(flow),
    }));
}

function hasDirectClientInputSource(content: string): boolean {
  return (
    /\b(?:req|request)\.json\s*\(/i.test(content) ||
    /\b(?:req|request)\.body\b/i.test(content) ||
    /\b(?:req|request)\.formData\s*\(/i.test(content) ||
    /\bformData\.get\s*\(/i.test(content) ||
    /\bsearchParams\.get\s*\(/i.test(content) ||
    /\bparams\.(?:role|plan|tier|subscription|userId|accountId|customerId|priceId|amount)\b/i.test(
      content,
    )
  );
}

function hasClientTrustedPrivilegeWrite(
  file: ClassifiedFile,
  content: string,
): boolean {
  const isServiceOrPage =
    file.roles.includes(FileRole.SERVICE) || file.roles.includes(FileRole.PAGE);

  if (isServiceOrPage && !hasDirectClientInputSource(content)) {
    return false;
  }

  const sensitiveFields =
    "role|plan|tier|subscription|isAdmin|isPro|permissions|userId|user_id|accountId|account_id|companyId|company_id|customerId|customer_id|amount|price|priceId|price_id|quota|credits|seatCount|seats|entitlement|entitlements";

  const clientField = new RegExp(
    `\\b(body|input|parsed)\\s*\\.\\s*(?:${sensitiveFields})\\b`,
    "i",
  );

  const formOrQueryField = new RegExp(
    `\\b(?:formData|searchParams)\\.get\\s*\\(\\s*["'](?:${sensitiveFields})["']\\s*\\)`,
    "i",
  );

  const destructuredClientAlias = new RegExp(
    `\\{[^}]*\\b(?:${sensitiveFields})\\b[^}]*\\}\\s*=\\s*[A-Za-z_$][\\w$]*\\.parse\\s*\\(\\s*(?:body|input|parsed)\\s*\\)`,
    "i",
  );

  if (
    !clientField.test(content) &&
    !formOrQueryField.test(content) &&
    !destructuredClientAlias.test(content)
  ) {
    return false;
  }

  const privilegedObjectWrite = new RegExp(
    `\\b(data|set)\\s*:\\s*\\{[\\s\\S]{0,700}\\b(?:${sensitiveFields})\\s*:\\s*(?:body|input|parsed)\\s*\\.\\s*(?:${sensitiveFields})\\b`,
    "i",
  );

  const directWrapperWrite = new RegExp(
    `\\b(?:createRecord|updateRecord|upsertRecord|insertRecord)\\s*\\([\\s\\S]{0,900}\\b(?:${sensitiveFields})\\s*:\\s*(?:body|input|parsed)\\s*\\.\\s*(?:${sensitiveFields})\\b`,
    "i",
  );

  const destructuredAliasWrite = new RegExp(
    `\\{[^}]*\\b(?:${sensitiveFields})\\b[^}]*\\}\\s*=\\s*[A-Za-z_$][\\w$]*\\.parse\\s*\\(\\s*(?:body|input|parsed)\\s*\\)[\\s\\S]{0,1000}\\b(?:data|set)?\\s*:?\\s*\\{[\\s\\S]{0,700}\\b(?:${sensitiveFields})\\s*:\\s*(?:${sensitiveFields})\\b`,
    "i",
  );

  const privilegedAliasWriteObject = new RegExp(
    `(?:\\.values\\s*\\(|\\bdata\\s*:|\\bset\\s*:)\\s*\\{[\\s\\S]{0,700}\\b(?:${sensitiveFields})\\s*:\\s*(?:${sensitiveFields})\\b`,
    "i",
  );

  const billingTableWrite =
    /\b(?:createRecord|updateRecord|upsertRecord|insertRecord)\s*\(\s*["'`](?:checkout_sessions|subscriptions|billing|invoices|payments|customers|accounts|plans)["'`]/i.test(
      content,
    );

  const hasPrivilegedWriteSink =
    /\.(insert|update|updateMany|upsert|create|createMany|values)\s*\(/i.test(
      content,
    ) ||
    /\bprisma\.[a-zA-Z0-9_$]+\.(update|updateMany|upsert|create|createMany)\s*\(/i.test(
      content,
    ) ||
    /\bdb\.[a-zA-Z0-9_$]+\.(insert|update|updateMany|upsert|create|createMany)\s*\(/i.test(
      content,
    ) ||
    /\b(?:createRecord|updateRecord|upsertRecord|insertRecord)\s*\(/i.test(
      content,
    );

  return (
    (privilegedObjectWrite.test(content) && hasPrivilegedWriteSink) ||
    (destructuredAliasWrite.test(content) && hasPrivilegedWriteSink) ||
    (destructuredClientAlias.test(content) &&
      privilegedAliasWriteObject.test(content) &&
      hasPrivilegedWriteSink) ||
    directWrapperWrite.test(content) ||
    (billingTableWrite && clientField.test(content))
  );
}

function findClientTrustedPrivilegeWriteLine(content: string): number {
  const lines = content.split(/\r?\n/);

  const index = lines.findIndex((line) =>
    /\b(role|plan|tier|subscription|isAdmin|isPro|permissions|userId|user_id|accountId|account_id|companyId|company_id|customerId|customer_id|amount|price|priceId|price_id|quota|credits|seatCount|seats|entitlement|entitlements)\s*:\s*(?:(body|input|parsed)\s*\.\s*)?(role|plan|tier|subscription|isAdmin|isPro|permissions|userId|user_id|accountId|account_id|companyId|company_id|customerId|customer_id|amount|price|priceId|price_id|quota|credits|seatCount|seats|entitlement|entitlements)\b/i.test(
      line,
    ),
  );

  if (index >= 0) return index + 1;

  const fallback = lines.findIndex((line) =>
    /\.(update|updateMany|upsert|create|createMany)\s*\(|\b(createRecord|updateRecord|upsertRecord|insertRecord)\s*\(/i.test(
      line,
    ),
  );

  return fallback >= 0 ? fallback + 1 : 1;
}

function buildBillingHelperContextEvidence(
  file: ClassifiedFile,
  deepContext?: AuditV2DeepAnalysisContext,
): string {
  const helpers = resolveCalledHelperContexts(file, deepContext).filter(
    (helper) => helper.kind === "billing_action" && helper.strength === "risky",
  );

  if (helpers.length === 0) {
    return "";
  }

  const lines = [
    "Billing helper context: risky imported billing/payment helper was resolved.",
  ];

  for (const helper of helpers) {
    lines.push(
      `Helper: ${helper.helperName} (${helper.sourceFilePath ?? "local/unknown source"}).`,
    );

    if (helper.evidence.length > 0) {
      lines.push(`Helper evidence: ${helper.evidence.join(" | ")}`);
    }
  }

  return lines.join("\\n");
}

function hasClientControlledEntitlementInput(content: string): boolean {
  const directClientField =
    /\b(body|input|parsed)\s*\.\s*(role|plan|tier|subscription|isAdmin|isPro|permissions|amount|price|priceId|price_id|userId|user_id|accountId|account_id|companyId|company_id|customerId|customer_id|quota|credits|seatCount|seats|entitlement|entitlements)\b/i;

  const queryOrFormField =
    /\b(searchParams|formData)\.get\s*\(\s*["'`](role|plan|tier|subscription|isAdmin|isPro|priceId|userId|companyId|customerId|entitlement)["'`]\s*\)/i;

  const objectLiteralMapping =
    /\b(role|plan|tier|subscription|isAdmin|isPro|permissions|amount|price|priceId|price_id|userId|user_id|accountId|account_id|companyId|company_id|customerId|customer_id|quota|credits|seatCount|seats|entitlement|entitlements)\s*:\s*(body|input|parsed)\s*\.\s*(role|plan|tier|subscription|isAdmin|isPro|permissions|amount|price|priceId|price_id|userId|user_id|accountId|account_id|companyId|company_id|customerId|customer_id|quota|credits|seatCount|seats|entitlement|entitlements)\b/i;

  const destructuredClientEntitlement =
    /\{[^}]*\b(role|plan|tier|permissions|companyId|company_id|tenantId|tenant_id|organizationId|organization_id|entitlement|entitlements|priceId|price_id)\b[^}]*\}\s*=\s*[A-Za-z_$][\w$]*\.parse\s*\(\s*(?:body|input|parsed)\s*\)/i;

  return (
    directClientField.test(content) ||
    queryOrFormField.test(content) ||
    objectLiteralMapping.test(content) ||
    destructuredClientEntitlement.test(content)
  );
}

function findBillingHelperRiskLine(content: string): number {
  const lines = content.split(/\r?\n/);

  const index = lines.findIndex(
    (line) =>
      /\b[A-Za-z_$][A-Za-z0-9_$]*\s*\(/.test(line) &&
      /\b(body|input|parsed)\s*\./i.test(line),
  );

  return index >= 0 ? index + 1 : 1;
}

function isServerActionFile(file: ClassifiedFile): boolean {
  return (
    file.roles.includes(FileRole.SERVER_ACTION) ||
    /["']use server["']/.test(file.content)
  );
}

function hasClientControlledServerActionCheckoutInput(
  file: ClassifiedFile,
): boolean {
  if (!isServerActionFile(file)) {
    return false;
  }

  const content = file.content;

  const acceptsSerializedPrice =
    /\b(?:async\s+)?function\s+[A-Za-z_$][\w$]*\s*\(\s*\{[^}]*\bprice\b[^}]*\}/s.test(
      content,
    ) ||
    /\b(?:async\s+)?function\s+[A-Za-z_$][\w$]*\s*\([^)]*\bprice\s*:\s*Price\b/s.test(
      content,
    ) ||
    /\b(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=\s*(?:async\s*)?\(\s*\{[^}]*\bprice\b[^}]*\}/s.test(
      content,
    );

  if (!acceptsSerializedPrice) {
    return false;
  }

  return (
    /\bstripe\.checkout\.sessions\.create\s*\([\s\S]{0,900}\bline_items\s*:\s*\[[\s\S]{0,240}\bprice\s*:\s*price\.(?:id|priceId)\b/i.test(
      content,
    ) ||
    /\bstripe\.checkout\.sessions\.create\s*\([\s\S]{0,900}\bmode\s*:\s*price\.(?:type|recurring|interval)\b/i.test(
      content,
    )
  );
}

function findServerActionCheckoutInputLine(content: string): number {
  return firstPositiveLine(content, [
    /\bline_items\b/,
    /\bprice\s*:\s*price\.(?:id|priceId)\b/i,
    /\bstripe\.checkout\.sessions\.create\s*\(/,
  ]);
}

function firstPositiveLine(content: string, patterns: RegExp[]): number {
  const lines = content.split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";

    if (patterns.some((pattern) => pattern.test(line))) {
      return index + 1;
    }
  }

  return 1;
}

function buildClientTrustedEntitlementEvidence(
  file: ClassifiedFile,
  baseEvidence: string,
  deepContext?: AuditV2DeepAnalysisContext,
): string {
  const context = buildSecurityContext(file, deepContext);
  const lines = [baseEvidence];

  const helperEvidence = buildBillingHelperContextEvidence(file, deepContext);

  if (helperEvidence) {
    lines.push(helperEvidence);
  }

  if (context.authorization.usesClientControlledEntitlement) {
    lines.push(
      `Client-controlled entitlement fields: ${context.authorization.clientControlledEntitlementFields.join(", ")}.`,
    );
  }

  if (context.authorization.hasTrustedEntitlementSource) {
    lines.push("Trusted entitlement source detected.");
  } else {
    lines.push("Trusted entitlement source: none detected.");
  }

  const sensitiveKinds = context.dataSensitivity.kinds;
  lines.push(
    `Sensitive data detected: ${sensitiveKinds.length > 0 ? sensitiveKinds.join(", ") : "none detected"}.`,
  );

  const sinks: string[] = [];
  if (hasSink(context, "database_write")) sinks.push("database write");
  if (hasSink(context, "payment_action")) sinks.push("payment action");
  if (hasSink(context, "database_read")) sinks.push("database read");

  lines.push(
    `Sensitive operation detected: ${sinks.length > 0 ? sinks.join(", ") : "none detected"}.`,
  );

  if (
    hasSensitiveData(context, "billing") ||
    hasSensitiveData(context, "payments")
  ) {
    lines.push(
      "Fix direction: derive user identity from the authenticated session and derive plan, price, amount, and entitlement from server-side configuration or database records.",
    );
  } else {
    lines.push(
      "Fix direction: read roles, plans, permissions, and entitlements from a trusted server-side source, not from request input.",
    );
  }

  return lines.join("\\n");
}

function detectWithFastSignals(
  file: ClassifiedFile,
  deepContext?: AuditV2DeepAnalysisContext,
): AuditV2DetectionResult[] {
  if (
    TRUSTED_SERVER_ROLE_PATTERNS.some((pattern) => pattern.test(file.content))
  ) {
    return [];
  }

  if (
    deepContext &&
    hasRiskyResolvedBillingHelper(file, deepContext) &&
    hasClientControlledEntitlementInput(file.content)
  ) {
    return [
      {
        status: "found",
        patternId: "P10-V2",
        line: findBillingHelperRiskLine(file.content),
        confidence: "high",
        evidence: buildClientTrustedEntitlementEvidence(
          file,
          "Client-controlled billing or entitlement input is passed into an imported billing/payment helper.",
          deepContext,
        ),
      },
    ];
  }

  if (
    deepContext &&
    collectP10RiskyAccessBindingHelperNames(file, deepContext).size > 0 &&
    hasClientControlledEntitlementInput(file.content)
  ) {
    return [
      {
        status: "found",
        patternId: "P10-V2",
        line: findBillingHelperRiskLine(file.content),
        confidence: "high",
        evidence: buildClientTrustedEntitlementEvidence(
          file,
          "Client-controlled role, company, or entitlement input crosses a tenant/user binding service boundary.",
          deepContext,
        ),
      },
    ];
  }

  if (hasClientControlledServerActionCheckoutInput(file)) {
    return [
      {
        status: "found",
        patternId: "P10-V2",
        line: findServerActionCheckoutInputLine(file.content),
        confidence: "high",
        evidence: buildClientTrustedEntitlementEvidence(
          file,
          "Server action accepts serialized billing price input and uses it directly in a Stripe checkout session.",
          deepContext,
        ),
      },
    ];
  }

  if (hasClientTrustedPrivilegeWrite(file, file.content)) {
    return [
      {
        status: "found",
        patternId: "P10-V2",
        line: findClientTrustedPrivilegeWriteLine(file.content),
        confidence: "high",
        evidence: buildClientTrustedEntitlementEvidence(
          file,
          "Client-controlled role, plan, billing, account, or entitlement field appears to be written into a privileged or billing-sensitive field.",
          deepContext,
        ),
      },
    ];
  }

  if (!hasFastSignal(file.content)) return [];

  return [
    {
      status: "found",
      patternId: "P10-V2",
      line: findRiskLine(file.content),
      confidence: inferFastConfidence(file.content),
      evidence: buildClientTrustedEntitlementEvidence(
        file,
        "Client-controlled role, plan, subscription, or tier appears to be used for an access decision",
      ),
    },
  ];
}

const P10_CLIENT_ENTITLEMENT_ACCESS_RE =
  /^(?:body|input|parsed|req\.body|request\.body|params|ctx\.params|context\.params)(?:(?:\?|)\.[A-Za-z_$][\w$]*)*(?:\?|)\.(?:role|plan|tier|subscription|isAdmin|isPro|permissions|amount|price|priceId|price_id|userId|user_id|accountId|account_id|companyId|company_id|customerId|customer_id|quota|credits|seatCount|seats|entitlement|entitlements)$/i;

const P10_QUERY_ENTITLEMENT_FIELDS = new Set([
  "role",
  "plan",
  "tier",
  "subscription",
  "isAdmin",
  "isPro",
  "permissions",
  "amount",
  "price",
  "priceId",
  "userId",
  "accountId",
  "companyId",
  "customerId",
  "entitlement",
]);

const P10_PRIVILEGED_FIELD_RE =
  /^(?:role|plan|tier|subscription|isAdmin|isPro|permissions|amount|price|priceId|price_id|userId|user_id|accountId|account_id|companyId|company_id|customerId|customer_id|quota|credits|seatCount|seats|entitlement|entitlements)$/i;

const P10_PRIVILEGED_SINK_RE =
  /(?:^|\.)(?:create|createMany|update|updateMany|upsert|insert|values|createRecord|updateRecord|upsertRecord|insertRecord)$/i;

const P10_ACCESS_BINDING_HELPER_NAME_RE =
  /^(?:create|register|invite|add|assign|bind|upsert|update).*(?:Tenant|Company|Organization|Org|Workspace|Member|Membership|User|Role|Entitlement).*$/i;

const P10_ACCESS_BINDING_WRITE_RE =
  /\b(?:db|prisma)\.[A-Za-z0-9_$]*(?:\s*\([^)]*\))?\.(?:insert|create|createMany|update|updateMany|upsert|values)\s*\(|\bdb\.insert\s*\(/i;

const P10_ACCESS_BINDING_FIELD_RE =
  /\b(?:role|plan|tier|permissions|companyId|company_id|tenantId|tenant_id|organizationId|organization_id|workspaceId|workspace_id|entitlement|entitlements)\s*:\s*(?:input|data|payload|params|values)\./i;

function createP10SourceFile(file: ClassifiedFile): SourceFile | null {
  const astProject = createAstProjectFromFiles([file], {
    rootDir: "/virtual/p10-candidate",
  });

  return getSourceFile(astProject, file.path);
}

function isP10ClientEntitlementAccessNode(
  node: import("ts-morph").Node,
): boolean {
  if (Node.isPropertyAccessExpression(node)) {
    return P10_CLIENT_ENTITLEMENT_ACCESS_RE.test(node.getText());
  }

  if (!Node.isCallExpression(node)) {
    return false;
  }

  const callName = node.getExpression().getText();

  if (callName !== "searchParams.get" && callName !== "formData.get") {
    return false;
  }

  const firstArgument = node.getArguments()[0];

  if (
    !firstArgument ||
    (!Node.isStringLiteral(firstArgument) &&
      !Node.isNoSubstitutionTemplateLiteral(firstArgument))
  ) {
    return false;
  }

  return P10_QUERY_ENTITLEMENT_FIELDS.has(firstArgument.getLiteralText());
}

function getP10ClientEntitlementAccessNodes(
  sourceFile: SourceFile,
): import("ts-morph").Node[] {
  const nodes: import("ts-morph").Node[] = [];

  for (const node of sourceFile.getDescendants()) {
    if (isP10ClientEntitlementAccessNode(node)) {
      nodes.push(node);
    }
  }

  return nodes;
}

function collectP10ClientEntitlementAliases(
  sourceFile: SourceFile,
): Map<string, import("ts-morph").Node> {
  const aliases = new Map<string, import("ts-morph").Node>();
  const clientInputAliases = new Set<string>();

  for (const declaration of sourceFile.getDescendantsOfKind(
    SyntaxKind.VariableDeclaration,
  )) {
    const nameNode = declaration.getNameNode();
    const initializer = declaration.getInitializer();

    if (!initializer) {
      continue;
    }

    if (Node.isIdentifier(nameNode)) {
      const initializerText = initializer.getText().replace(/\s+/g, "");

      if (
        /^(?:await)?(?:req|request)\.json\(\)$/i.test(initializerText) ||
        /^(?:await)?(?:req|request)\.formData\(\)$/i.test(initializerText)
      ) {
        clientInputAliases.add(nameNode.getText());
      }
    }
  }

  for (const declaration of sourceFile.getDescendantsOfKind(
    SyntaxKind.VariableDeclaration,
  )) {
    const nameNode = declaration.getNameNode();
    const initializer = declaration.getInitializer();

    if (!initializer) {
      continue;
    }

    if (Node.isObjectBindingPattern(nameNode)) {
      const initializerText = initializer.getText().replace(/\s+/g, "");
      const readsClientInput =
        [...clientInputAliases].some((alias) =>
          new RegExp(String.raw`\b${alias}\b`).test(initializerText),
        ) ||
        initializer.getDescendants().some(isP10ClientEntitlementAccessNode) ||
        isP10ClientEntitlementAccessNode(initializer);

      if (!readsClientInput) {
        continue;
      }

      for (const element of nameNode.getElements()) {
        const sourceName =
          element.getPropertyNameNode()?.getText() ??
          element.getNameNode().getText();
        const localName = element.getNameNode().getText();

        if (P10_PRIVILEGED_FIELD_RE.test(sourceName)) {
          aliases.set(localName, initializer);
        }
      }

      continue;
    }

    if (!Node.isIdentifier(nameNode)) {
      continue;
    }

    const containsClientEntitlement =
      initializer.getDescendants().some(isP10ClientEntitlementAccessNode) ||
      isP10ClientEntitlementAccessNode(initializer);

    if (!containsClientEntitlement) {
      continue;
    }

    aliases.set(nameNode.getText(), initializer);
  }

  return aliases;
}

function findExecutableP10AliasSink(
  sourceFile: SourceFile,
  riskyHelperNames: ReadonlySet<string>,
): {
  line: number;
  alias: string;
  sourceText: string;
  sinkText: string;
  resolvedHelper: boolean;
} | null {
  const aliases = collectP10ClientEntitlementAliases(sourceFile);

  if (aliases.size === 0) {
    return null;
  }

  for (const identifier of sourceFile.getDescendantsOfKind(
    SyntaxKind.Identifier,
  )) {
    const alias = identifier.getText();
    const initializer = aliases.get(alias);

    if (!initializer || identifier.getStart() <= initializer.getEnd()) {
      continue;
    }

    if (hasP10PrivilegedWriteAncestor(identifier)) {
      const property =
        identifier.getFirstAncestorByKind(SyntaxKind.PropertyAssignment) ??
        identifier;

      return {
        line: identifier.getStartLineNumber(),
        alias,
        sourceText: initializer.getText(),
        sinkText: property.getText(),
        resolvedHelper: false,
      };
    }

    if (hasP10ResolvedHelperCallAncestor(identifier, riskyHelperNames)) {
      const call =
        identifier.getFirstAncestorByKind(SyntaxKind.CallExpression) ??
        identifier;

      return {
        line: identifier.getStartLineNumber(),
        alias,
        sourceText: initializer.getText(),
        sinkText: call.getText(),
        resolvedHelper: true,
      };
    }
  }

  return null;
}

function findExecutableP10AliasDecision(sourceFile: SourceFile): {
  line: number;
  alias: string;
  sourceText: string;
  decisionText: string;
} | null {
  const aliases = collectP10ClientEntitlementAliases(sourceFile);

  if (aliases.size === 0) {
    return null;
  }

  for (const identifier of sourceFile.getDescendantsOfKind(
    SyntaxKind.Identifier,
  )) {
    const alias = identifier.getText();
    const initializer = aliases.get(alias);

    if (!initializer) {
      continue;
    }

    if (identifier.getStart() <= initializer.getEnd()) {
      continue;
    }

    if (!hasP10ComparisonOrDecisionAncestor(identifier)) {
      continue;
    }

    const decisionNode =
      identifier.getFirstAncestorByKind(SyntaxKind.BinaryExpression) ??
      identifier.getFirstAncestorByKind(SyntaxKind.IfStatement) ??
      identifier.getFirstAncestorByKind(SyntaxKind.ConditionalExpression) ??
      identifier.getFirstAncestorByKind(SyntaxKind.SwitchStatement);

    return {
      line: identifier.getStartLineNumber(),
      alias,
      sourceText: initializer.getText(),
      decisionText: decisionNode?.getText() ?? identifier.getText(),
    };
  }

  return null;
}

function hasP10ComparisonOrDecisionAncestor(
  node: import("ts-morph").Node,
): boolean {
  const binary = node.getFirstAncestorByKind(SyntaxKind.BinaryExpression);

  if (binary) {
    const operator = binary.getOperatorToken().getText();

    if (["===", "!==", "==", "!=", ">", ">=", "<", "<="].includes(operator)) {
      return true;
    }
  }

  if (
    node.getFirstAncestorByKind(SyntaxKind.IfStatement) ||
    node.getFirstAncestorByKind(SyntaxKind.ConditionalExpression) ||
    node.getFirstAncestorByKind(SyntaxKind.SwitchStatement)
  ) {
    return true;
  }

  return false;
}

function hasP10PrivilegedWriteAncestor(node: import("ts-morph").Node): boolean {
  const property = node.getFirstAncestorByKind(SyntaxKind.PropertyAssignment);

  if (!property) {
    return false;
  }

  const propertyName = property.getName().replace(/^["']|["']$/g, "");

  if (!P10_PRIVILEGED_FIELD_RE.test(propertyName)) {
    return false;
  }

  const call = property.getFirstAncestorByKind(SyntaxKind.CallExpression);

  if (!call) {
    return false;
  }

  return P10_PRIVILEGED_SINK_RE.test(call.getExpression().getText());
}

function hasP10ResolvedHelperCallAncestor(
  node: import("ts-morph").Node,
  riskyHelperNames: ReadonlySet<string>,
): boolean {
  if (riskyHelperNames.size === 0) {
    return false;
  }

  const call = node.getFirstAncestorByKind(SyntaxKind.CallExpression);

  if (!call) {
    return false;
  }

  const callName = call.getExpression().getText();
  const simpleName = callName.split(".").at(-1) ?? callName;

  return riskyHelperNames.has(simpleName);
}

function collectP10RiskyHelperNames(
  file: ClassifiedFile,
  deepContext?: AuditV2DeepAnalysisContext,
): Set<string> {
  return new Set(
    resolveCalledHelperContexts(file, deepContext)
      .filter(
        (helper) =>
          helper.kind === "billing_action" && helper.strength === "risky",
      )
      .map((helper) => helper.helperName),
  );
}

function getP10SimpleCallName(call: import("ts-morph").CallExpression): string {
  return call.getExpression().getText().split(".").at(-1) ?? "";
}

function findP10HelperImplementationText(
  helperName: string,
  deepContext: AuditV2DeepAnalysisContext,
): string | null {
  for (const file of deepContext.files) {
    const sourceFile = deepContext.getSourceFileForPath(file.path);

    if (!sourceFile) {
      continue;
    }

    const declaration =
      sourceFile.getFunction(helperName) ??
      sourceFile.getVariableDeclaration(helperName) ??
      sourceFile.getExportedDeclarations().get(helperName)?.[0];

    if (declaration) {
      return declaration.getText();
    }
  }

  return null;
}

function collectP10RiskyAccessBindingHelperNames(
  file: ClassifiedFile,
  deepContext?: AuditV2DeepAnalysisContext,
): Set<string> {
  const sourceFile = deepContext?.getSourceFileForPath(file.path);
  const helpers = new Set<string>();

  if (!sourceFile || !deepContext) {
    return helpers;
  }

  for (const call of sourceFile.getDescendantsOfKind(
    SyntaxKind.CallExpression,
  )) {
    const helperName = getP10SimpleCallName(call);

    if (!P10_ACCESS_BINDING_HELPER_NAME_RE.test(helperName)) {
      continue;
    }

    const implementationText = findP10HelperImplementationText(
      helperName,
      deepContext,
    );

    if (
      implementationText &&
      P10_ACCESS_BINDING_WRITE_RE.test(implementationText) &&
      P10_ACCESS_BINDING_FIELD_RE.test(implementationText)
    ) {
      helpers.add(helperName);
    }
  }

  return helpers;
}

function findExecutableP10RuntimeEvidence(
  file: ClassifiedFile,
  deepContext?: AuditV2DeepAnalysisContext,
): {
  verified: boolean;
  line: number;
  evidence: string;
  resolvedHelper: boolean;
} {
  const sourceFile =
    deepContext?.getSourceFileForPath(file.path) ?? createP10SourceFile(file);

  if (!sourceFile) {
    return {
      verified: false,
      line: 1,
      evidence: "No AST source file was available for runtime verification.",
      resolvedHelper: false,
    };
  }

  const riskyHelperNames = new Set([
    ...collectP10RiskyHelperNames(file, deepContext),
    ...collectP10RiskyAccessBindingHelperNames(file, deepContext),
  ]);

  const aliasDecision = findExecutableP10AliasDecision(sourceFile);

  if (aliasDecision) {
    return {
      verified: true,
      line: aliasDecision.line,
      evidence: `Executable client-controlled entitlement alias ${aliasDecision.alias} participates in an authorization or access decision. Source: ${aliasDecision.sourceText}. Decision: ${aliasDecision.decisionText}`,
      resolvedHelper: false,
    };
  }

  const aliasSink = findExecutableP10AliasSink(sourceFile, riskyHelperNames);

  if (aliasSink) {
    return {
      verified: true,
      line: aliasSink.line,
      evidence: aliasSink.resolvedHelper
        ? `Executable client-controlled entitlement alias ${aliasSink.alias} reaches a resolved risky billing helper. Source: ${aliasSink.sourceText}. Sink: ${aliasSink.sinkText}`
        : `Executable client-controlled entitlement alias ${aliasSink.alias} reaches a privileged write field. Source: ${aliasSink.sourceText}. Sink: ${aliasSink.sinkText}`,
      resolvedHelper: aliasSink.resolvedHelper,
    };
  }

  if (hasClientControlledServerActionCheckoutInput(file)) {
    return {
      verified: true,
      line: findServerActionCheckoutInputLine(file.content),
      evidence:
        "Executable server action parameter price reaches Stripe checkout line_items or mode without being reloaded from a trusted server-side price source.",
      resolvedHelper: false,
    };
  }

  for (const node of getP10ClientEntitlementAccessNodes(sourceFile)) {
    if (hasP10ComparisonOrDecisionAncestor(node)) {
      return {
        verified: true,
        line: node.getStartLineNumber(),
        evidence: `Executable client-controlled entitlement participates in an authorization or access decision: ${node.getText()}`,
        resolvedHelper: false,
      };
    }

    if (hasP10PrivilegedWriteAncestor(node)) {
      return {
        verified: true,
        line: node.getStartLineNumber(),
        evidence: `Executable client-controlled entitlement reaches a privileged write field: ${node.getText()}`,
        resolvedHelper: false,
      };
    }

    if (hasP10ResolvedHelperCallAncestor(node, riskyHelperNames)) {
      return {
        verified: true,
        line: node.getStartLineNumber(),
        evidence: `Executable client-controlled entitlement reaches a resolved risky billing helper: ${node.getText()}`,
        resolvedHelper: true,
      };
    }
  }

  return {
    verified: false,
    line: 1,
    evidence:
      "No executable client-controlled entitlement decision, privileged write, or resolved risky helper flow was found in the AST.",
    resolvedHelper: false,
  };
}

function inferP10CandidateSourceType(
  finding: AuditV2DetectionResult,
  runtimeVerified: boolean,
): AuditCandidateSourceType {
  const evidence = finding.evidence ?? "";

  if (evidence.includes("AST/taint evidence")) {
    return "dataflow";
  }

  if (
    evidence.includes("Billing helper context") ||
    evidence.includes("imported billing/payment helper")
  ) {
    return "import_graph";
  }

  if (runtimeVerified) {
    return "ast";
  }

  return TEXT_FALLBACK_ID;
}

function hasP10TrustedSourceContradiction(file: ClassifiedFile): boolean {
  return TRUSTED_SERVER_ROLE_PATTERNS.some((pattern) =>
    pattern.test(file.content),
  );
}

function verifyP10Candidate(
  file: ClassifiedFile,
  finding: AuditV2DetectionResult,
  deepContext?: AuditV2DeepAnalysisContext,
): AuditV2DetectionResult | null {
  const runtime = findExecutableP10RuntimeEvidence(file, deepContext);

  const sourceType = inferP10CandidateSourceType(finding, runtime.verified);

  const trustedContradiction = hasP10TrustedSourceContradiction(file);

  const candidate: AuditDetectionCandidate = {
    patternId: "P10-V2",
    filePath: file.path,
    line: runtime.verified && runtime.line > 0 ? runtime.line : finding.line,
    signal: finding.evidence ?? "Potential client-controlled entitlement usage",
    sourceType,
    metadata: {
      originalConfidence: finding.confidence,
      runtimeVerified: runtime.verified,
      resolvedHelper: runtime.resolvedHelper,
    },
  };

  const decision = decideAuditCandidate(
    candidate,
    {
      checks: [
        createCandidateCheck(
          "runtime_context",
          runtime.verified ? VERIFIED_TEXT : UNVERIFIED_TEXT,
          runtime.evidence,
        ),
        createCandidateCheck(
          "source_type",
          sourceType === TEXT_FALLBACK_ID ? UNVERIFIED_TEXT : VERIFIED_TEXT,
          sourceType === TEXT_FALLBACK_ID
            ? "Only text-pattern discovery evidence was available."
            : `Candidate is supported by ${sourceType} evidence.`,
        ),
        createCandidateCheck(
          "call_identity",
          runtime.verified ? VERIFIED_TEXT : UNVERIFIED_TEXT,
          runtime.verified
            ? runtime.evidence
            : "No executable authorization decision, privileged write, or risky helper call was identified.",
        ),
        createCandidateCheck(
          "file_role",
          isRelevantRole(file) ? VERIFIED_TEXT : "contradicted",
          `File roles: ${file.roles.join(", ") || "none"}.`,
        ),
        createCandidateCheck(
          "reachability",
          runtime.verified ? VERIFIED_TEXT : UNVERIFIED_TEXT,
          runtime.resolvedHelper
            ? "Request-controlled entitlement reaches a resolved imported risky helper."
            : runtime.verified
              ? "Client-controlled entitlement reaches an executable local decision or privileged sink."
              : "No executable reachability path was verified.",
        ),
      ],
      supportingEvidence: runtime.verified ? [runtime.evidence] : [],
      contradictoryEvidence: trustedContradiction
        ? [
            "A trusted server-side role, plan, subscription, or entitlement source was detected.",
          ]
        : [],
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

  if (!isConfirmedCandidate(decision)) {
    return null;
  }

  return {
    ...finding,
    line: candidate.line,
  };
}

function applyP10CandidateVerification(
  file: ClassifiedFile,
  findings: AuditV2DetectionResult[],
  deepContext?: AuditV2DeepAnalysisContext,
): AuditV2DetectionResult[] {
  return findings.flatMap((finding) => {
    const verified = verifyP10Candidate(file, finding, deepContext);

    return verified ? [verified] : [];
  });
}

const PACK003_PRIVILEGE_FIELDS = [
  "role",
  "roles",
  "isAdmin",
  "admin",
  "superAdmin",
  "isOwner",
  "owner",
  "ownerId",
  "permissions",
  "permission",
  "scopes",
  "scope",
  "claims",
  "capabilities",
  "accessLevel",
  "privilege",
  "userType",
  "accountType",
  "membershipRole",
  "orgRole",
  "organizationRole",
  "teamRole",
  "projectRole",
  "tenantId",
  "orgId",
  "organizationId",
  "workspaceId",
  "projectId",
  "plan",
  "tier",
  "billingRole",
  "securityRole",
  "canManageUsers",
  "canDelete",
  "canInvite",
  "canApprove",
  "canDeploy",
  "canMerge",
  "canAccessAdmin",
] as const;

const PACK003_FIELD_PATTERN = PACK003_PRIVILEGE_FIELDS.join("|");
const PACK003_CLIENT_OBJECT_PATTERN =
  "body|input|parsed|payload|data|dto|args\\.input|ctx\\.input|req\\.body|request\\.body|requestBody|clientSession|sessionInput";

const PACK003_CLIENT_FIELD_RE = new RegExp(
  `\\b(?:${PACK003_CLIENT_OBJECT_PATTERN})(?:\\?\\.)?(?:\\.[A-Za-z_$][\\w$]*){0,3}\\.(?<field>${PACK003_FIELD_PATTERN})\\b`,
  "gi",
);

const PACK003_QUERY_FORM_RE = new RegExp(
  `\\b(?<source>searchParams|formData)\\.get\\s*\\(\\s*["'\`](?<field>${PACK003_FIELD_PATTERN})["'\`]\\s*\\)`,
  "gi",
);

const PACK003_REQUEST_QUERY_RE = new RegExp(
  `\\b(?:req|request)\\.(?:query|params|cookies)(?:\\?\\.)?\\.(?<field>${PACK003_FIELD_PATTERN})\\b`,
  "gi",
);

const PACK003_HEADER_RE =
  /\b(?:req|request)\.headers(?:\.get\s*\(\s*["'`](?<headerGet>x-(?:user-role|admin|permissions|tenant-id|org-id|role|scopes))["'`]\s*\)|\s*\[\s*["'`](?<headerIndex>x-(?:user-role|admin|permissions|tenant-id|org-id|role|scopes))["'`]\s*\])/gi;

const PACK003_COOKIE_RE = new RegExp(
  `\\b(?:cookies\\s*\\(\\s*\\)\\.get|cookieStore\\.get)\\s*\\(\\s*["'\`](?<field>${PACK003_FIELD_PATTERN})["'\`]\\s*\\)|\\breq\\.cookies(?:\\?\\.)?\\.(?<cookieField>${PACK003_FIELD_PATTERN})\\b`,
  "gi",
);

const PACK003_REQUEST_ALIAS_RE =
  /\b(?:const|let|var)\s+(?<name>body|input|parsed|payload|data|dto)\s*=\s*(?:await\s*)?(?:req|request)\.json\s*\(|\b(?:const|let|var)\s+(?<formName>formData)\s*=\s*(?:await\s*)?(?:req|request)\.formData\s*\(/gi;

const PACK003_LOCAL_STORAGE_RE =
  /\b(?:localStorage|sessionStorage)(?:Role|Admin|Permissions|Tenant|Org|Plan|Tier)?\b|\b(?:body|input|parsed)\.(?:localStorageRole|sessionStorageRole|clientRole|clientPermissions)\b/gi;

const PACK003_AUTH_BRANCH_RE =
  /\b(?:if|while)\s*\([^)]*(?:role|roles|isAdmin|admin|superAdmin|permissions?|scopes?|canManageUsers|canDelete|canInvite|canApprove|canDeploy|canMerge|canAccessAdmin|plan|tier|tenantId|orgId|ownerId|userId)[^)]*\)|\b(?:canAccess|hasAccess|allowAccess|isAllowed|isAuthorized|authorized)\s*=\s*[^;\n]*(?:role|isAdmin|permissions?|plan|tier|tenantId|orgId)/gi;

const PACK003_PRIVILEGED_MODEL_RE =
  /\b(?:prisma|db|repo|repository|models?|User|Membership|Organization|Organisation|Project|Team|Workspace|ApiKey|Session|Token|Account)\b[\s\S]{0,1200}\b(?:create|createMany|update|updateMany|upsert|insert|save|findByIdAndUpdate)\s*\(/gi;

const PACK003_STRONG_GUARD_RE =
  /\b(?:requireAdmin|requireRole|requirePermission|requirePermissions|assertAdmin|assertRole|assertPermission|authorize\s*\(|authorizeAction|enforcePolicy|policy\s*\.\s*can|ability\s*\.\s*can|canGrantRole|assertCanGrantRole|ensureRoleHierarchy|enforceRoleHierarchy|validateRoleGrant|blockSelfPromotion|preventSelfPromotion|requireMembership|assertMembership|verifyMembership|checkMembership|requireTenantAccess|requireOrgAccess|requireOrganizationAccess|adminProcedure|protectedAdminProcedure|withAdminAuth|withRole|withPermission)\b/i;

const PACK003_REQUIRE_AUTH_ONLY_RE =
  /\b(?:requireAuth|getServerSession|auth\s*\(|currentUser\s*\(|requireUser|authenticatedProcedure|protectedProcedure)\b/i;

const PACK003_MEMBERSHIP_GUARD_RE =
  /\b(?:membership|member|organizationMember|orgMember|tenantMember|workspaceMember|projectMember)\b[\s\S]{0,260}\b(?:findUnique|findFirst|findMany|require|assert|check|verify)\b|\b(?:requireMembership|assertMembership|verifyMembership|checkMembership|requireTenantAccess|requireOrgAccess|requireOrganizationAccess)\s*\(/i;

const PACK003_VERIFIED_JWT_RE =
  /\b(?:jwt|jsonwebtoken)\.verify\s*\(|\b(?:verifyJwt|verifyJWT|verifyToken|verifySession|getServerSession|getToken|auth\s*\()\b/i;

const PACK003_WEBHOOK_SIGNATURE_RE =
  /\b(?:verifyWebhookSignature|validateWebhookSignature|constructEvent|stripe\.webhooks\.constructEvent|isTrustedInternalRequest|verifyInternalSignature)\s*\(/i;

const PACK003_ROLE_HIERARCHY_RE =
  /\b(?:canGrantRole|assertCanGrantRole|ensureRoleHierarchy|enforceRoleHierarchy|validateRoleGrant|roleHierarchy|higherThanActor|targetRoleRank|actorRoleRank|cannotGrantHigher|blockSelfPromotion|selfPromotion)\b/i;

const PACK003_SAFE_OMIT_RE =
  /\b(?:omit|sanitize|strip|without|removeSensitiveFields|safeFieldsOnly|profileUpdateSchema|publicProfileSchema|safeProfileSchema)\s*\([^)]*(?:role|isAdmin|permissions|scopes|ownerId|tenantId|orgId)|\b(?:role|isAdmin|permissions|scopes)\s*:\s*z\.never\s*\(|\.omit\s*\(\s*\{[\s\S]{0,240}(?:role|isAdmin|permissions|scopes)\s*:/i;

const PACK003_IGNORED_PATH_RE =
  /(^|\/)(?:docs?|tests?|__tests__|fixtures?|examples?|storybook|mocks?|generated|seed|seeds|migrations?|prisma)(\/|$)|(?:README|CHANGELOG)\.md$|\.stories\./i;

type Pack003Source = {
  source: string;
  field: string;
  index: number;
  kind:
    | "body"
    | "query"
    | "params"
    | "form"
    | "header"
    | "cookie"
    | "jwt"
    | "client-session"
    | "local-storage"
    | "ai";
};

type Pack003FindingOptions = {
  source: Pack003Source;
  sink: string;
  problem: string;
  lineIndex: number;
  severity?: "critical" | "high" | "warning" | "info";
  confidence?: "high" | "medium" | "low";
  status?: "found" | "low_confidence";
  missingVerification?: string;
};

function isIgnoredPack003Path(file: ClassifiedFile): boolean {
  return PACK003_IGNORED_PATH_RE.test(file.path.replace(/\\/g, "/"));
}

function lineNumberAtIndex(content: string, index: number): number {
  return content.slice(0, Math.max(0, index)).split(/\r?\n/).length;
}

function isProbablyInsideString(content: string, index: number): boolean {
  let quote: string | undefined;
  let escaped = false;

  for (let i = 0; i < index; i += 1) {
    const char = content[i];

    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === quote) {
        quote = undefined;
      }

      continue;
    }

    if (char === '"' || char === "'" || char === "`") {
      quote = char;
    }
  }

  return quote !== undefined;
}

function matchAllOutsideStrings(content: string, pattern: RegExp): RegExpMatchArray[] {
  const matches: RegExpMatchArray[] = [];

  for (const match of content.matchAll(pattern)) {
    const index = match.index ?? 0;

    if (!isProbablyInsideString(content, index)) {
      matches.push(match);
    }
  }

  return matches;
}

function normalizeHeaderToField(header: string): string {
  if (/tenant|org/i.test(header)) return "tenantId";
  if (/permissions/i.test(header)) return "permissions";
  if (/admin/i.test(header)) return "isAdmin";
  if (/scopes/i.test(header)) return "scopes";
  return "role";
}

function collectPack003Sources(content: string): Pack003Source[] {
  const sources: Pack003Source[] = [];

  for (const match of matchAllOutsideStrings(content, PACK003_REQUEST_ALIAS_RE)) {
    const name = match.groups?.name ?? match.groups?.formName ?? "body";
    sources.push({
      source: name,
      field: "request input",
      index: match.index ?? 0,
      kind: name === "formData" ? "form" : "body",
    });
  }

  for (const match of matchAllOutsideStrings(content, PACK003_CLIENT_FIELD_RE)) {
    const source = match[0] ?? "";
    const field = match.groups?.field ?? "role";
    const kind = /session|user/i.test(source) ? "client-session" : "body";

    sources.push({ source, field, index: match.index ?? 0, kind });
  }

  for (const match of matchAllOutsideStrings(content, PACK003_QUERY_FORM_RE)) {
    const sourceName = match.groups?.source ?? "searchParams";
    sources.push({
      source: match[0] ?? "",
      field: match.groups?.field ?? "role",
      index: match.index ?? 0,
      kind: sourceName === "formData" ? "form" : "query",
    });
  }

  for (const match of matchAllOutsideStrings(content, PACK003_REQUEST_QUERY_RE)) {
    const sourceText = match[0] ?? "";
    sources.push({
      source: sourceText,
      field: match.groups?.field ?? "role",
      index: match.index ?? 0,
      kind: sourceText.includes(".params") ? "params" : sourceText.includes(".cookies") ? "cookie" : "query",
    });
  }

  for (const match of matchAllOutsideStrings(content, PACK003_HEADER_RE)) {
    const header = match.groups?.headerGet ?? match.groups?.headerIndex ?? "x-user-role";
    sources.push({
      source: match[0] ?? "",
      field: normalizeHeaderToField(header),
      index: match.index ?? 0,
      kind: "header",
    });
  }

  for (const match of matchAllOutsideStrings(content, PACK003_COOKIE_RE)) {
    sources.push({
      source: match[0] ?? "",
      field: match.groups?.field ?? match.groups?.cookieField ?? "role",
      index: match.index ?? 0,
      kind: "cookie",
    });
  }

  for (const match of matchAllOutsideStrings(content, PACK003_LOCAL_STORAGE_RE)) {
    sources.push({
      source: match[0] ?? "",
      field: "role",
      index: match.index ?? 0,
      kind: "local-storage",
    });
  }

  return sources;
}

function buildPack003Finding({
  source,
  sink,
  problem,
  lineIndex,
  severity = "critical",
  confidence = "high",
  status = "found",
  missingVerification = "no trusted server-side role, permission, membership, hierarchy, or safe-field allowlist was found before the sink",
}: Pack003FindingOptions): AuditV2DetectionResult {
  return {
    status,
    patternId: "P10-V2",
    severity,
    line: lineNumberAtIndex(source.source ? sink : "", 0) > 0 ? lineIndex : lineIndex,
    confidence,
    evidence: [
      "SEC-AUTH-CLIENT-TRUSTED-ROLES-001",
      `source=${source.source || source.kind}`,
      `privilegeField=${source.field}`,
      `sink=${sink}`,
      `missingVerification=${missingVerification}`,
      "legacyEvidence=client-controlled privileged or billing-sensitive field",
      `problem=${problem}`,
      "recommendation=Never trust role, permission, tenant, ownership, plan, or privilege fields from the client. Load actor privileges server-side, allowlist safe fields, and require explicit authorization before changing privileged state.",
    ].join("; "),
  };
}

function beforeIndex(content: string, index: number): string {
  return content.slice(0, Math.max(0, index));
}

function hasStrongPack003GuardBefore(content: string, index: number): boolean {
  const before = beforeIndex(content, index);

  return (
    PACK003_STRONG_GUARD_RE.test(before) ||
    (/\b(?:getServerSession|auth\s*\(|currentUser\s*\(|requireUser|db\.[a-zA-Z0-9_$]+\.findUnique|db\.[a-zA-Z0-9_$]+\.findFirst|prisma\.[a-zA-Z0-9_$]+\.findUnique|prisma\.[a-zA-Z0-9_$]+\.findFirst)\b[\s\S]{0,900}\brole\b/i.test(
      before,
    ) &&
      /\bif\s*\([^)]*\b(?:session\.user|currentUser|user|member|membership)\??\.(?:role|permissions|isAdmin)[^)]*(?:admin|owner|manage|permission)/i.test(
        before,
      ))
  );
}

function hasVerifiedJwtBefore(content: string, index: number): boolean {
  return PACK003_VERIFIED_JWT_RE.test(beforeIndex(content, index));
}

function hasMembershipGuardBefore(content: string, index: number): boolean {
  return PACK003_MEMBERSHIP_GUARD_RE.test(beforeIndex(content, index));
}

function hasWebhookSignatureBefore(content: string, index: number): boolean {
  return PACK003_WEBHOOK_SIGNATURE_RE.test(beforeIndex(content, index));
}

function hasSafeOmitOrAllowlistBefore(content: string, index: number): boolean {
  return PACK003_SAFE_OMIT_RE.test(beforeIndex(content, index));
}

function hasSafeParsedDtoAllowlistBefore(
  content: string,
  index: number,
  sourceName: string,
): boolean {
  if (!/^(?:parsed|input|payload|data|dto)$/.test(sourceName)) {
    return false;
  }

  const before = beforeIndex(content, index);
  const parseMatch = before.match(
    new RegExp(
      `\\b(?:const|let|var)\\s+${sourceName}\\s*=\\s*(?<schema>[A-Za-z_$][\\w$]*)\\.(?:parse|safeParse)\\s*\\(`,
      "i",
    ),
  );

  const schemaName = parseMatch?.groups?.schema;

  if (!schemaName) {
    return false;
  }

  const schemaMatch = before.match(
    new RegExp(
      `\\b(?:const|let|var)\\s+${schemaName}\\s*=\\s*z\\.object\\s*\\(\\s*\\{(?<fields>[\\s\\S]{0,1200}?)\\}\\s*\\)`,
      "i",
    ),
  );

  const fields = schemaMatch?.groups?.fields;

  if (!fields) {
    return false;
  }

  return (
    !new RegExp(`\\b(?:${PACK003_FIELD_PATTERN})\\s*:`, "i").test(fields) &&
    !/\.passthrough\s*\(/i.test(before.slice(schemaMatch?.index ?? 0, index))
  );
}

function findNearestPack003Source(
  sources: readonly Pack003Source[],
  index: number,
  text: string,
): Pack003Source | undefined {
  const visibleSources = sources.filter((source) => {
    if (text.includes(source.source)) return true;

    return source.index <= index && index - source.index < 900;
  });

  return visibleSources.sort(
    (left, right) => Math.abs(left.index - index) - Math.abs(right.index - index),
  )[0];
}

function detectPack003UnverifiedJwt(content: string): AuditV2DetectionResult[] {
  const decodePatterns = [
    /\b(?:jwt|jsonwebtoken)\.decode\s*\([^)]*\)(?:\?|\.)?\.?(?<field>role|roles|isAdmin|permissions|scopes|tenantId|orgId)\b/gi,
    /\bdecodeJwt\s*\([^)]*\)(?:\?|\.)?\.?(?<field>role|roles|isAdmin|permissions|scopes|tenantId|orgId)\b/gi,
    /\bJSON\.parse\s*\(\s*atob\s*\([^)]*token\.split\s*\(\s*["'`]\.["'`]\s*\)\s*\[\s*1\s*\][^)]*\)\s*\)(?:\?|\.)?\.?(?<field>role|roles|isAdmin|permissions|scopes|tenantId|orgId)\b/gi,
  ];

  for (const pattern of decodePatterns) {
    for (const match of matchAllOutsideStrings(content, pattern)) {
      const index = match.index ?? 0;

      if (hasVerifiedJwtBefore(content, index)) {
        continue;
      }

      const source: Pack003Source = {
        source: match[0] ?? "unverified JWT decode",
        field: match.groups?.field ?? "role",
        index,
        kind: "jwt",
      };

      return [
        buildPack003Finding({
          source,
          sink: "authorization or privilege decision from manually decoded JWT claims",
          problem:
            "The server trusts JWT/session claims decoded without signature verification.",
          lineIndex: lineNumberAtIndex(content, index),
          severity: "high",
          missingVerification:
            "jwt.verify(), verifyJwt(), verified auth middleware, or trusted session loading was not found before using the claim",
        }),
      ];
    }
  }

  return [];
}

function detectPack003AiRoleDecision(content: string): AuditV2DetectionResult[] {
  const modelDecision =
    /\b(?:generateObject|generateText|openai\.chat\.completions\.create|anthropic\.messages\.create)[\s\S]{0,900}\b(?:body|input|parsed)\.[A-Za-z_$][\w$]*[\s\S]{0,1200}\bif\s*\([^)]*(?<field>role|isAdmin|permissions|canAccessAdmin)[^)]*\)/i;
  const match = content.match(modelDecision);

  if (match?.index === undefined) {
    return [];
  }

  const source: Pack003Source = {
    source: "model output influenced by client input",
    field: match.groups?.field ?? "role",
    index: match.index,
    kind: "ai",
  };

  return [
    buildPack003Finding({
      source,
      sink: "server authorization decision trusted AI/model output",
      problem:
        "The server trusts model output to decide role or authorization instead of deterministic server-side policy.",
      lineIndex: lineNumberAtIndex(content, match.index),
      severity: "critical",
      missingVerification:
        "no deterministic role/permission check was found before the server action",
    }),
  ];
}

function detectPack003Authorization(
  content: string,
  sources: readonly Pack003Source[],
): AuditV2DetectionResult[] {
  const privilegeSources = sources.filter(
    (source) => source.field !== "request input",
  );

  for (const match of matchAllOutsideStrings(content, PACK003_AUTH_BRANCH_RE)) {
    const index = match.index ?? 0;
    const branch = match[0] ?? "";
    const source = findNearestPack003Source(privilegeSources, index, branch);

    if (!source) {
      continue;
    }

    if (
      hasStrongPack003GuardBefore(content, index) ||
      (source.kind === "jwt" && hasVerifiedJwtBefore(content, index)) ||
      (source.kind === "header" && hasWebhookSignatureBefore(content, index))
    ) {
      continue;
    }

    const severity =
      /tenantId|orgId|ownerId|userId|isAdmin|superAdmin|permissions|canManageUsers|canDelete|canInvite|canDeploy|canMerge|canAccessAdmin/i.test(
        `${branch} ${source.field}`,
      )
        ? "critical"
        : "high";

    return [
      buildPack003Finding({
        source,
        sink: `authorization branch: ${compact(branch)}`,
        problem:
          "The server authorizes access using a client-supplied role, permission, plan, tenant, or privilege claim.",
        lineIndex: lineNumberAtIndex(content, index),
        severity,
        missingVerification:
          PACK003_REQUIRE_AUTH_ONLY_RE.test(beforeIndex(content, index))
            ? "only authentication/input validation was visible; no server-side privilege authorization was found"
            : undefined,
      }),
    ];
  }

  return [];
}

function detectPack003Persistence(
  content: string,
  sources: readonly Pack003Source[],
): AuditV2DetectionResult[] {
  const explicitSensitiveWrite = new RegExp(
    `\\b(?:data|set|values|update|create)\\s*:\\s*\\{[\\s\\S]{0,900}\\b(?<field>${PACK003_FIELD_PATTERN})\\s*:\\s*(?<source>(?:${PACK003_CLIENT_OBJECT_PATTERN})(?:\\?\\.)?(?:\\.[A-Za-z_$][\\w$]*){0,3}\\.(?:${PACK003_FIELD_PATTERN})|searchParams\\.get\\s*\\([^)]*\\)|formData\\.get\\s*\\([^)]*\\)|(?:req|request)\\.headers\\.get\\s*\\([^)]*\\))`,
    "gi",
  );

  for (const match of matchAllOutsideStrings(content, explicitSensitiveWrite)) {
    const index = match.index ?? 0;
    const field = match.groups?.field ?? "role";
    const source =
      findNearestPack003Source(sources, index, match[0] ?? "") ?? {
        source: match.groups?.source ?? "client-controlled input",
        field,
        index,
        kind: "body" as const,
      };

    if (
      hasStrongPack003GuardBefore(content, index) ||
      hasSafeOmitOrAllowlistBefore(content, index)
    ) {
      continue;
    }

    return [
      buildPack003Finding({
        source: { ...source, field },
        sink: `database persistence of ${field}`,
        problem:
          "The route persists a client-supplied role, permission, owner, tenant, plan, or privilege field without proving the actor may set it.",
        lineIndex: lineNumberAtIndex(content, index),
        severity: /role|admin|owner|permission|scope|tenantId|orgId|userId|canManageUsers/i.test(
          field,
        )
          ? "critical"
          : "high",
      }),
    ];
  }

  const massAssignment = /\b(?:data|set|values)\s*:\s*(?<source>body|input|parsed|payload|dto|req\.body|requestBody)\b|\b(?:data|set|values)\s*:\s*\{[\s\S]{0,300}\.\.\.(?<spread>body|input|parsed|payload|dto|req\.body|requestBody)\b/gi;

  for (const match of matchAllOutsideStrings(content, massAssignment)) {
    const index = match.index ?? 0;
    const around = content.slice(Math.max(0, index - 500), index + 700);
    const assignedSource =
      match.groups?.source ?? match.groups?.spread ?? "request body spread";

    if (!PACK003_PRIVILEGED_MODEL_RE.test(around)) {
      PACK003_PRIVILEGED_MODEL_RE.lastIndex = 0;
      continue;
    }

    PACK003_PRIVILEGED_MODEL_RE.lastIndex = 0;

    if (
      hasStrongPack003GuardBefore(content, index) ||
      hasSafeOmitOrAllowlistBefore(content, index) ||
      hasSafeParsedDtoAllowlistBefore(content, index, assignedSource)
    ) {
      continue;
    }

    const source: Pack003Source = {
      source: assignedSource,
      field: "request body spread",
      index,
      kind: "body",
    };

    return [
      buildPack003Finding({
        source,
        sink: "mass assignment into role-bearing model update/create",
        problem:
          "The route spreads or assigns the request body into a privileged model, allowing role, admin, permission, owner, or tenant fields to be overwritten.",
        lineIndex: lineNumberAtIndex(content, index),
        severity: "critical",
      }),
    ];
  }

  return [];
}

function detectPack003ScopeSelection(
  content: string,
  sources: readonly Pack003Source[],
): AuditV2DetectionResult[] {
  const scopeUse = new RegExp(
    `\\b(?:where|select|filter|metadata|data)\\s*:\\s*\\{[^}]{0,360}\\b(?<field>id|tenantId|orgId|organizationId|workspaceId|projectId|ownerId|userId)\\s*:\\s*(?<source>(?:${PACK003_CLIENT_OBJECT_PATTERN})(?:\\?\\.)?(?:\\.[A-Za-z_$][\\w$]*){0,3}\\.(?:tenantId|orgId|organizationId|workspaceId|projectId|ownerId|userId)|(?:req|request)\\.headers(?:\\.get\\s*\\([^)]*\\)|\\s*\\[[^\\]]+\\])|searchParams\\.get\\s*\\([^)]*\\)|formData\\.get\\s*\\([^)]*\\))`,
    "gi",
  );

  for (const match of matchAllOutsideStrings(content, scopeUse)) {
    const index = match.index ?? 0;
    const field = match.groups?.field ?? "tenantId";

    if (hasStrongPack003GuardBefore(content, index) || hasMembershipGuardBefore(content, index)) {
      continue;
    }

    const source =
      findNearestPack003Source(sources, index, match[0] ?? "") ?? {
        source: match.groups?.source ?? "client-controlled scope",
        field,
        index,
        kind: "body" as const,
      };

    return [
      buildPack003Finding({
        source: { ...source, field },
        sink: `authorization/data scope selection using ${field}`,
        problem:
          "The route uses a client-supplied user, owner, tenant, organization, workspace, or project identifier as trusted data scope.",
        lineIndex: lineNumberAtIndex(content, index),
        severity: "critical",
        missingVerification:
          "no authenticated user comparison, membership lookup, or tenant/org/project access check was found before the scoped operation",
      }),
    ];
  }

  return [];
}

function detectPack003TokenMint(
  content: string,
  sources: readonly Pack003Source[],
): AuditV2DetectionResult[] {
  const tokenMint = new RegExp(
    `\\b(?:jwt\\.sign|createApiKey|mintApiKey|mintAccessToken|createToken|issueToken|createSession|apiKeys?\\.(?:create|update))\\s*\\([\\s\\S]{0,900}\\b(?<field>role|roles|permissions|scopes|scope|claims|capabilities|tenantId|orgId)\\s*:\\s*(?<source>(?:${PACK003_CLIENT_OBJECT_PATTERN})(?:\\?\\.)?(?:\\.[A-Za-z_$][\\w$]*){0,3}\\.(?:${PACK003_FIELD_PATTERN})|searchParams\\.get\\s*\\([^)]*\\)|formData\\.get\\s*\\([^)]*\\))`,
    "gi",
  );

  for (const match of matchAllOutsideStrings(content, tokenMint)) {
    const index = match.index ?? 0;

    if (hasStrongPack003GuardBefore(content, index)) {
      continue;
    }

    const field = match.groups?.field ?? "permissions";
    const source =
      findNearestPack003Source(sources, index, match[0] ?? "") ?? {
        source: match.groups?.source ?? "client-controlled token claims",
        field,
        index,
        kind: "body" as const,
      };

    return [
      buildPack003Finding({
        source: { ...source, field },
        sink: "token, session, or API key privilege claim minting",
        problem:
          "The server uses client-supplied role, permission, scope, or tenant claims to mint access credentials.",
        lineIndex: lineNumberAtIndex(content, index),
        severity: "critical",
      }),
    ];
  }

  return [];
}

function detectPack003ManualReview(
  content: string,
  sources: readonly Pack003Source[],
): AuditV2DetectionResult[] {
  const servicePassThrough =
    /\b(?:updateUser|updateMembership|updateOrganization|updateProject|grantRole|assignRole|setRole|saveUser|saveMembership|applyRole|authorizeRole|updateTenant|updateAccount)\s*\([^)]*(?:body|input|parsed|payload|dto)\b/gi;

  for (const match of matchAllOutsideStrings(content, servicePassThrough)) {
    const index = match.index ?? 0;
    const source = findNearestPack003Source(sources, index, match[0] ?? "");

    if (!source || hasStrongPack003GuardBefore(content, index)) {
      continue;
    }

    return [
      buildPack003Finding({
        source,
        sink: `unresolved service/helper call: ${compact(match[0] ?? "")}`,
        problem:
          "A privilege-bearing client field is passed toward a service/helper layer, but this file does not prove server-side authorization.",
        lineIndex: lineNumberAtIndex(content, index),
        severity: "info",
        confidence: "low",
        status: "low_confidence",
        missingVerification:
          "manual review; imported helper or service-layer authorization could not be resolved locally",
      }),
    ];
  }

  const unclearInternalHeader =
    /\b(?:req|request)\.headers(?:\.get\s*\(\s*["'`]x-user-role["'`]\s*\)|\s*\[\s*["'`]x-user-role["'`]\s*\])[\s\S]{0,400}\b(?:internal|service|proxy)\b/i;

  const unclearHeaderMatch = content.match(unclearInternalHeader);

  if (unclearHeaderMatch?.index !== undefined && !hasWebhookSignatureBefore(content, unclearHeaderMatch.index)) {
    const source: Pack003Source = {
      source: "x-user-role header",
      field: "role",
      index: unclearHeaderMatch.index,
      kind: "header",
    };

    return [
      buildPack003Finding({
        source,
        sink: "role-bearing internal header with unclear signature verification",
        problem:
          "The route appears to accept a role-like internal header, but signature or trusted-service verification is not visible.",
        lineIndex: lineNumberAtIndex(content, unclearHeaderMatch.index),
        severity: "info",
        confidence: "low",
        status: "low_confidence",
        missingVerification:
          "manual review; internal-service signature verification could not be proven",
      }),
    ];
  }

  const unclearCookieSigning =
    /\b(?:signedCookie|readSignedCookie|verifyCookie|cookieSigner|unsignCookie)\s*\([^)]*(?:role|req\.cookies|cookies\(\)\.get)/i;
  const unclearCookieMatch = content.match(unclearCookieSigning);

  if (unclearCookieMatch?.index !== undefined) {
    const cookieSource = sources.find((source) => source.kind === "cookie");

    if (cookieSource && !hasStrongPack003GuardBefore(content, unclearCookieMatch.index)) {
      return [
        buildPack003Finding({
          source: cookieSource,
          sink: "role-bearing cookie signing/verification helper with unresolved trust boundary",
          problem:
            "A role-like cookie is processed through a helper whose signing or verification semantics cannot be proven in this file.",
          lineIndex: lineNumberAtIndex(content, unclearCookieMatch.index),
          severity: "info",
          confidence: "low",
          status: "low_confidence",
          missingVerification:
            "manual review; cookie signature verification helper could not be resolved locally",
        }),
      ];
    }
  }

  return [];
}

function isPack003RequestEntryPoint(file: ClassifiedFile): boolean {
  if (
    file.roles.includes(FileRole.API_ROUTE) ||
    file.roles.includes(FileRole.SERVER_ACTION) ||
    file.roles.includes(FileRole.MIDDLEWARE)
  ) {
    return true;
  }

  return /\b(?:app|router|fastify)\s*\.\s*(?:get|post|put|patch|delete)\s*\(|@(?:Controller|Post|Patch|Put|Delete|Get)\b|\b(?:resolvers|Mutation|Query)\b|\b(?:protectedProcedure|publicProcedure|procedure)\b|\b(?:req|request)\.(?:body|json|headers|query|params)|\bformData\.get\s*\(|\bsearchParams\.get\s*\(/i.test(
    file.content,
  );
}

function detectPack003ClientTrustedRoles(
  file: ClassifiedFile,
): AuditV2DetectionResult[] {
  if (isIgnoredPack003Path(file)) {
    return [];
  }

  if (!isPack003RequestEntryPoint(file)) {
    return [];
  }

  const content = file.content;
  const sources = collectPack003Sources(content);

  const detectors = [
    () => detectPack003UnverifiedJwt(content),
    () => detectPack003AiRoleDecision(content),
    () => detectPack003Authorization(content, sources),
    () => detectPack003TokenMint(content, sources),
    () => detectPack003Persistence(content, sources),
    () => detectPack003ScopeSelection(content, sources),
    () => detectPack003ManualReview(content, sources),
  ];

  for (const detector of detectors) {
    const findings = detector();

    if (findings.length > 0) {
      return findings;
    }
  }

  return [];
}

export const clientTrustedRoleV2Detector: AuditV2PatternDetector = {
  patternId: "P10-V2",

  detect(
    file: ClassifiedFile,
    _projectFiles?: ClassifiedFile[],
    deepContext?: AuditV2DeepAnalysisContext,
  ): AuditV2DetectionResult[] {
    if (file.content.trim().length === 0) return [];
    if (!isRelevantRole(file)) return [];

    if (deepContext) {
      const astFindings = detectWithAstTaint(file, deepContext);

      if (astFindings.length > 0) {
        return applyP10CandidateVerification(file, astFindings, deepContext);
      }
    }

    const pack003Findings = detectPack003ClientTrustedRoles(file);

    if (pack003Findings.length > 0) {
      return pack003Findings;
    }

    return applyP10CandidateVerification(
      file,
      detectWithFastSignals(file, deepContext),
      deepContext,
    );
  },
};
