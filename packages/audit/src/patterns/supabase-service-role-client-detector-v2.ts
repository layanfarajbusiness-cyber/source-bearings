import {
  Node,
  SyntaxKind,
  type CallExpression,
  type Expression,
  type SourceFile,
} from "ts-morph";
import {
  createAstProjectFromFiles,
  getSourceFile,
  isAstSupportedFile,
} from "../ast/ast-project";
import { getImportMatches, hasUseDirective } from "../ast/ast-node-utils";
import { FileRole, type ClassifiedFile } from "../types/file-role";
import type { AuditV2DeepAnalysisContext } from "../deep-analysis/deep-analysis-context";
import {
  explainImportChain,
  type ClientBoundaryRisk,
} from "../graph/client-boundary";
import {
  buildSecurityContext,
  hasClientSecretBoundaryRisk,
} from "../security-context/security-context";
import type {
  AuditV2DetectionResult,
  AuditV2PatternDetector,
} from "./detector-contract";
const PATTERN_ID = "P15-V2";
const RULE_ID = "SEC-SUPABASE-SERVICE-ROLE-MISUSE-001";
const PROCESS_ENV_TEXT = "process.env";
const IMPORT_META_ENV = "import.meta.env";
const SERVICE_ROLE = "service_role";

type SupabaseSeverity = NonNullable<AuditV2DetectionResult["severity"]>;
type SupabaseConfidence = NonNullable<AuditV2DetectionResult["confidence"]>;

const SAFE_FILE_PATH_RE =
  /(?:^|\/)(?:docs?|documentation|tests?|__tests__|fixtures?|examples?|mocks?|generated|__generated__|migrations?|seeds?|sql)(?:\/|$)|(?:^|\/)README(?:\.[a-z0-9]+)?$|\.(?:test|spec|stories|d)\.[cm]?[jt]sx?$|\.env\.(?:example|sample|template|schema)$/i;

const PUBLIC_SERVICE_ROLE_ENV_RE =
  /\b(?:NEXT_PUBLIC|VITE|REACT_APP|PUBLIC|EXPO_PUBLIC|NUXT_PUBLIC)_SUPABASE_(?:SERVICE_ROLE|SERVICE|SECRET|ADMIN)_KEY\b/i;

const SERVICE_ROLE_ENV_RE =
  /\b(?:SUPABASE_SERVICE_ROLE_KEY|SUPABASE_SERVICE_KEY|SUPABASE_SECRET_KEY|SUPABASE_ADMIN_KEY|SUPABASE_SERVICE_ROLE|SERVICE_ROLE_KEY|SUPABASE_SERVICE_ROLE)\b/i;

const SERVICE_ROLE_LITERAL_RE =
  /\b(?:sb_secret_[A-Za-z0-9_-]{8,}|service_role|service-role|serviceRoleKey|service_role_key|supabaseAdmin|supabaseServiceRole|serviceRoleClient|adminSupabase|createAdminClient|createServiceRoleClient|getSupabaseAdmin|getServiceSupabase(?:Key)?|bypassRlsClient)\b/i;

const SAFE_PUBLIC_SUPABASE_KEY_RE =
  /\b(?:NEXT_PUBLIC_SUPABASE_ANON_KEY|VITE_SUPABASE_ANON_KEY|REACT_APP_SUPABASE_ANON_KEY|SUPABASE_ANON_KEY|sb_publishable_[A-Za-z0-9_-]+|anonKey|publishableKey)\b/i;

