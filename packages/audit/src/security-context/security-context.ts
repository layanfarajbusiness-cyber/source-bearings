import type { ClassifiedFile } from "../types/file-role";
import type { AuditV2DeepAnalysisContext } from "../deep-analysis/deep-analysis-context";
import { analyzeValidationModel } from "../security-model/validation-model";
import {
  analyzeOwnershipModel,
  type OwnershipScopeKind,
} from "../security-model/ownership-model";

const DATABASE_WRITE_ID = "database_write";
const THRESHOLD_40 = 40;
const THRESHOLD_120 = 120;

export type SecurityContextAuthSource =
  | "inline"
  | "middleware"
  | "layout"
  | "wrapper"
  | "none"
  | "unknown";

export type SecurityContextStrength =
  | "strong"
  | "weak"
  | "fake"
  | "none"
  | "unknown";

export type SensitiveDataKind =
  | "users"
  | "billing"
  | "invoices"
  | "reports"
  | "admin"
  | "tenant"
  | "files"
  | "secrets"
  | "payments"
  | "projects";

export type SecuritySinkKind =
  | "database_read"
  | "database_write"
  | "object_lookup"
  | "payment_action"
  | "ai_call"
  | "email_send"
  | "sms_send"
  | "file_upload"
  | "secret_exposure"
  | "webhook_processing";

export type SecurityContext = {
  filePath: string;

  auth: {
    hasAuthSignal: boolean;
    source: SecurityContextAuthSource;
    strength: SecurityContextStrength;
    evidence: string[];
  };

  input: {
    readsRequestBody: boolean;
    readsRouteParams: boolean;
    readsSearchParams: boolean;
    hasStrongValidation: boolean;
    validationEvidence: string[];
  };

  dataSensitivity: {
    exposesSensitiveData: boolean;
    kinds: SensitiveDataKind[];
    evidence: string[];
  };

  sinks: {
    kinds: SecuritySinkKind[];
    evidence: string[];
  };

  trustBoundary: {
    clientControlledFields: string[];
    serverTrustedFields: string[];
  };
  ownership: {
    hasOwnershipScope: boolean;
    ownershipKinds: OwnershipScopeKind[];
    usesRequestControlledId: boolean;
    riskyObjectAccess: boolean;
    riskLines: number[];
    evidence: string[];
  };
  authorization: {
    hasAdminIntent: boolean;
    hasRoleCheck: boolean;
    hasTrustedEntitlementSource: boolean;
    usesClientControlledEntitlement: boolean;
    clientControlledEntitlementFields: string[];
    trustedEntitlementFields: string[];
    evidence: string[];
  };
  boundary: {
    isWebhookRoute: boolean;
    readsRawBody: boolean;
    readsJsonBody: boolean;
    hasProviderSignatureHeader: boolean;
    hasRealWebhookVerification: boolean;
    hasFakeWebhookVerification: boolean;
    hasClientComponentBoundary: boolean;
    hasServerOnlyBoundary: boolean;
    exposesPublicSecret: boolean;
    exposesServiceRole: boolean;
    evidence: string[];
  };
};

