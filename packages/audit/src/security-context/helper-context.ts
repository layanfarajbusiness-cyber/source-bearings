import {
  Node,
  SyntaxKind,
  type CallExpression,
  type FunctionDeclaration,
  type SourceFile,
} from "ts-morph";
import type { ClassifiedFile } from "../types/file-role";
import type { AuditV2DeepAnalysisContext } from "../deep-analysis/deep-analysis-context";
const AUTHORIZATION = "authorization";
const VALIDATION_TEXT = "validation";
const BILLING_ACTION = "billing_action";
const OBJECT_LOOKUP = "object_lookup";
const ENTITLEMENT_TEXT = "entitlement";

export type HelperContextKind =
  | "auth"
  | "validation"
  | "authorization"
  | "entitlement"
  | "ownership"
  | "billing_action"
  | "object_lookup"
  | "unknown";

export type HelperContextStrength =
  | "strong"
  | "weak"
  | "fake"
  | "risky"
  | "unknown";

export type ResolvedHelperContext = {
  helperName: string;
  kind: HelperContextKind;
  strength: HelperContextStrength;
  sourceFilePath?: string;
  line?: number;
  evidence: string[];
};

const AUTH_HELPER_NAME_RE =
  /^(requireUser|requireAuth|requireSession|requireAuthenticatedUser|assertUser|assertAuth|getCurrentUser|getAuthUser|withUser|withAuth|withSession|withAuthenticatedUser|withWorkspace|withPartnerProfile|withCron|createProtectedHandler|protectedHandler)$/;

const ADMIN_HELPER_NAME_RE =
  /^(requireAdmin|assertAdmin|checkAdmin|requireRole|assertRole|hasRole|hasPermission|requirePermission|withAdmin|withWorkspace|withPartnerProfile|withCron|createAdminHandler|adminHandler|withRole|withPermission)$/;

const VALIDATION_HELPER_NAME_RE =
  /^(validate[A-Z].*|parse[A-Z].*|assertValid[A-Z].*|validateInput|validateBody|validateRequest)$/;

const ENTITLEMENT_HELPER_NAME_RE =
  /^(getUserRole|getUserPlan|getSubscription|getEntitlements|requirePlan|requireSubscription)$/;

const BILLING_HELPER_NAME_RE =
  /^(create.*Checkout.*|createCheckout.*|createCheckoutSession.*|create.*CheckoutSession.*|create.*BillingPortal.*|createBillingPortal.*|startCheckout.*|checkout.*|createBilling.*|createBillingRecord.*|createPayment.*|createPaymentIntent.*|createInvoice.*|createSubscription.*|billCustomer.*|chargeCustomer.*|recordPayment.*|insertPayment.*|insertBilling.*|saveBilling.*|savePayment.*)$/i;

const OBJECT_LOOKUP_HELPER_NAME_RE =
  /^(get.*ById|find.*ById|load.*ById|fetch.*ById)$/;