const SERVER_ONLY_RE =
  /\bimport\s+["']server-only["']|\bserverOnly\s*\(|\bassertServerOnly\s*\(/i;

const CLIENT_SURFACE_RE =
  /["']use client["']|\bwindow\.|\bdocument\.|\blocalStorage\b|\bsessionStorage\b/i;

const REQUEST_SURFACE_RE =
  /\bexport\s+async\s+function\s+(?:GET|POST|PUT|PATCH|DELETE)\b|\bpublicProcedure\b|\bresolver\s*[:=]|\bapp\.(?:get|post|put|patch|delete)\s*\(|\b(?:fastify|router)\.(?:get|post|put|patch|delete)\s*\(|\bnew\s+Hono\b|\bEdgeRuntime\b|\bDeno\.serve\b|\bRequest\b|\bNextRequest\b|["']use server["']/i;

const SERVICE_ROLE_CREATE_CLIENT_RE =
  /\bcreate(?:Server)?Client\s*\([\s\S]{0,300}?(?:SUPABASE_SERVICE_ROLE_KEY|SUPABASE_SERVICE_KEY|SUPABASE_SECRET_KEY|SUPABASE_ADMIN_KEY|SERVICE_ROLE_KEY|sb_secret_|serviceRoleKey|service_role_key|service_role|eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,})[\s\S]{0,180}?\)/i;

const SERVICE_ROLE_CLIENT_USE_RE =
  /\b(?:supabaseAdmin|supabaseServiceRole|serviceRoleClient|adminSupabase|adminClient|serviceClient|bypassRlsClient|elevatedClient|unsafeAdminClient|admin)\s*(?:\.|\n\s*\.)(?:from|rpc|auth\.admin|storage)\b/i;

const SUPABASE_AUTH_ADMIN_RE =
  /\b(?:supabaseAdmin|supabaseServiceRole|serviceRoleClient|adminSupabase|adminClient|serviceClient|elevatedClient|unsafeAdminClient|admin|client|supabase)\s*\.\s*auth\s*\.\s*admin\s*\.\s*(?:createUser|deleteUser|updateUserById|generateLink|inviteUserByEmail|getUserById|listUsers)\s*\(/i;

const SUPABASE_STORAGE_RE =
  /\b(?:supabaseAdmin|supabaseServiceRole|serviceRoleClient|adminSupabase|adminClient|serviceClient|elevatedClient|unsafeAdminClient|admin|client|supabase)\s*\.\s*storage\s*\.\s*from\s*\([\s\S]{0,180}?\)\s*\.\s*(?:createSignedUrl|createSignedUrls|remove|download|upload|move|copy)\s*\(/i;

const SUPABASE_DATA_RE =
  /\b(?:supabaseAdmin|supabaseServiceRole|serviceRoleClient|adminSupabase|adminClient|serviceClient|elevatedClient|unsafeAdminClient|admin|client|supabase)\s*\.\s*(?:from|rpc)\s*\([\s\S]{0,180}?\)(?:[\s\S]{0,220}?\.(?:select|insert|update|upsert|delete|rpc|eq|match|in|contains|filter)\s*\()?/i;

const SUPABASE_DELEGATED_CLIENT_RE =
  /\b(?:repository|repo|service|loader|dal|store|model|db)\s*\.\s*(?:withClient|usingClient|forClient|useClient|runWithClient)\s*\(\s*(?:supabaseAdmin|supabaseServiceRole|serviceRoleClient|adminSupabase|adminClient|serviceClient|elevatedClient|unsafeAdminClient|admin|client|supabase)\s*\)/i;

const EXPOSE_KEY_RE =
  /\b(?:Response\.json|NextResponse\.json|return\s+\{|\bwindow\.[A-Za-z0-9_$]*CONFIG|runtimeConfig|publicRuntimeConfig|console\.(?:log|info|warn|error)|logger\.(?:info|warn|error|debug)|analytics\.|telemetry\.|headers?\.set|[A-Za-z_$][\w$]*\.set|URLSearchParams|searchParams\.set|postMessage)\b[\s\S]{0,240}(?:SUPABASE_SERVICE_ROLE_KEY|SUPABASE_SERVICE_KEY|SUPABASE_SECRET_KEY|SUPABASE_ADMIN_KEY|SERVICE_ROLE_KEY|sb_secret_|serviceRoleKey|service_role_key)/i;

const CLIENT_TRUSTED_SCOPE_RE =
  /\b(?:body|req\.body|requestBody|input|payload|params|searchParams|formData)\.(?:get\s*\(\s*["'](?:userId|orgId|organizationId|projectId|tenantId|path|role|permission)["']|(?:userId|orgId|organizationId|projectId|tenantId|path|role|permission)\b)|\b(?:userId|orgId|organizationId|projectId|tenantId|path|role)\s*[:=]\s*(?:body|req\.body|input|payload|params|searchParams|formData)/i;

const REQUIRE_AUTH_ONLY_RE =
  /\b(?:requireAuth|auth|getServerSession|currentUser|getUser|requireUser|requireSession)\s*\(/i;

const STRONG_AUTHZ_RE =
  /\b(?:requireAdmin|requirePermission|requireRole|requireSupportPermission|requireOrgAccess|requireProjectAccess|requireRepositoryAccess|requireObjectAccess|requireStorageObjectAccess|requireOwnership|authorize|policy|can|ability|assertCanAccess|verifyMembership|verifyOrgRole|verifyShareToken|verifyBearerToken|verifyApiKey|protectedAction|authAction|withAuthAction)\s*\(/i;

const WEBHOOK_SIGNATURE_RE =
  /\b(?:verifyWebhookSignature|verifyStripeSignature|verifyGithubSignature|constructEvent|webhooks\.verify|validateSignature)\s*\(/i;

const PROVIDER_MAPPING_RE =
  /\b(?:mapProvider|resolveProvider|lookupProvider|findOrganizationBy|findTenantBy|resolveOrg|resolveTenant|resolveProject|externalIdTo|providerIdTo)\w*\s*\(/i;

const SIGNED_JOB_RE =
  /\b(?:verifySignedJobPayload|verifyJobPayload|validateScopedJob|revalidateAccess|requireJobScope|verifyWorkerToken)\s*\(/i;

const UNRESOLVED_REVIEW_RE =
  /\b(?:customProtected|maybeAuthorized|unknownAuth|maybeAdmin|policyEngine|verifyMaybe|serviceRoleHelper|getServiceSupabase(?:Key)?|bypassRlsClient|withServiceRole|unknownPublicExposure|maybeSession|maybeWebhookSignature|maybeProviderMapping|auditMaybe|scopeMaybe)\b/i;

const SERVICE_ROLE_ENV_NAMES = new Set([
  "SUPABASE_SERVICE_ROLE_KEY",
  "NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY",
  "SERVICE_ROLE_KEY",
  "SUPABASE_SERVICE_KEY",
  "SUPABASE_SECRET_KEY",
  "SUPABASE_ADMIN_KEY",
  "VITE_SUPABASE_SERVICE_ROLE_KEY",
  "REACT_APP_SUPABASE_SERVICE_ROLE_KEY",
  "PUBLIC_SUPABASE_SERVICE_ROLE_KEY",
  "EXPO_PUBLIC_SUPABASE_SERVICE_ROLE_KEY",
  "NUXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY",
]);

function getExpressionEnvironmentName(expression: Expression): string | null {
  if (Node.isNonNullExpression(expression)) {
    return getExpressionEnvironmentName(expression.getExpression());
  }

  if (Node.isAsExpression(expression)) {
    return getExpressionEnvironmentName(expression.getExpression());
  }

  if (Node.isParenthesizedExpression(expression)) {
    return getExpressionEnvironmentName(expression.getExpression());
  }

  if (Node.isPropertyAccessExpression(expression)) {
    const root = expression.getExpression().getText().replace(/\s+/g, "");

    if (root === PROCESS_ENV_TEXT || root === IMPORT_META_ENV) {
      return expression.getName();
    }

    return null;
  }

  if (Node.isElementAccessExpression(expression)) {
    const root = expression.getExpression().getText().replace(/\s+/g, "");

    if (root !== PROCESS_ENV_TEXT && root !== IMPORT_META_ENV) {
      return null;
    }

    const argument = expression.getArgumentExpression();

    if (
      argument &&
      (Node.isStringLiteral(argument) ||
        Node.isNoSubstitutionTemplateLiteral(argument))
    ) {
      return argument.getLiteralText();
    }
  }

  return null;
}

type CredentialOrigin = "service_role" | "safe_public" | "unknown";

function classifyCredentialEnvironmentName(
  environmentName: string,
): CredentialOrigin {
  if (
    /(?:^|_)(?:SUPABASE_)?SERVICE_ROLE_KEY$/i.test(environmentName) ||
    /^NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY$/i.test(environmentName)
  ) {
    return SERVICE_ROLE;
  }

  if (
    /(?:^|_)(?:ANON|PUBLISHABLE|PUBLIC)_?KEY$/i.test(environmentName) ||
    /(?:ANON|PUBLISHABLE)/i.test(environmentName)
  ) {
    return "safe_public";
  }

  return "unknown";
}

function getEnvironmentNameFromExpression(input: Expression): string | null {
  let expression = input;

  while (
    Node.isNonNullExpression(expression) ||
    Node.isAsExpression(expression) ||
    Node.isParenthesizedExpression(expression)
  ) {
    expression = expression.getExpression();
  }

  if (Node.isPropertyAccessExpression(expression)) {
    const root = expression.getExpression().getText().replace(/\s+/g, "");

    if (root === PROCESS_ENV_TEXT || root === IMPORT_META_ENV) {
      return expression.getName();
    }

    return null;
  }

  if (Node.isElementAccessExpression(expression)) {
    const root = expression.getExpression().getText().replace(/\s+/g, "");

    if (root !== PROCESS_ENV_TEXT && root !== IMPORT_META_ENV) {
      return null;
    }

    const argument = expression.getArgumentExpression();

    if (
      argument &&
      (Node.isStringLiteral(argument) ||
        Node.isNoSubstitutionTemplateLiteral(argument))
    ) {
      return argument.getLiteralText();
    }
  }

  return null;
}

function resolveCredentialOrigin(
  input: Expression,
  visitedIdentifiers: Set<string> = new Set(),
): CredentialOrigin {
  let expression = input;

  while (
    Node.isNonNullExpression(expression) ||
    Node.isAsExpression(expression) ||
    Node.isParenthesizedExpression(expression)
  ) {
    expression = expression.getExpression();
  }

  const environmentName = getEnvironmentNameFromExpression(expression);

  if (environmentName) {
    return classifyCredentialEnvironmentName(environmentName);
  }

  if (!Node.isIdentifier(expression)) {
    return "unknown";
  }

  const identifierName = expression.getText();

  if (visitedIdentifiers.has(identifierName)) {
    return "unknown";
  }

  visitedIdentifiers.add(identifierName);

  const declaration = expression
    .getSourceFile()
    .getVariableDeclaration(identifierName);

  if (declaration) {
    const initializer = declaration.getInitializer();

    if (!initializer || !Node.isExpression(initializer)) {
      return "unknown";
    }

    return resolveCredentialOrigin(initializer, visitedIdentifiers);
  }

  return /^(?:supabase)?serviceRoleKey$|^service_role_key$/i.test(
    identifierName,
  )
    ? SERVICE_ROLE
    : "unknown";
}

function expressionUsesServiceRole(expression: Expression): boolean {
  return resolveCredentialOrigin(expression) === SERVICE_ROLE;
}

function getSupabaseCreateClientNames(sourceFile: SourceFile): Set<string> {
  const names = new Set<string>();

  for (const item of getImportMatches(sourceFile)) {
    if (item.moduleSpecifier !== "@supabase/supabase-js") {
      continue;
    }

    if (item.importedName === "createClient") {
      names.add(item.localName);
    }

    if (item.importedName === "*") {
      names.add(`${item.localName}.createClient`);
    }
  }

  return names;
}

function isSupabaseCreateClientCall(
  call: CallExpression,
  acceptedNames: ReadonlySet<string>,
): boolean {
  return acceptedNames.has(call.getExpression().getText());
}

function findDirectClientServiceRoleCall(file: ClassifiedFile): {
  line: number;
  evidence: string;
} | null {
  if (!isAstSupportedFile(file)) {
    return null;
  }

  const astProject = createAstProjectFromFiles([file]);

  const sourceFile = getSourceFile(astProject, file.path);

  if (!sourceFile) {
    return null;
  }

  const isClient =
    hasUseDirective(sourceFile, "use client") ||
    file.roles.includes(FileRole.COMPONENT);

  if (!isClient) {
    return null;
  }

  const createClientNames = getSupabaseCreateClientNames(sourceFile);

  if (createClientNames.size === 0) {
    return null;
  }

  for (const call of sourceFile.getDescendantsOfKind(
    SyntaxKind.CallExpression,
  )) {
    if (!isSupabaseCreateClientCall(call, createClientNames)) {
      continue;
    }

    const args = call.getArguments();

    if (
      !args.some(
        (argument) =>
          Node.isExpression(argument) && expressionUsesServiceRole(argument),
      )
    ) {
      continue;
    }

    return {
      line: call.getStartLineNumber(),
      evidence:
        "AST evidence: a client-reachable Supabase createClient() call receives a service-role environment variable",
    };
  }

  return null;
}

function normalizePath(input: string): string {
  return input
    .replace(/\\/g, "/")
    .replace(/^\.\/+/, "")
    .replace(/^\/+/, "");
}

function lineForIndex(content: string, index: number): number {
  if (index < 0) return 1;

  return content.slice(0, index).split(/\r?\n/).length;
}

function findPattern(content: string, pattern: RegExp): {
  index: number;
  line: number;
  text: string;
} | null {
  const match = pattern.exec(content);

  if (!match || match.index < 0) return null;

  return {
    index: match.index,
    line: lineForIndex(content, match.index),
    text: match[0],
  };
}

function isSafeFile(file: ClassifiedFile): boolean {
  return SAFE_FILE_PATH_RE.test(normalizePath(file.path || file.fileName));
}

function hasServiceRoleSignal(content: string): boolean {
  return (
    SERVICE_ROLE_ENV_RE.test(content) ||
    hasExecutablePublicServiceRoleUse(content, { path: ".ts", fileName: ".ts" } as ClassifiedFile) ||
    SERVICE_ROLE_LITERAL_RE.test(content) ||
    isProvenSupabaseServiceRoleCreateClient(content) ||
    SERVICE_ROLE_CLIENT_USE_RE.test(content) ||
    SUPABASE_AUTH_ADMIN_RE.test(content) ||
    SUPABASE_DELEGATED_CLIENT_RE.test(content)
  );
}

function hasServiceRoleClientUse(content: string): boolean {
  return (
    isProvenSupabaseServiceRoleCreateClient(content) ||
    SERVICE_ROLE_CLIENT_USE_RE.test(content) ||
    SUPABASE_AUTH_ADMIN_RE.test(content) ||
    SUPABASE_STORAGE_RE.test(content) ||
    SUPABASE_DATA_RE.test(content) ||
    SUPABASE_DELEGATED_CLIENT_RE.test(content)
  );
}

function hasSupabaseSdkReference(content: string): boolean {
  return /from\s+["']@supabase\/(?:supabase-js|ssr|auth-helpers-nextjs)["']|require\s*\(\s*["']@supabase\/(?:supabase-js|ssr|auth-helpers-nextjs)["']\s*\)/i.test(
    content,
  );
}

function hasActualServiceRoleCredential(content: string): boolean {
  return (
    SERVICE_ROLE_ENV_RE.test(content) ||
    PUBLIC_SERVICE_ROLE_ENV_RE.test(content) ||
    /\bsb_secret_[A-Za-z0-9_-]{8,}\b/i.test(content) ||
    /\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\b/.test(
      content,
    ) ||
    /\bservice_role\b/i.test(content)
  );
}

function isProvenSupabaseServiceRoleCreateClient(content: string): boolean {
  if (!SERVICE_ROLE_CREATE_CLIENT_RE.test(content)) return false;
  if (!hasSupabaseSdkReference(content)) return false;

  return hasActualServiceRoleCredential(content);
}

function hasExecutablePublicServiceRoleUse(
  content: string,
  file: ClassifiedFile,
): boolean {
  const path = normalizePath(file.path || file.fileName);

  if (/(?:^|\/)\.env(?:\.local|\.production|\.development|\.preview)?$/i.test(path)) {
    return /^\s*(?:NEXT_PUBLIC|VITE|REACT_APP|PUBLIC|EXPO_PUBLIC|NUXT_PUBLIC)_SUPABASE_(?:SERVICE_ROLE|SERVICE|SECRET|ADMIN)_KEY\s*=/im.test(
      content,
    );
  }

  return /\b(?:process\.env|import\.meta\.env)\.(?:NEXT_PUBLIC|VITE|REACT_APP|PUBLIC|EXPO_PUBLIC|NUXT_PUBLIC)_SUPABASE_(?:SERVICE_ROLE|SERVICE|SECRET|ADMIN)_KEY\b|\b(?:process\.env|import\.meta\.env)\[\s*["'](?:NEXT_PUBLIC|VITE|REACT_APP|PUBLIC|EXPO_PUBLIC|NUXT_PUBLIC)_SUPABASE_(?:SERVICE_ROLE|SERVICE|SECRET|ADMIN)_KEY["']\s*\]/i.test(
    content,
  );
}

function isClientSurface(file: ClassifiedFile): boolean {
  return (
    file.roles.includes(FileRole.COMPONENT) ||
    hasUseDirectiveText(file.content, "use client") ||
    CLIENT_SURFACE_RE.test(file.content)
  );
}

function hasUseDirectiveText(content: string, directive: "use client" | "use server"): boolean {
  return new RegExp(String.raw`["']${directive}["']`).test(content);
}

function isRequestReachable(file: ClassifiedFile): boolean {
  const path = normalizePath(file.path || file.fileName);

  return (
    file.roles.includes(FileRole.API_ROUTE) ||
    file.roles.includes(FileRole.SERVER_ACTION) ||
    /(?:^|\/)(?:app|pages|src\/app|src\/pages)\/api\//i.test(path) ||
    /(?:^|\/)(?:route|server-actions|actions|graphql|trpc|rpc|edge)\.[cm]?[jt]sx?$/i.test(path) ||
    REQUEST_SURFACE_RE.test(file.content)
  );
}

function isTrustedOperationalFile(file: ClassifiedFile): boolean {
  const path = normalizePath(file.path || file.fileName);

  return /(?:^|\/)(?:scripts?|cron|maintenance|admin-scripts)(?:\/|$)/i.test(
    path,
  );
}

function isBackgroundWorkSurface(file: ClassifiedFile): boolean {
  const path = normalizePath(file.path || file.fileName);

  return /(?:^|\/)(?:jobs?|workers?|queues?)(?:\/|$)|\b(?:worker|job|queue)\b/i.test(
    `${path}\n${file.content}`,
  );
}

function firstSupabaseOperation(file: ClassifiedFile): {
  index: number;
  line: number;
  operation: string;
  signal: string;
} | null {
  const content = file.content;
  const candidates = [
    { re: EXPOSE_KEY_RE, operation: "service-role key exposure", signal: "service-role key/config exposure" },
    { re: SUPABASE_AUTH_ADMIN_RE, operation: "Supabase auth.admin operation", signal: "auth.admin" },
    { re: SUPABASE_STORAGE_RE, operation: "Supabase storage signed URL or object action", signal: "storage service-role operation" },
    { re: SUPABASE_DATA_RE, operation: "Supabase elevated data access", signal: "service-role client data access" },
    { re: SUPABASE_DELEGATED_CLIENT_RE, operation: "Supabase service-role client delegated to downstream repository", signal: "service-role delegated client" },
    { re: SERVICE_ROLE_CREATE_CLIENT_RE, operation: "Supabase service-role client creation", signal: "service-role createClient" },
    { re: PUBLIC_SERVICE_ROLE_ENV_RE, operation: "public service-role environment exposure", signal: "public service-role env var" },
  ];

  let best: ReturnType<typeof firstSupabaseOperation> = null;

  for (const candidate of candidates) {
    if (
      candidate.re === SERVICE_ROLE_CREATE_CLIENT_RE &&
      !isProvenSupabaseServiceRoleCreateClient(content)
    ) {
      continue;
    }

    if (
      candidate.re === SERVICE_ROLE_CREATE_CLIENT_RE &&
      !isClientSurface(file) &&
      !hasExecutablePublicServiceRoleUse(content, file)
    ) {
      continue;
    }

    if (
      candidate.re === PUBLIC_SERVICE_ROLE_ENV_RE &&
      !hasExecutablePublicServiceRoleUse(content, file)
    ) {
      continue;
    }

    const match = findPattern(content, candidate.re);

    if (!match) continue;

    if (!best || match.index < best.index) {
      best = {
        index: match.index,
        line: match.line,
        operation: candidate.operation,
        signal: candidate.signal,
      };
    }
  }

  return best;
}

function hasStrongAuthzBefore(content: string, operationIndex: number): boolean {
  const before = content.slice(0, operationIndex);

  return STRONG_AUTHZ_RE.test(before);
}

function hasOnlyWeakAuthBefore(content: string, operationIndex: number): boolean {
  const before = content.slice(0, operationIndex);

  return REQUIRE_AUTH_ONLY_RE.test(before) && !STRONG_AUTHZ_RE.test(before);
}

function hasWebhookProtectionBefore(content: string, operationIndex: number): boolean {
  const before = content.slice(0, operationIndex);

  return WEBHOOK_SIGNATURE_RE.test(before) && PROVIDER_MAPPING_RE.test(before);
}

function hasSignedJobProtectionBefore(content: string, operationIndex: number): boolean {
  return SIGNED_JOB_RE.test(content.slice(0, operationIndex));
}

function hasStorageOwnershipBefore(content: string, operationIndex: number): boolean {
  const before = content.slice(0, operationIndex);

  return /\b(?:requireStorageObjectAccess|requireObjectAccess|requireOwnership|verifyStoragePath|assertStorageOwnership|loadStorageObjectForUser|getArtifactForProject|getFileForUser)\s*\(/i.test(
    before,
  );
}

function hasAdminWorkflowProtectionBefore(content: string, operationIndex: number): boolean {
  const before = content.slice(0, operationIndex);

  return /\b(?:requireAdmin|requirePermission|requireSupportPermission|requireRole)\s*\(/i.test(
    before,
  );
}

function hasRequestControlledScope(content: string): boolean {
  return CLIENT_TRUSTED_SCOPE_RE.test(content);
}

function hasServerOnlyProtectedContext(file: ClassifiedFile): boolean {
  return SERVER_ONLY_RE.test(file.content) && !isClientSurface(file) && !isRequestReachable(file);
}

function isSafePublicSupabaseClient(content: string): boolean {
  return (
    SAFE_PUBLIC_SUPABASE_KEY_RE.test(content) &&
    !SERVICE_ROLE_ENV_RE.test(content) &&
    !PUBLIC_SERVICE_ROLE_ENV_RE.test(content) &&
    !/\bsb_secret_[A-Za-z0-9_-]{8,}\b/i.test(content) &&
    !/\bservice_role\b/i.test(content)
  );
}

function isTypeOnlyImportOrSchemaOnly(content: string): boolean {
  return (
    /import\s+type\s+\{[^}]*\}\s+from/i.test(content) &&
    !SERVICE_ROLE_CREATE_CLIENT_RE.test(content) &&
    !SERVICE_ROLE_CLIENT_USE_RE.test(content)
  ) || /\b(?:envSchema|EnvSchema|z\.object)\b[\s\S]{0,300}\bSUPABASE_SERVICE_ROLE_KEY\b/i.test(content);
}

function shouldSuppressProtectedUse(
  file: ClassifiedFile,
  operation: NonNullable<ReturnType<typeof firstSupabaseOperation>>,
): boolean {
  const content = file.content;

  if (isSafePublicSupabaseClient(content)) return true;
  if (isTypeOnlyImportOrSchemaOnly(content)) return true;
  if (hasServerOnlyProtectedContext(file)) return true;

  if (isTrustedOperationalFile(file) && !isRequestReachable(file) && !isClientSurface(file)) {
    return true;
  }

  if (/webhook/i.test(content) || /\/webhooks?\//i.test(normalizePath(file.path || file.fileName))) {
    return hasWebhookProtectionBefore(content, operation.index);
  }

  if (/worker|job|queue/i.test(content) || /\/(?:workers?|jobs?|queues?)\//i.test(normalizePath(file.path || file.fileName))) {
    return hasSignedJobProtectionBefore(content, operation.index);
  }

  if (operation.operation.includes("storage")) {
    return hasStorageOwnershipBefore(content, operation.index);
  }

  if (operation.operation.includes("auth.admin")) {
    return hasAdminWorkflowProtectionBefore(content, operation.index);
  }

  return hasStrongAuthzBefore(content, operation.index);
}

function surfaceTypeFor(file: ClassifiedFile): string {
  const path = normalizePath(file.path || file.fileName);

  if (isClientSurface(file)) return "client-importable module";
  if (file.roles.includes(FileRole.SERVER_ACTION) || hasUseDirectiveText(file.content, "use server")) {
    return "server-action";
  }
  if (file.roles.includes(FileRole.API_ROUTE) || /\/api\//i.test(path)) return "api-route";
  if (/graphql/i.test(path) || /resolver/i.test(file.content)) return "graphql-resolver";
  if (/trpc|publicProcedure/i.test(file.content)) return "trpc-procedure";
  if (/edge|Deno\.serve|EdgeRuntime/i.test(file.content)) return "edge-function";
  if (/\bapp\.(?:get|post|put|patch|delete)\s*\(|\bfastify\./i.test(file.content)) {
    return "framework-route";
  }
  if (isBackgroundWorkSurface(file)) return "worker-or-job";
  if (isTrustedOperationalFile(file)) return "worker-or-script";

  return "server-module";
}

function surfaceFor(file: ClassifiedFile): string {
  const functionMatch = file.content.match(
    /\b(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/,
  );

  if (functionMatch?.[1]) return functionMatch[1];

  const path = normalizePath(file.path || file.fileName);

  return path.includes("/") ? path.split("/").at(-1) ?? path : path;
}

function severityFor(
  file: ClassifiedFile,
  operation: NonNullable<ReturnType<typeof firstSupabaseOperation>>,
): SupabaseSeverity {
  const content = file.content;

  if (
    isClientSurface(file) ||
    PUBLIC_SERVICE_ROLE_ENV_RE.test(content) ||
    EXPOSE_KEY_RE.test(content) ||
    /sb_secret_|auth\.admin|createSignedUrl|deleteUser|createUser|generateLink/i.test(
      content,
    ) ||
    hasRequestControlledScope(content)
  ) {
    return "critical";
  }

  if (operation.operation.includes("auth.admin") || operation.operation.includes("storage")) {
    return "critical";
  }

  if (hasOnlyWeakAuthBefore(content, operation.index)) return "high";

  return isRequestReachable(file) ? "high" : "warning";
}

function confidenceFor(
  file: ClassifiedFile,
  operation: NonNullable<ReturnType<typeof firstSupabaseOperation>>,
): SupabaseConfidence {
  const content = file.content;

  if (UNRESOLVED_REVIEW_RE.test(content)) return "low";

  if (
    isClientSurface(file) ||
    isRequestReachable(file) ||
    PUBLIC_SERVICE_ROLE_ENV_RE.test(content) ||
    operation.operation.includes("auth.admin") ||
    operation.operation.includes("storage")
  ) {
    return "high";
  }

  return "medium";
}

function problemFor(
  operation: NonNullable<ReturnType<typeof firstSupabaseOperation>>,
  confidence: SupabaseConfidence,
): string {
  if (confidence === "low") {
    return `Supabase service-role usage appears near ${operation.operation}, but local analysis cannot prove the server-only or authorization boundary.`;
  }

  return `Supabase ${operation.operation} appears in a client-reachable or request-reachable context without proving server-only isolation and prior authorization before elevated access.`;
}

function missingControlFor(
  file: ClassifiedFile,
  operation: NonNullable<ReturnType<typeof firstSupabaseOperation>>,
): string {
  if (isClientSurface(file) || PUBLIC_SERVICE_ROLE_ENV_RE.test(file.content)) {
    return "server-only isolation from browser/client/public bundles";
  }

  if (operation.operation.includes("auth.admin")) {
    return "admin/support permission before Supabase auth.admin operation";
  }

  if (operation.operation.includes("storage")) {
    return "storage object ownership check before signed URL or storage operation";
  }

  if (/webhook/i.test(file.content)) {
    return "provider signature verification and provider-to-tenant mapping before service-role mutation";
  }

  return "server-only isolation and prior authorization before elevated Supabase access";
}

function formatEvidence(input: {
  file: ClassifiedFile;
  line: number;
  surface: string;
  surfaceType: string;
  supabaseSignal: string;
  operation: string;
  missingControl: string;
  problem: string;
  severity: SupabaseSeverity;
  confidence: SupabaseConfidence;
  details: string[];
}): string {
  return [
    `ruleId: ${RULE_ID}`,
    "title: Supabase service-role client is exposed or used without authorization boundary",
    `surface: ${input.surface}`,
    `surfaceType: ${input.surfaceType}`,
    `supabaseSignal: ${input.supabaseSignal}`,
    `sensitiveOperation: ${input.operation}`,
    `missingControl: ${input.missingControl}`,
    `problem: ${input.problem}`,
    `evidence: ${input.details.join(" | ")}`,
    `severity: ${input.severity}`,
    `confidence: ${input.confidence}`,
    `file: ${normalizePath(input.file.path || input.file.fileName)}`,
    `line: ${input.line}`,
    "recommendation: Keep Supabase service-role and secret keys in server-only modules, never expose them to browser or public runtime config, and use elevated clients only after explicit server-side authorization. Use anon or publishable clients with RLS for normal user operations.",
  ].join("; ");
}

function findingFromOperation(input: {
  file: ClassifiedFile;
  operation: NonNullable<ReturnType<typeof firstSupabaseOperation>>;
  severity?: SupabaseSeverity;
  confidence?: SupabaseConfidence;
  details?: string[];
}): AuditV2DetectionResult {
  const confidence = input.confidence ?? confidenceFor(input.file, input.operation);
  const severity =
    input.severity ?? (confidence === "low" ? "info" : severityFor(input.file, input.operation));
  const problem = problemFor(input.operation, confidence);

  return {
    status: "found",
    patternId: PATTERN_ID,
    severity,
    line: input.operation.line,
    confidence,
    evidence: formatEvidence({
      file: input.file,
      line: input.operation.line,
      surface: surfaceFor(input.file),
      surfaceType: surfaceTypeFor(input.file),
      supabaseSignal: input.operation.signal,
      operation: input.operation.operation,
      missingControl: missingControlFor(input.file, input.operation),
      problem,
      severity,
      confidence,
      details:
        input.details ??
        [
          "service-role or secret Supabase capability was detected",
          "no prior valid server-side authorization boundary was proven",
          "evidence is redacted and does not print the full key value",
        ],
    }),
  };
}

function isSupabaseServiceRoleRisk(risk: ClientBoundaryRisk): boolean {
  return risk.kind === "service_role_reachable_from_client";
}

function riskLine(risk: ClientBoundaryRisk): number {
  return risk.importChain[0]?.line ?? 1;
}

function evidenceFromRisk(risk: ClientBoundaryRisk): string {
  return [
    "AST/import-boundary evidence:",
    `Client entry: ${risk.clientEntryPath}`,
    `Risky file: ${risk.riskyFilePath}`,
    `Reason: ${risk.reason}`,
    "",
    "Import chain:",
    explainImportChain(risk.importChain),
  ].join("\n");
}

function getImportedNamesFromSource(
  content: string,
  importSource: string,
): string[] {
  const names = new Set<string>();
  const escapedSource = importSource.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  const namedImportRe = new RegExp(
    String.raw`import\s*\{([^}]+)\}\s*from\s*["']${escapedSource}["']`,
    "g",
  );

  for (const match of content.matchAll(namedImportRe)) {
    const imported = match[1] ?? "";

    for (const part of imported.split(",")) {
      const cleaned = part.trim();
      if (!cleaned) continue;

      const alias = cleaned.match(/\bas\s+([A-Za-z0-9_$]+)$/)?.[1];
      const direct = cleaned.match(/^([A-Za-z0-9_$]+)/)?.[1];

      if (alias) names.add(alias);
      else if (direct) names.add(direct);
    }
  }

  const defaultImportRe = new RegExp(
    String.raw`import\s+([A-Za-z0-9_$]+)\s+from\s*["']${escapedSource}["']`,
    "g",
  );

  for (const match of content.matchAll(defaultImportRe)) {
    if (match[1]) names.add(match[1]);
  }

  return [...names];
}

function importSourceFromRisk(risk: ClientBoundaryRisk): string | null {
  const firstImport = risk.importChain[0];

  if (!firstImport) return null;

  const maybeSource =
    "source" in firstImport && typeof firstImport.source === "string"
      ? firstImport.source
      : null;

  if (maybeSource) return maybeSource;

  const maybeTo =
    "to" in firstImport && typeof firstImport.to === "string"
      ? firstImport.to
      : null;

  if (maybeTo) return maybeTo;

  return null;
}

function isOnlyUsedAsSafeActionHook(
  content: string,
  importedName: string,
): boolean {
  const usageRe = new RegExp(String.raw`\b${importedName}\b`, "g");
  const useActionRe = new RegExp(
    String.raw`\buseAction\s*\(\s*${importedName}\b`,
  );

  const usages = [...content.matchAll(usageRe)].length;

  // One usage in the import and one usage inside useAction(...) is the common safe pattern.
  return usages <= 2 && useActionRe.test(content);
}

function isProvenServerActionBoundaryRisk(
  risk: ClientBoundaryRisk,
  deepContext: AuditV2DeepAnalysisContext,
): boolean {
  const riskyFilePath = normalizePath(risk.riskyFilePath);
  const riskyFile = deepContext.fileMap?.get(riskyFilePath);

  if (riskyFile?.roles.includes(FileRole.SERVER_ACTION)) {
    return true;
  }

  const sourceFile =
    typeof deepContext.getSourceFileForPath === "function"
      ? deepContext.getSourceFileForPath(riskyFilePath)
      : null;

  return sourceFile ? hasUseDirective(sourceFile, "use server") : false;
}

function isSafeActionClientImportRisk(
  file: ClassifiedFile,
  risk: ClientBoundaryRisk,
): boolean {
  if (
    !file.content.includes('"use client"') &&
    !file.content.includes("'use client'")
  ) {
    return false;
  }

  if (!/\buseAction\s*\(/.test(file.content)) return false;

  const importSource = importSourceFromRisk(risk);
  if (!importSource) return false;

  const importedNames = getImportedNamesFromSource(file.content, importSource);

  return importedNames.some(
    (name) =>
      /Action$/.test(name) && isOnlyUsedAsSafeActionHook(file.content, name),
  );
}

function dedupeFindings(
  findings: AuditV2DetectionResult[],
): AuditV2DetectionResult[] {
  const seen = new Set<string>();
  const out: AuditV2DetectionResult[] = [];

  for (const finding of findings) {
    const key = [finding.patternId, finding.line, finding.confidence].join(
      "::",
    );

    if (seen.has(key)) continue;

    seen.add(key);
    out.push(finding);
  }

  return out;
}

function buildClientServerBoundaryEvidence(
  file: ClassifiedFile,
  baseEvidence: string,
  deepContext?: AuditV2DeepAnalysisContext,
): string {
  const context = buildSecurityContext(file, deepContext);
  const lines = [baseEvidence];

  lines.push("Client/server boundary context:");

  if (context.boundary.hasClientComponentBoundary) {
    lines.push(
      "Client boundary: this file is client-reachable or marked as a client component.",
    );
  } else {
    lines.push(
      "Client boundary: no direct client component marker was detected in this file.",
    );
  }

  if (context.boundary.hasServerOnlyBoundary) {
    lines.push("Server-only boundary: server-only protection was detected.");
  } else {
    lines.push(
      "Server-only boundary: no server-only protection was detected in this file.",
    );
  }

  if (hasClientSecretBoundaryRisk(context)) {
    lines.push(
      "Secret exposure context: public service-role or secret-looking environment variable was detected.",
    );
  }

  if (
    context.boundary.evidence.some((item) =>
      /service-role|service role|SUPABASE_SERVICE_ROLE/i.test(item),
    )
  ) {
    lines.push(
      "Supabase context: Supabase service-role clients can bypass RLS when exposed or used without authorization.",
    );
  }

  if (hasClientSecretBoundaryRisk(context)) {
    lines.push(
      "Risk: privileged server-side Supabase access appears reachable from client/public code.",
    );
  }

  lines.push(
    "Fix direction: keep Supabase service-role clients in server-only modules, import `server-only`, never expose service-role keys through NEXT_PUBLIC variables, and call privileged operations only from authenticated server routes/actions.",
  );

  return lines.join("\\n");
}

function detectWithDeepContext(
  file: ClassifiedFile,
  deepContext: AuditV2DeepAnalysisContext,
): AuditV2DetectionResult[] {
  const filePath = normalizePath(file.path);

  const findings = deepContext.clientBoundary.risks
    .filter(isSupabaseServiceRoleRisk)
    .filter((risk) => risk.clientEntryPath === filePath)
    .filter((risk) => !isProvenServerActionBoundaryRisk(risk, deepContext))
    .filter((risk) => !isSafeActionClientImportRisk(file, risk))
    .map((risk) => {
      const operation = {
        index: 0,
        line: riskLine(risk),
        operation: "client-reachable Supabase service-role client",
        signal: "service-role client import boundary",
      };

      return findingFromOperation({
        file,
        operation,
        severity: "critical",
        confidence: risk.confidence,
        details: [
          buildClientServerBoundaryEvidence(
            file,
            evidenceFromRisk(risk),
            deepContext,
          ),
          "service-role client is reachable through a runtime client import chain",
          "evidence is redacted and does not print the full key value",
        ],
      });
    });

  return dedupeFindings(findings);
}

function detectWithAstEvidence(file: ClassifiedFile): AuditV2DetectionResult[] {
  const risk = findDirectClientServiceRoleCall(file);

  if (!risk) {
    return [];
  }

  return [
    findingFromOperation({
      file,
      operation: {
        index: 0,
        line: risk.line,
        operation: "client-side service-role createClient call",
        signal: "SUPABASE_SERVICE_ROLE_KEY createClient",
      },
      severity: "critical",
      confidence: "high",
      details: [
        buildClientServerBoundaryEvidence(file, risk.evidence),
        "client-reachable Supabase createClient() receives a service-role credential",
        "evidence is redacted and does not print the full key value",
      ],
    }),
  ];
}

function detectPack019TextEvidence(file: ClassifiedFile): AuditV2DetectionResult[] {
  const content = file.content;

  if (isSafeFile(file)) return [];
  if (!hasServiceRoleSignal(content) && !hasExecutablePublicServiceRoleUse(content, file)) return [];
  if (isSafePublicSupabaseClient(content)) return [];

  const operation = firstSupabaseOperation(file);

  if (!operation) {
    if (UNRESOLVED_REVIEW_RE.test(content) && hasServiceRoleSignal(content)) {
      return [
        findingFromOperation({
          file,
          operation: {
            index: findPattern(content, UNRESOLVED_REVIEW_RE)?.index ?? 0,
            line: findPattern(content, UNRESOLVED_REVIEW_RE)?.line ?? 1,
            operation: "unresolved Supabase service-role helper",
            signal: "unresolved service-role helper",
          },
          severity: "info",
          confidence: "low",
        }),
      ];
    }

    return [];
  }

  if (shouldSuppressProtectedUse(file, operation)) return [];

  if (
    !isClientSurface(file) &&
    !isRequestReachable(file) &&
    !isBackgroundWorkSurface(file) &&
    !PUBLIC_SERVICE_ROLE_ENV_RE.test(content) &&
    !EXPOSE_KEY_RE.test(content) &&
    !UNRESOLVED_REVIEW_RE.test(content)
  ) {
    return [];
  }

  if (UNRESOLVED_REVIEW_RE.test(content)) {
    return [
      findingFromOperation({
        file,
        operation,
        severity: "info",
        confidence: "low",
        details: [
          "service-role capability appears in an unresolved helper or wrapper",
          "local analysis cannot prove server-only isolation or authorization ordering",
          "evidence is redacted and does not print the full key value",
        ],
      }),
    ];
  }

  return [
    findingFromOperation({
      file,
      operation,
      details: [
        hasOnlyWeakAuthBefore(content, operation.index)
          ? "authentication exists before the Supabase operation but no object, tenant, role, or admin authorization was proven"
          : "service-role or secret Supabase capability was detected",
        isClientSurface(file)
          ? "surface is client/browser/public reachable"
          : "surface is request reachable",
        hasRequestControlledScope(content)
          ? "request-controlled user, org, project, path, role, or filter input can influence the elevated Supabase operation"
          : "no prior valid server-side authorization boundary was proven",
        "evidence is redacted and does not print the full key value",
      ],
    }),
  ];
}

export const supabaseServiceRoleClientV2Detector: AuditV2PatternDetector = {
  patternId: PATTERN_ID,

  detect(
    file: ClassifiedFile,
    _projectFiles: ClassifiedFile[] = [],
    deepContext?: AuditV2DeepAnalysisContext,
  ): AuditV2DetectionResult[] {
    const textFindings = detectPack019TextEvidence(file);

    if (textFindings.length > 0) {
      return textFindings;
    }

    if (deepContext) {
      const deepFindings = detectWithDeepContext(file, deepContext);

      if (deepFindings.length > 0) {
        return deepFindings;
      }
    }

    return detectWithAstEvidence(file);
  },
};