const AUTH_CALL_RE =
  /\b(auth|getAuth|currentUser|getServerSession|getSession|requireUser|requireAuth|requireSession|requireAuthenticatedUser|assertAuth|assertUser|assertSession|withAuth|verifyToken|requireAdmin|assertAdmin|checkAdmin|requireRole)\s*\(/;

const FAKE_AUTH_RE =
  /\b(requireUserMaybe|fakeAuth|mockAuth|maybeUser|optionalUser)\s*\(/i;

const REQUEST_BODY_RE =
  /\b(req|request)\.(json|formData|text|arrayBuffer)\s*\(\s*\)|\b(req|request)\.body\b/;

const ROUTE_PARAMS_RE = /\b(params|ctx\.params|context\.params)\b/;

const SEARCH_PARAMS_RE =
  /\bsearchParams\b|new\s+URL\s*\([^)]*\)\.searchParams|\.searchParams\.get\s*\(/;

const SENSITIVE_DATA_PATTERNS: Array<[SensitiveDataKind, RegExp]> = [
  ["users", /\b(?:users?|user_profiles?|accounts?)\b/i],
  ["billing", /\b(billing|checkout|subscriptions?|plans?|tiers?)\b/i],
  ["invoices", /\b(invoices?|payments?|payment_intents?)\b/i],
  ["reports", /\b(reports?|analytics|dashboard|metrics)\b/i],
  ["admin", /\b(admin|manage|management|privileged)\b/i],
  ["tenant", /\b(tenantId|organizationId|orgId|workspaceId|accountId)\b/i],
  ["files", /\b(files?|uploads?|attachments?|documents?)\b/i],
  ["secrets", /\b(secret|token|apiKey|password|credential)\b/i],
  ["payments", /\b(stripe|checkout|payment|charge|refund|transfer)\b/i],
  ["projects", /\b(projects?)\b/i],
];

const SINK_PATTERNS: Array<[SecuritySinkKind, RegExp]> = [
  [
    DATABASE_WRITE_ID,
    /\.(insert|create|createMany|update|updateMany|upsert|delete|deleteMany)\s*\(|\b(createRecord|insertRecord|updateRecord|deleteRecord|saveRecord)\s*\(/i,
  ],
  [
    "database_read",
    /\.(findUnique|findFirst|findMany|select)\s*\(|\bquery\s*\(/i,
  ],
  [
    "object_lookup",
    /\.(findUnique|findFirst|update|delete)\s*\(|\.eq\s*\(\s*["'`](id|documentId|projectId|recordId|resourceId)["'`]/i,
  ],
  [
    "payment_action",
    /\bstripe\.(checkout\.sessions|paymentIntents|charges|refunds|transfers)\.create\s*\(|\b(createRecord|insertRecord)\s*\(\s*["'`](checkout_sessions|payments|invoices|subscriptions)["'`]/i,
  ],
  [
    "ai_call",
    /\b(openai|anthropic|groq)\.|generateText\s*\(|generateObject\s*\(|streamText\s*\(/i,
  ],
  [
    "email_send",
    /\b(resend\.emails\.send|sendgrid\.send|postmark\.sendEmail|nodemailer\.sendMail)\s*\(/i,
  ],
  ["sms_send", /\btwilio\.messages\.create\s*\(/i],
  [
    "file_upload",
    /\.(upload|put)\s*\(|\b(req|request)\.(formData|body|arrayBuffer)\b/i,
  ],
  [
    "secret_exposure",
    /\bNEXT_PUBLIC_[A-Z0-9_]*(SECRET|TOKEN|KEY)\b|process\.env\.[A-Z0-9_]*(SECRET|TOKEN|KEY)/i,
  ],
  [
    "webhook_processing",
    /\/webhook|constructEvent\s*\(|handleStripeEvent\s*\(|stripe-signature/i,
  ],
];

const CLIENT_FIELD_RE =
  /\b(body|input|parsed)\s*\.\s*([a-zA-Z0-9_$]+)|searchParams\.get\s*\(\s*["'`]([a-zA-Z0-9_$-]+)["'`]\s*\)|formData\.get\s*\(\s*["'`]([a-zA-Z0-9_$-]+)["'`]\s*\)/g;

const SERVER_TRUSTED_FIELD_RE =
  /\b(user|session\.user|currentUser|authUser)\s*\.\s*([a-zA-Z0-9_$]+)|process\.env\.([A-Z0-9_]+)/g;

function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}

function collectClientControlledFields(content: string): string[] {
  const fields: string[] = [];

  for (const match of content.matchAll(CLIENT_FIELD_RE)) {
    const field = match[2] ?? match[3] ?? match[4];
    if (field) fields.push(field);
  }

  return unique(fields).sort();
}

function collectServerTrustedFields(content: string): string[] {
  const fields: string[] = [];

  for (const match of content.matchAll(SERVER_TRUSTED_FIELD_RE)) {
    const field = match[2] ?? match[3];
    if (field) fields.push(field);
  }

  return unique(fields).sort();
}

function inferAuth(file: ClassifiedFile): SecurityContext["auth"] {
  const evidence: string[] = [];

  if (FAKE_AUTH_RE.test(file.content)) {
    evidence.push("Fake or optional auth-looking helper was found.");
    return {
      hasAuthSignal: false,
      source: "inline",
      strength: "fake",
      evidence,
    };
  }

  if (AUTH_CALL_RE.test(file.content)) {
    evidence.push("Inline auth-looking call was found.");
    return {
      hasAuthSignal: true,
      source: "inline",
      strength: "strong",
      evidence,
    };
  }

  return {
    hasAuthSignal: false,
    source: "none",
    strength: "none",
    evidence,
  };
}

function inferInput(
  file: ClassifiedFile,
  deepContext?: AuditV2DeepAnalysisContext,
): SecurityContext["input"] {
  const validationEvidence: string[] = [];
  let hasStrongValidation = false;

  const sourceFile = deepContext?.getSourceFileForPath(file.path);

  if (sourceFile) {
    const validationModel = analyzeValidationModel(sourceFile, {
      filePath: file.path,
    });

    hasStrongValidation = validationModel.guards.some((guard) => {
      return guard.strength === "strong";
    });

    if (hasStrongValidation) {
      validationEvidence.push(
        "Strong validation signal found by validation model.",
      );
    }
  } else {
    hasStrongValidation =
      /\.parse\s*\(|\.safeParse\s*\(|z\.object\s*\(|Joi\.object\s*\(|yup\.object\s*\(/.test(
        file.content,
      );

    if (hasStrongValidation) {
      validationEvidence.push(
        "Strong validation-looking signal found by fast scan.",
      );
    }
  }

  return {
    readsRequestBody: REQUEST_BODY_RE.test(file.content),
    readsRouteParams: ROUTE_PARAMS_RE.test(file.content),
    readsSearchParams: SEARCH_PARAMS_RE.test(file.content),
    hasStrongValidation,
    validationEvidence,
  };
}

function containsSensitiveDataSignal(
  file: ClassifiedFile,
  kind: SensitiveDataKind,
  pattern: RegExp,
): boolean {
  if (pattern.test(file.path)) {
    return true;
  }

  if (!pattern.test(file.content)) {
    return false;
  }

  if (kind !== "users") {
    return true;
  }

  const contentWithoutAiMessageRoles = file.content.replace(
    /\brole\s*:\s*["'`](?:user|assistant|system|developer|tool)["'`]/gi,
    "",
  );

  return pattern.test(contentWithoutAiMessageRoles);
}

function inferDataSensitivity(
  file: ClassifiedFile,
): SecurityContext["dataSensitivity"] {
  const kinds: SensitiveDataKind[] = [];
  const evidence: string[] = [];

  for (const [kind, pattern] of SENSITIVE_DATA_PATTERNS) {
    if (containsSensitiveDataSignal(file, kind, pattern)) {
      kinds.push(kind);
      evidence.push(`${kind} signal found in path or content.`);
    }
  }

  return {
    exposesSensitiveData: kinds.length > 0,
    kinds: unique(kinds).sort(),
    evidence,
  };
}

function isExternalProviderCreateCall(content: string): boolean {
  return (
    /\b(?:openai|groq)\.chat\.completions\.create\s*\(/i.test(content) ||
    /\bopenai\.responses\.create\s*\(/i.test(content) ||
    /\banthropic\.messages\.create\s*\(/i.test(content) ||
    /\bstripe\.(?:checkout\.sessions|paymentIntents|charges|refunds|transfers)\.create\s*\(/i.test(
      content,
    ) ||
    /\b(?:resend\.emails|twilio\.messages)\.create\s*\(/i.test(content)
  );
}

function containsDatabaseWriteSignal(content: string): boolean {
  const databaseWritePattern =
    /\.(?:insert|create|createMany|update|updateMany|upsert|delete|deleteMany)\s*\(|\b(?:createRecord|insertRecord|updateRecord|deleteRecord|saveRecord)\s*\(/gi;

  for (const match of content.matchAll(databaseWritePattern)) {
    const matchIndex = match.index ?? 0;
    const nearbyStart = Math.max(0, matchIndex - THRESHOLD_120);
    const nearbyEnd = Math.min(
      content.length,
      matchIndex + match[0].length + THRESHOLD_40,
    );
    const nearbyText = content.slice(nearbyStart, nearbyEnd);

    if (
      match[0].toLowerCase().includes("create") &&
      isExternalProviderCreateCall(nearbyText)
    ) {
      continue;
    }

    return true;
  }

  return false;
}

function inferSinks(file: ClassifiedFile): SecurityContext["sinks"] {
  const kinds: SecuritySinkKind[] = [];
  const evidence: string[] = [];

  for (const [kind, pattern] of SINK_PATTERNS) {
    const matched =
      kind === DATABASE_WRITE_ID
        ? containsDatabaseWriteSignal(file.content)
        : pattern.test(file.content) || pattern.test(file.path);

    if (matched) {
      kinds.push(kind);
      evidence.push(`${kind} sink signal found.`);
    }
  }

  return {
    kinds: unique(kinds).sort(),
    evidence,
  };
}

function inferOwnership(
  file: ClassifiedFile,
  deepContext?: AuditV2DeepAnalysisContext,
): SecurityContext["ownership"] {
  const sourceFile = deepContext?.getSourceFileForPath(file.path);

  if (sourceFile) {
    const ownershipModel = analyzeOwnershipModel(sourceFile, {
      filePath: file.path,
    });

    const ownershipKinds = unique(
      ownershipModel.ownershipSignals.map((signal) => signal.kind),
    ).sort();

    const requestControlledAccesses = ownershipModel.objectAccessSignals.filter(
      (signal) => signal.usesRequestControlledId,
    );

    const riskyAccesses = ownershipModel.risks;

    const evidence: string[] = [];

    if (requestControlledAccesses.length > 0) {
      evidence.push(
        `Request-controlled object access found on line(s): ${requestControlledAccesses
          .map((signal) => signal.line)
          .join(", ")}.`,
      );
    }

    if (ownershipKinds.length > 0) {
      evidence.push(`Ownership scope detected: ${ownershipKinds.join(", ")}.`);
    } else {
      evidence.push(
        "No user, owner, tenant, organization, account, or workspace scope was detected.",
      );
    }

    if (riskyAccesses.length > 0) {
      evidence.push(
        `Risky unscoped object access found on line(s): ${riskyAccesses
          .map((risk) => risk.line)
          .join(", ")}.`,
      );
    }

    return {
      hasOwnershipScope: ownershipKinds.length > 0,
      ownershipKinds,
      usesRequestControlledId: requestControlledAccesses.length > 0,
      riskyObjectAccess: riskyAccesses.length > 0,
      riskLines: riskyAccesses.map((risk) => risk.line),
      evidence,
    };
  }

  const hasOwnershipScope =
    /\b(userId|user_id|ownerId|owner_id|tenantId|tenant_id|organizationId|organization_id|orgId|org_id|workspaceId|workspace_id|accountId|account_id)\b/i.test(
      file.content,
    );

  const usesRequestControlledId =
    /\b(params|body|input|parsed|ctx\.params|context\.params)\s*\.\s*[a-zA-Z0-9_$]*id\b/i.test(
      file.content,
    ) ||
    /\.eq\s*\(\s*["'`](id|documentId|projectId|recordId|resourceId)["'`]\s*,\s*(params|body|input|parsed|ctx|context)\./i.test(
      file.content,
    );

  const riskyObjectAccess =
    usesRequestControlledId &&
    !hasOwnershipScope &&
    /\.(findUnique|findFirst|findMany|update|updateMany|delete|deleteMany|single|maybeSingle)\s*\(/i.test(
      file.content,
    );

  const evidence: string[] = [];

  if (usesRequestControlledId) {
    evidence.push("Request-controlled object ID detected by fast scan.");
  }

  if (hasOwnershipScope) {
    evidence.push("Ownership scope-looking field detected by fast scan.");
  } else {
    evidence.push("No ownership scope-looking field detected by fast scan.");
  }

  if (riskyObjectAccess) {
    evidence.push("Potential unscoped object access detected by fast scan.");
  }

  return {
    hasOwnershipScope,
    ownershipKinds: [],
    usesRequestControlledId,
    riskyObjectAccess,
    riskLines: [],
    evidence,
  };
}

const ADMIN_INTENT_RE =
  /\b(admin|deleteUser|banUser|suspendUser|manageUsers|impersonate|grantRole|revokeRole|setRole|isAdmin|requireAdmin|assertAdmin|checkAdmin)\b/i;

const ROLE_CHECK_RE =
  /\b(requireAdmin|assertAdmin|checkAdmin|requireRole|assertRole|hasRole|canManage|canAdmin|isAdmin)\s*\(|\b(user|session\.user|currentUser|authUser)\.(role|isAdmin|permissions)\b/i;

const TRUSTED_ENTITLEMENT_RE =
  /\b(session\.user|user|currentUser|authUser)\.(role|plan|tier|subscription|isAdmin|permissions)\b|\b(getUserRole|getUserPlan|getSubscription|getEntitlements|requireAdmin|requireRole)\s*\(|\bdb\.[a-zA-Z0-9_$]+\.(findUnique|findFirst)\s*\([^)]*(role|plan|tier|subscription|permissions)/is;

const CLIENT_ENTITLEMENT_FIELD_RE =
  /\b(body|input|parsed)\s*\.\s*(role|plan|tier|subscription|isAdmin|isPro|permissions|amount|priceId|userId|customerId)\b|searchParams\.get\s*\(\s*["'`](role|plan|tier|subscription|isAdmin|isPro|priceId|userId|customerId)["'`]\s*\)|formData\.get\s*\(\s*["'`](role|plan|tier|subscription|isAdmin|isPro|priceId|userId|customerId)["'`]\s*\)/gi;

function collectClientEntitlementFields(content: string): string[] {
  const fields: string[] = [];

  for (const match of content.matchAll(CLIENT_ENTITLEMENT_FIELD_RE)) {
    const text = match[0];
    const fieldMatch =
      text.match(
        /\.(role|plan|tier|subscription|isAdmin|isPro|permissions|amount|priceId|userId|customerId)\b/i,
      ) ??
      text.match(
        /["'`](role|plan|tier|subscription|isAdmin|isPro|priceId|userId|customerId)["'`]/i,
      );

    if (fieldMatch?.[1]) fields.push(fieldMatch[1]);
  }

  return unique(fields).sort();
}

function collectTrustedEntitlementFields(content: string): string[] {
  const fields: string[] = [];

  const trustedFieldRe =
    /\b(session\.user|user|currentUser|authUser)\.(role|plan|tier|subscription|isAdmin|permissions)\b/gi;

  for (const match of content.matchAll(trustedFieldRe)) {
    if (match[2]) fields.push(match[2]);
  }

  if (
    /\bgetUserRole\s*\(|\brequireRole\s*\(|\brequireAdmin\s*\(/i.test(content)
  ) {
    fields.push("role");
  }

  if (
    /\bgetUserPlan\s*\(|\bgetSubscription\s*\(|\bgetEntitlements\s*\(/i.test(
      content,
    )
  ) {
    fields.push("plan");
    fields.push("subscription");
  }

  return unique(fields).sort();
}

function inferAuthorization(
  file: ClassifiedFile,
): SecurityContext["authorization"] {
  const content = file.content;
  const evidence: string[] = [];

  const clientControlledEntitlementFields =
    collectClientEntitlementFields(content);
  const trustedEntitlementFields = collectTrustedEntitlementFields(content);

  const hasAdminIntent =
    ADMIN_INTENT_RE.test(file.path) || ADMIN_INTENT_RE.test(content);
  const hasRoleCheck = ROLE_CHECK_RE.test(content);
  const hasTrustedEntitlementSource = TRUSTED_ENTITLEMENT_RE.test(content);
  const usesClientControlledEntitlement =
    clientControlledEntitlementFields.length > 0;

  if (hasAdminIntent)
    evidence.push("Admin or privileged action intent was detected.");
  if (hasRoleCheck) evidence.push("Role or permission check was detected.");
  if (hasTrustedEntitlementSource)
    evidence.push("Trusted server-side entitlement source was detected.");
  if (usesClientControlledEntitlement) {
    evidence.push(
      `Client-controlled entitlement fields detected: ${clientControlledEntitlementFields.join(", ")}.`,
    );
  }

  return {
    hasAdminIntent,
    hasRoleCheck,
    hasTrustedEntitlementSource,
    usesClientControlledEntitlement,
    clientControlledEntitlementFields,
    trustedEntitlementFields,
    evidence,
  };
}

const WEBHOOK_ROUTE_RE =
  /\/webhook(?:\/|$)|\/webhooks(?:\/|$)|\/stripe\/webhook|\/paddle\/webhook/i;

const RAW_BODY_RE =
  /\b(req|request)\.text\s*\(\s*\)|\b(req|request)\.arrayBuffer\s*\(\s*\)/i;

const JSON_BODY_RE = /\b(req|request)\.json\s*\(\s*\)/i;

const PROVIDER_SIGNATURE_HEADER_RE =
  /stripe-signature|paddle-signature|webhook-signature|x-hub-signature|x-signature/i;

const REAL_WEBHOOK_VERIFICATION_RE =
  /\b(stripe\.webhooks\.constructEvent|constructEvent|verifyWebhook|verifySignature|webhooks\.unwrap|validateWebhookSignature)\s*\(/i;

const FAKE_WEBHOOK_VERIFICATION_RE =
  /\bverifyWebhookSignature\s*\([^)]*\)\s*\{[\s\S]{0,220}\breturn\s+true\b/i;

const CLIENT_COMPONENT_BOUNDARY_RE = /^\s*["']use client["'];?/m;

const SERVER_ONLY_BOUNDARY_RE =
  /import\s+["']server-only["']|from\s+["']server-only["']/;

const PUBLIC_SECRET_RE =
  /\bNEXT_PUBLIC_[A-Z0-9_]*(SECRET|TOKEN|KEY|SERVICE_ROLE)[A-Z0-9_]*\b/i;

const SERVICE_ROLE_RE =
  /\b(SUPABASE_SERVICE_ROLE_KEY|SERVICE_ROLE_KEY|service_role|supabaseAdmin|createAdminClient)\b/i;

function inferBoundary(file: ClassifiedFile): SecurityContext["boundary"] {
  const content = file.content;
  const evidence: string[] = [];

  const isWebhookRoute =
    WEBHOOK_ROUTE_RE.test(file.path) || WEBHOOK_ROUTE_RE.test(content);

  const readsRawBody = RAW_BODY_RE.test(content);
  const readsJsonBody = JSON_BODY_RE.test(content);
  const hasProviderSignatureHeader = PROVIDER_SIGNATURE_HEADER_RE.test(content);
  const hasRealWebhookVerification =
    REAL_WEBHOOK_VERIFICATION_RE.test(content) &&
    readsRawBody &&
    hasProviderSignatureHeader;

  const hasFakeWebhookVerification =
    FAKE_WEBHOOK_VERIFICATION_RE.test(content) ||
    (/\bverifyWebhookSignature\s*\(/i.test(content) &&
      (!readsRawBody || !hasProviderSignatureHeader));

  const hasClientComponentBoundary =
    CLIENT_COMPONENT_BOUNDARY_RE.test(content) ||
    file.roles.some((role) => String(role).toLowerCase().includes("component"));

  const hasServerOnlyBoundary = SERVER_ONLY_BOUNDARY_RE.test(content);
  const exposesPublicSecret = PUBLIC_SECRET_RE.test(content);
  const exposesServiceRole = SERVICE_ROLE_RE.test(content);

  if (isWebhookRoute) evidence.push("Webhook route boundary detected.");
  if (readsRawBody) evidence.push("Raw request body read was detected.");
  if (readsJsonBody) evidence.push("JSON request body read was detected.");
  if (hasProviderSignatureHeader)
    evidence.push("Provider signature header was referenced.");
  if (hasRealWebhookVerification)
    evidence.push("Real webhook verification pattern was detected.");
  if (hasFakeWebhookVerification)
    evidence.push(
      "Fake or incomplete webhook verification pattern was detected.",
    );
  if (hasClientComponentBoundary)
    evidence.push("Client component boundary detected.");
  if (hasServerOnlyBoundary) evidence.push("Server-only boundary detected.");
  if (exposesPublicSecret)
    evidence.push(
      "Publicly exposed secret-like environment variable detected.",
    );
  if (exposesServiceRole)
    evidence.push("Supabase/service-role capability detected.");

  return {
    isWebhookRoute,
    readsRawBody,
    readsJsonBody,
    hasProviderSignatureHeader,
    hasRealWebhookVerification,
    hasFakeWebhookVerification,
    hasClientComponentBoundary,
    hasServerOnlyBoundary,
    exposesPublicSecret,
    exposesServiceRole,
    evidence,
  };
}

export function buildSecurityContext(
  file: ClassifiedFile,
  deepContext?: AuditV2DeepAnalysisContext,
): SecurityContext {
  return {
    filePath: file.path,
    auth: inferAuth(file),
    input: inferInput(file, deepContext),
    dataSensitivity: inferDataSensitivity(file),
    sinks: inferSinks(file),
    trustBoundary: {
      clientControlledFields: collectClientControlledFields(file.content),
      serverTrustedFields: collectServerTrustedFields(file.content),
    },
    ownership: inferOwnership(file, deepContext),
    authorization: inferAuthorization(file),
    boundary: inferBoundary(file),
  };
}

export function hasSink(
  context: SecurityContext,
  kind: SecuritySinkKind,
): boolean {
  return context.sinks.kinds.includes(kind);
}

export function hasSensitiveData(
  context: SecurityContext,
  kind: SensitiveDataKind,
): boolean {
  return context.dataSensitivity.kinds.includes(kind);
}

export function hasOwnershipRisk(context: SecurityContext): boolean {
  return context.ownership.riskyObjectAccess;
}

export function hasOwnershipScope(context: SecurityContext): boolean {
  return context.ownership.hasOwnershipScope;
}

export function hasWebhookBoundaryRisk(context: SecurityContext): boolean {
  return (
    context.boundary.isWebhookRoute &&
    !context.boundary.hasRealWebhookVerification &&
    (context.boundary.readsRawBody || context.boundary.readsJsonBody)
  );
}

export function hasClientSecretBoundaryRisk(context: SecurityContext): boolean {
  return (
    context.boundary.hasClientComponentBoundary &&
    (context.boundary.exposesPublicSecret ||
      context.boundary.exposesServiceRole)
  );
}