const STRONG_AUTH_RE =
  /\b(auth|getAuth|currentUser|getServerSession|getSession|verifyToken|verifyJwt|auth\.getUser|requireUser|requireAuth|assertAuth|withUser|withAuth|createProtectedHandler)\s*\(/;

const FAKE_AUTH_RE =
  /\b(return\s+null|return\s+true|mockAuth|fakeAuth|optionalUser|maybeUser|requireUserMaybe)\b/i;

const STRONG_VALIDATION_RE =
  /\.parse\s*\(|\.safeParse\s*\(|\bz\.object\s*\(|\bJoi\.object\s*\(|\byup\.object\s*\(/;

const STRONG_FILE_UPLOAD_VALIDATION_RE =
  /\b(file|input)\.type\b[\s\S]{0,700}\b(file|input)\.size\b|\b(file|input)\.size\b[\s\S]{0,700}\b(file|input)\.type\b/i;

const FILE_UPLOAD_REJECTION_RE =
  /throw\s+new\s+Error\s*\(|return\s+Response\.json\s*\([^)]*status\s*:\s*4\d\d/s;

const FILE_UPLOAD_ALLOWLIST_RE =
  /\b(ALLOWED_MIME_TYPES|allowedMimeTypes|allowedTypes|mimeTypes)\b|\.has\s*\(\s*(file|input)\.type\s*\)|\.includes\s*\(\s*(file|input)\.type\s*\)/i;

const FILE_UPLOAD_SIZE_LIMIT_RE =
  /\b(MAX_FILE_SIZE|MAX_FILE_SIZE_BYTES|MAX_UPLOAD_SIZE|maxFileSize|maxSize)\b|\b(file|input)\.size\s*[<>]=?\s*[A-Z_a-z0-9]+/i;

function hasStrongFileUploadValidation(content: string): boolean {
  return (
    STRONG_FILE_UPLOAD_VALIDATION_RE.test(content) &&
    FILE_UPLOAD_ALLOWLIST_RE.test(content) &&
    FILE_UPLOAD_SIZE_LIMIT_RE.test(content) &&
    FILE_UPLOAD_REJECTION_RE.test(content)
  );
}

const WEAK_VALIDATION_RE =
  /\breturn\s+(body|input|data|value)\b|as\s+[A-Za-z0-9_$]+/;

const ROLE_CHECK_RE =
  /\b(role|isAdmin|permissions)\b|\b(requireAdmin|assertAdmin|hasRole|requireRole|hasPermission|requirePermission|withAdmin|withWorkspace|withPartnerProfile|withCron|createAdminHandler)\s*\(/;

const TRUSTED_ENTITLEMENT_RE =
  /\b(session\.user|user|currentUser|authUser)\.(role|plan|tier|subscription|permissions)\b|\bdb\.[a-zA-Z0-9_$]+\.(findUnique|findFirst)\s*\(/s;

const BILLING_ACTION_RE =
  /\bstripe\.(checkout\.sessions|paymentIntents|charges|refunds|transfers)\.create\s*\(|\b(createRecord|insertRecord|updateRecord|upsertRecord|saveRecord)\s*\(\s*["'`](checkout_sessions|checkout|payments|payment_intents|invoices|subscriptions|billing|billing_events|customer_subscriptions)["'`]/i;

const OWNERSHIP_SCOPE_RE =
  /\b(userId|user_id|ownerId|owner_id|tenantId|tenant_id|organizationId|organization_id|orgId|workspaceId|accountId)\b/;

const REQUEST_ID_LOOKUP_RE =
  /\b(id|documentId|projectId|recordId|resourceId)\b|\.eq\s*\(\s*["'`](id|documentId|projectId|recordId|resourceId)["'`]/i;

export function resolveCalledHelperContexts(
  file: ClassifiedFile,
  deepContext?: AuditV2DeepAnalysisContext,
): ResolvedHelperContext[] {
  if (!deepContext) {
    return resolveHelpersByFastScan(file);
  }

  const sourceFile = deepContext.getSourceFileForPath(file.path);

  if (!sourceFile) {
    return resolveHelpersByFastScan(file);
  }

  const results: ResolvedHelperContext[] = [];

  for (const call of sourceFile.getDescendantsOfKind(
    SyntaxKind.CallExpression,
  )) {
    const helperName = getSimpleCallName(call);

    if (!helperName || !looksSecurityRelevantHelper(helperName)) {
      continue;
    }

    results.push(
      resolveHelper({
        helperName,
        call,
        currentFile: file,
        deepContext,
      }),
    );
  }

  return dedupeHelpers(normalizeBillingHelperStrength(results));
}

export function hasStrongResolvedAuthHelper(
  file: ClassifiedFile,
  deepContext?: AuditV2DeepAnalysisContext,
): boolean {
  return resolveCalledHelperContexts(file, deepContext).some(
    (helper) => helper.kind === "auth" && helper.strength === "strong",
  );
}

export function hasStrongResolvedAuthorizationHelper(
  file: ClassifiedFile,
  deepContext?: AuditV2DeepAnalysisContext,
): boolean {
  return resolveCalledHelperContexts(file, deepContext).some(
    (helper) => helper.kind === AUTHORIZATION && helper.strength === "strong",
  );
}

export function hasStrongResolvedValidationHelper(
  file: ClassifiedFile,
  deepContext?: AuditV2DeepAnalysisContext,
): boolean {
  return resolveCalledHelperContexts(file, deepContext).some(
    (helper) => helper.kind === VALIDATION_TEXT && helper.strength === "strong",
  );
}

export function hasFakeResolvedAuthHelper(
  file: ClassifiedFile,
  deepContext?: AuditV2DeepAnalysisContext,
): boolean {
  return resolveCalledHelperContexts(file, deepContext).some(
    (helper) => helper.kind === "auth" && helper.strength === "fake",
  );
}

export function hasRiskyResolvedBillingHelper(
  file: ClassifiedFile,
  deepContext?: AuditV2DeepAnalysisContext,
): boolean {
  return resolveCalledHelperContexts(file, deepContext).some(
    (helper) => helper.kind === BILLING_ACTION && helper.strength === "risky",
  );
}

export function hasRiskyResolvedObjectLookupHelper(
  file: ClassifiedFile,
  deepContext?: AuditV2DeepAnalysisContext,
): boolean {
  return resolveCalledHelperContexts(file, deepContext).some(
    (helper) => helper.kind === OBJECT_LOOKUP && helper.strength === "risky",
  );
}

function resolveHelper(input: {
  helperName: string;
  call: CallExpression;
  currentFile: ClassifiedFile;
  deepContext: AuditV2DeepAnalysisContext;
}): ResolvedHelperContext {
  const implementation = findHelperImplementation(
    input.helperName,
    input.currentFile,
    input.deepContext,
  );

  const kind = inferHelperKind(input.helperName);
  const evidence: string[] = [`Helper call detected: ${input.helperName}().`];

  if (!implementation) {
    evidence.push(
      "Helper implementation was not resolved through the current project files.",
    );
    return {
      helperName: input.helperName,
      kind,
      strength: inferUnknownImplementationStrength(input.helperName, kind),
      line: input.call.getStartLineNumber(),
      evidence,
    };
  }

  const text = implementation.node.getText();
  evidence.push(
    `Helper implementation resolved in ${implementation.file.path}.`,
  );

  return {
    helperName: input.helperName,
    kind,
    strength: inferHelperStrength(kind, text),
    sourceFilePath: implementation.file.path,
    line: implementation.node.getStartLineNumber(),
    evidence: [...evidence, ...buildImplementationEvidence(kind, text)],
  };
}

function findHelperImplementation(
  helperName: string,
  currentFile: ClassifiedFile,
  deepContext: AuditV2DeepAnalysisContext,
): {
  file: ClassifiedFile;
  sourceFile: SourceFile;
  node: FunctionDeclaration | Node;
} | null {
  for (const file of deepContext.files) {
    const sourceFile = deepContext.getSourceFileForPath(file.path);

    if (!sourceFile) {
      continue;
    }

    const fn = sourceFile.getFunction(helperName);
    if (fn) {
      return { file, sourceFile, node: fn };
    }

    const variable = sourceFile.getVariableDeclaration(helperName);
    if (variable) {
      return { file, sourceFile, node: variable };
    }

    const exported = sourceFile.getExportedDeclarations().get(helperName)?.[0];
    if (exported) {
      return { file, sourceFile, node: exported };
    }
  }

  return null;
}

function inferHelperKind(helperName: string): HelperContextKind {
  if (ADMIN_HELPER_NAME_RE.test(helperName)) return AUTHORIZATION;
  if (AUTH_HELPER_NAME_RE.test(helperName)) return "auth";
  if (VALIDATION_HELPER_NAME_RE.test(helperName)) return VALIDATION_TEXT;
  if (ENTITLEMENT_HELPER_NAME_RE.test(helperName)) return ENTITLEMENT_TEXT;
  if (BILLING_HELPER_NAME_RE.test(helperName)) return BILLING_ACTION;
  if (OBJECT_LOOKUP_HELPER_NAME_RE.test(helperName)) return OBJECT_LOOKUP;

  return "unknown";
}

function inferHelperStrength(
  kind: HelperContextKind,
  implementationText: string,
): HelperContextStrength {
  switch (kind) {
    case "auth":
      if (FAKE_AUTH_RE.test(implementationText)) return "fake";
      if (STRONG_AUTH_RE.test(implementationText)) return "strong";
      return "weak";

    case VALIDATION_TEXT:
      if (
        STRONG_VALIDATION_RE.test(implementationText) ||
        hasStrongFileUploadValidation(implementationText)
      )
        return "strong";
      if (WEAK_VALIDATION_RE.test(implementationText)) return "weak";
      return "unknown";

    case AUTHORIZATION:
      if (ROLE_CHECK_RE.test(implementationText)) return "strong";
      return "weak";

    case ENTITLEMENT_TEXT:
      if (TRUSTED_ENTITLEMENT_RE.test(implementationText)) return "strong";
      return "weak";

    case BILLING_ACTION:
      if (BILLING_ACTION_RE.test(implementationText)) return "risky";
      return "unknown";

    case OBJECT_LOOKUP:
      if (
        REQUEST_ID_LOOKUP_RE.test(implementationText) &&
        !OWNERSHIP_SCOPE_RE.test(implementationText)
      ) {
        return "risky";
      }
      if (OWNERSHIP_SCOPE_RE.test(implementationText)) return "strong";
      return "unknown";

    default:
      return "unknown";
  }
}

function inferUnknownImplementationStrength(
  helperName: string,
  kind: HelperContextKind,
): HelperContextStrength {
  if (kind === "auth" && /Maybe|Optional|Mock|Fake/i.test(helperName))
    return "fake";
  if (kind === VALIDATION_TEXT) return "unknown";
  if (kind === BILLING_ACTION) return "risky";
  return "unknown";
}

function buildImplementationEvidence(
  kind: HelperContextKind,
  implementationText: string,
): string[] {
  const evidence: string[] = [];

  if (kind === "auth") {
    if (STRONG_AUTH_RE.test(implementationText))
      evidence.push("Auth helper contains strong auth/session/token signal.");
    if (FAKE_AUTH_RE.test(implementationText))
      evidence.push("Auth helper contains fake or optional-auth signal.");
  }

  if (kind === VALIDATION_TEXT) {
    if (
      STRONG_VALIDATION_RE.test(implementationText) ||
      hasStrongFileUploadValidation(implementationText)
    )
      evidence.push(
        "Validation helper contains schema parse/safeParse/object schema signal.",
      );
    if (WEAK_VALIDATION_RE.test(implementationText))
      evidence.push(
        "Validation helper appears to return/cast input without strong runtime schema validation.",
      );
  }

  if (kind === AUTHORIZATION && ROLE_CHECK_RE.test(implementationText)) {
    evidence.push(
      "Authorization helper contains role or permission check signal.",
    );
  }

  if (
    kind === ENTITLEMENT_TEXT &&
    TRUSTED_ENTITLEMENT_RE.test(implementationText)
  ) {
    evidence.push(
      "Entitlement helper appears to read trusted server-side entitlement data.",
    );
  }

  if (kind === BILLING_ACTION && BILLING_ACTION_RE.test(implementationText)) {
    evidence.push(
      "Billing helper performs checkout/payment/subscription write action.",
    );
  }

  if (kind === OBJECT_LOOKUP) {
    if (REQUEST_ID_LOOKUP_RE.test(implementationText))
      evidence.push("Object lookup helper uses object ID lookup.");
    if (OWNERSHIP_SCOPE_RE.test(implementationText))
      evidence.push("Object lookup helper includes ownership scope signal.");
    else
      evidence.push(
        "Object lookup helper has no visible ownership scope signal.",
      );
  }

  return evidence;
}

function resolveHelpersByFastScan(
  file: ClassifiedFile,
): ResolvedHelperContext[] {
  const helpers: ResolvedHelperContext[] = [];
  const callNames = [
    ...file.content.matchAll(/\b([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/g),
  ]
    .map((match) => match[1])
    .filter((name): name is string => Boolean(name))
    .filter(looksSecurityRelevantHelper);

  for (const helperName of [...new Set(callNames)]) {
    const kind = inferHelperKind(helperName);
    helpers.push({
      helperName,
      kind,
      strength: inferUnknownImplementationStrength(helperName, kind),
      evidence: [
        `Helper call detected by fast scan: ${helperName}().`,
        "No AST/import implementation resolution was available.",
      ],
    });
  }

  return normalizeBillingHelperStrength(helpers);
}

function looksSecurityRelevantHelper(helperName: string): boolean {
  return (
    AUTH_HELPER_NAME_RE.test(helperName) ||
    ADMIN_HELPER_NAME_RE.test(helperName) ||
    VALIDATION_HELPER_NAME_RE.test(helperName) ||
    ENTITLEMENT_HELPER_NAME_RE.test(helperName) ||
    BILLING_HELPER_NAME_RE.test(helperName) ||
    OBJECT_LOOKUP_HELPER_NAME_RE.test(helperName)
  );
}

function getSimpleCallName(call: CallExpression): string | null {
  const expression = call.getExpression();

  if (Node.isIdentifier(expression)) {
    return expression.getText();
  }

  const text = expression.getText();
  const match = text.match(/\.([A-Za-z_$][A-Za-z0-9_$]*)$/);

  return match?.[1] ?? null;
}

function normalizeBillingHelperStrength(
  helpers: ResolvedHelperContext[],
): ResolvedHelperContext[] {
  return helpers.map((helper) => {
    if (helper.kind !== BILLING_ACTION) {
      return helper;
    }

    return {
      ...helper,
      strength: "risky",
      evidence: [
        ...helper.evidence,
        "Billing/payment helper context: helper is treated as risky unless a server-trusted entitlement source and abuse controls are visible.",
      ],
    };
  });
}

function dedupeHelpers(
  helpers: ResolvedHelperContext[],
): ResolvedHelperContext[] {
  const seen = new Set<string>();

  return helpers.filter((helper) => {
    const key = `${helper.helperName}:${helper.kind}:${helper.strength}:${helper.sourceFilePath ?? ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
