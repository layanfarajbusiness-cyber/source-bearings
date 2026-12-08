import { FileRole, type ClassifiedFile } from "../types/file-role";
import { isLineProductionReachable } from "../flow/production-reachability";
import type {
  AuditV2DetectionResult,
  AuditV2PatternDetector,
} from "./detector-contract";

const PATTERN_ID = "P21-V2" as const;
const RULE_ID = "SEC-SAAS-ACCESS-BOUNDARY-001";

type BoundaryRisk = {
  line: number;
  surface: string;
  surfaceType: string;
  boundary: string;
  trustedContext: string;
  downstreamSink: string;
  missingControl: string;
  problem: string;
  recommendation: string;
  evidence: string[];
  severity: "critical" | "high" | "warning" | "info";
  confidence: "high" | "medium" | "low";
};

type Statement = {
  text: string;
  line: number;
};

const SAFE_PUBLIC_PATH_RE =
  /^(?:docs?|tests?|__tests__|fixtures?|examples?|mocks?)(?:\/|$)|(?:^|\/)(?:generated|migrations?|seeds?|__generated__)(?:\/|$)|\.(?:test|spec|stories)\.[jt]sx?$/i;

const SAAS_RESOURCE_RE =
  /\b(?:user|users|organization|organizations|org|orgs|tenant|tenants|workspace|workspaces|membership|memberships|member|team|project|projects|repository|repositories|repo|repos|installation|installations|scan|scans|audit|audits|finding|findings|report|reports|artifact|artifacts|workflow|workflows|integration|integrations|apiKey|apiKeys|api_key|api_keys|invitation|invitations|invite|subscription|subscriptions|billing|invoice|invoices|customer|customers|dashboard|analytics|storage|cache|job|jobs|queue|worker|webhook|support|impersonation|impersonate|provider|userId|orgId|organizationId|tenantId|workspaceId|projectId|repositoryId|repoId|installationId|scanId|findingId|reportId|artifactId|workflowId|integrationId|customerId|subscriptionId|invoiceId|apiKeyId)\b/i;

const AUTH_RE =
  /\b(?:auth\s*\(|currentUser\s*\(|getServerSession\s*\(|getSession\s*\(|requireAuth|requireUser|requireSession|requireAuthenticatedUser|assertAuth|assertUser|session\.user|ctx\.user|context\.user|protectedProcedure|privateProcedure|verifyApiKey|authenticateApiKey|apiKeyAuth|Authorization|authorizationHeader|Bearer|x-api-key)/i;

const TRUSTED_CONTEXT_RE =
  /\b(?:requireMembership|requireOrgAccess|requireOrganizationAccess|requireTenantAccess|requireWorkspaceAccess|requireProjectAccess|requireRepositoryAccess|requireScanAccess|requireFindingAccess|requireReportAccess|requireWorkflowAccess|assertMembership|assertOrgAccess|assertProjectAccess|assertRepositoryAccess|assertTenantAccess|authorizeProject|authorizeRepository|authorizeScan|authorizeFinding|authorizeReport|authorizedOrg|authorizedOrganization|authorizedTenant|authorizedWorkspace|authorizedProject|authorizedRepository|authorizedRepositories|authorizedOrgIds|authorizedOrganizationIds|membership|accessContext|tenantContext|scopedContext|ability|policy\.can|keyAuth\.(?:orgId|tenantId|projectId)|apiKey\.(?:orgId|tenantId|projectId|scopes?))\b/i;

const SAFE_SCOPE_RE =
  /\b(?:userId|user\.id|session\.user\.id|membership\.(?:organizationId|orgId|tenantId|workspaceId)|authorized(?:Org|Organization|Tenant|Workspace|Project|Repository|Repositories|OrgIds|OrganizationIds)|accessContext\.(?:userId|orgId|organizationId|tenantId|workspaceId|projectId|repositoryId|scanId)|ctx\.(?:user|userId|orgId|organizationId|tenantId|workspaceId|projectId|authorizedOrgIds)|context\.(?:user|userId|orgId|organizationId|tenantId|workspaceId|projectId)|keyAuth\.(?:orgId|organizationId|tenantId|projectId|scopes?)|apiKey\.(?:orgId|organizationId|tenantId|projectId|scopes?)|verifiedKey\.(?:orgId|organizationId|tenantId|projectId|scopes?))\b/;

const CLIENT_SCOPE_RE =
  /\b(?:body|input|payload|params|query|searchParams|req\.body|req\.query|requestBody|formData)\.(?:orgId|organizationId|tenantId|workspaceId|userId|ownerId|projectId|repositoryId|repoId|installationId|installation_id|scanId|findingId|reportId|artifactId|workflowId|integrationId|apiKeyId|customerId|subscriptionId|invoiceId|invitationId|inviteId)\b|\b(?:searchParams|url\.searchParams)\.get\(\s*["'](?:orgId|organizationId|tenantId|workspaceId|userId|ownerId|projectId|repositoryId|repoId|installationId|installation_id|scanId|findingId|reportId|artifactId|workflowId|integrationId|apiKeyId|customerId|subscriptionId|invoiceId|invitationId|inviteId)["']\s*\)|\bheaders\.get\(\s*["']x-(?:org|tenant|user|project|repository)-id["']\s*\)|\breq\.headers\[['"]x-(?:org|tenant|user|project|repository)-id['"]\]/i;

const SAFE_HELPER_RE =
  /\b(?:getProjectsForUser|getProjectsForMembership|getOrganizationsForUser|getConnectedRepositoryById|getRepositoriesForOrg|getAuthorizedRepositories|listAuthorizedRepositories|listUserGitHubInstallationIds|getRepositoryForProject|getRepositoryForOrg|getScanForProject|getFindingForScan|getReportForOrg|getArtifactForScan|getWorkflowForProject|getIntegrationForOrg|getApiKeyForOrg|resolveAuthorizedInstallation|resolveAuthorizedRepository|resolveInstallationForOrg|resolveCustomerForOrg|resolveSubscriptionForOrg|resolveInvoiceForOrg|mapCustomerToOrg|mapInstallationToOrg|verifyApiKeyScope|assertApiKeyScope|verifyShareToken|assertShareToken|assertPublicReport|createScopedJobToken|signScopedJobPayload|verifyScopedJobToken|revalidateRepositoryAccess|revalidateProjectAccess|revalidateScanAccess|scopedQueryPlan|toScopedQueryPlan|deriveStorageKeyFromContext|assertStorageObjectAccess|assertArtifactAccess|signedBoundaryContext|verifyServiceSignature|verifyBoundaryContext|auditImpersonation|recordSupportAudit|requireSupportPermission|requirePermission)\s*\(/i;

const SAFE_DTO_RE =
  /\b(toSafe[A-Z]\w*|toPublic[A-Z]\w*|safe[A-Z]\w*(?:Dto|Response|Result|Project|Scan)|map[A-Z]\w*ToSafe|pickSafe[A-Z]\w*|allowlisted[A-Z]\w*)\b/;

const SAME_ORIGIN_RE =
  /\b(isSameOriginRequest|sameOriginRequiredJson|verifyCsrf|validateCsrf|csrfToken|assertSameOrigin|requireSameOrigin|Sec-Fetch-Site|headers\.get\(\s*["']origin["']|headers\.get\(\s*["']referer["'])\b/i;

const SIGNED_INSTALL_STATE_RE =
  /\b(verifyGitHubInstallState|verifyInstallState|consumeGitHubInstallState|consumeInstallState|consumeGitHubAuthorizeState|createGitHubAuthorizeState|parseGitHubAuthorizeState|userCanAccessGitHubInstallation|validateSignedState|verifySignedState|parseSignedState|createHmac|timingSafeEqual|signedState|stateSignature)\b/i;

const INSTALL_REPLAY_CONTROL_RE =
  /\b(stateCookie|GITHUB_INSTALL_STATE_COOKIE|nonce|expiresAt|expires|maxAge\s*:\s*0|cookies\.delete|cookies\.set|consumeGitHubInstallState|consumeInstallState|deleteInstallState|clearInstallState)\b/i;

const COOKIE_AUTH_RE =
  /\b(auth\s*\(|currentUser\s*\(|getServerSession\s*\(|getSession\s*\(|cookies\s*\(|request\.cookies|session\.user)\b/i;

const MUTATING_METHOD_RE =
  /\bexport\s+(?:async\s+)?function\s+(POST|PUT|PATCH|DELETE)\s*\(/;

const MUTATION_OR_SENSITIVE_ACTION_RE =
  /\b(\.insert\s*\(|\.create\s*\(|\.update\s*\(|\.upsert\s*\(|\.delete\s*\(|deleteMany\s*\(|updateMany\s*\(|replaceConnectedRepositoriesForInstallation\s*\(|saveConnectedRepository\s*\(|runProcliEngineScan\s*\(|createInstallationToken\s*\(|listInstallationRepositories\s*\(|runCloudAnalysisOnServer\s*\(|checkoutRepository\s*\(|createActiveApiKey\s*\()/;

const INTERNAL_RESPONSE_FIELD_RE =
  /\b(user_id|installation_id|access_token|refresh_token|private_key|githubToken|serverBuild|terminalReport|rootPath|absolutePath|keyHash|webhookSecret)\b\s*:/i;

const RAW_ROW_RESPONSE_RE =
  /\b(?:NextResponse|Response)\.json\s*\(\s*\{[\s\S]{0,160}\b(project|scan|repository|report|result)\s*:\s*(rows\[[0-9]+\]|row|repo|repository|scan|result|engineResult)/i;

const SELECT_INTERNAL_FIELDS_RE =
  /\bselect\b[\s\S]{0,240}\b(user_id|installation_id|access_token|refresh_token|private_key|key_hash|server_build|terminal_report)\b/i;

const ROOT_PATH_FROM_REQUEST_RE =
  /\b(?:body|parsed|request|input|payload)\.project\??\.rootPath\b|\b(?:body|parsed|request|input|payload)\.rootPath\b|\brootPath\s*=\s*(?:body|parsed|request|input|payload)\b/i;

const RUN_SCAN_WITH_ROOT_PATH_RE =
  /\b(runCloudAnalysisOnServer|runLocalAuditScan|runQualityScan|runScan|scanProject|runCliJson|runCliTerminalReport)\s*\(/;

const SAFE_UPLOAD_ONLY_RE =
  /\b(hasUploadedFiles|materializeUploadedFiles|assertSafeUploadedFilePath|uploadedRoot|files\.length|Server filesystem paths are not accepted|rootPath:\s*process\.cwd\(\)|rootPath:\s*checkout\.rootPath)\b/;

const ADMIN_SECRET_RE =
  /\b(PROCLI_ADMIN_SECRET|PROCLI_ONBOARDING_SECRET|x-procli-admin-secret|x-procli-onboarding-secret|adminSecret|onboardingSecret)\b/;

const SAFE_ADMIN_SECRET_RE =
  /\b(verifyAdminSecret|verifyOnboardingAdminSecret|timingSafeEqual|constantTimeStringEqual|createHash)\b/;

const EXPLICIT_ADMIN_CREDENTIAL_BOUNDARY_RE =
  /\b(?:keyAuth|apiKey|credential|authResult|verifiedKey)\.type\s*!={1,2}\s*["']admin["']|\b(?:keyAuth|apiKey|credential|authResult|verifiedKey)\.type\s*={2,3}\s*["']admin["']/;

const ADMIN_OR_BETA_OPERATION_RE =
  /\b(createBetaUserWithApiKey|deleteUser|grantAccess|makeAdmin|onboarding)\b/i;

function normalizePath(path: string): string {
  return path.replace(/\\/g, "/");
}

// Removes `type X = { ... }` / `interface X { ... }` blocks so a field name in a
// TYPE annotation (e.g. `installation_id: string`) is not mistaken for an
// internal field returned in a response body.
function stripTypeDeclarations(content: string): string {
  return content
    .replace(/\b(?:export\s+)?type\s+\w+\s*=\s*\{[\s\S]*?\}\s*;?/g, "")
    .replace(/\b(?:export\s+)?interface\s+\w+\s*(?:extends[^{]+)?\{[\s\S]*?\}/g, "");
}

// True when the file resolves a resource through a user-scoped helper such as
// `getConnectedRepositoryById({ userId, ... })`. This is a resolve-and-authorize
// primitive: the lookup returns nothing (404) for resources the user does not
// own, so a later action on the resolved record is already scoped even when the
// helper is defined after the sink in source order.
function hasUserScopedResolve(content: string): boolean {
  return /\b(?:getConnectedRepositoryById|getRepositoryForProject|getRepositoryForOrg|getProjectsForUser|getScanForProject|getFindingForScan|resolveAuthorizedRepository|resolveAuthorizedInstallation)\s*\(\s*\{?[^)]*\buserId\b/i.test(
    content,
  );
}

function isSafeFilePath(path: string): boolean {
  const normalized = normalizePath(path)
    .replace(/^\.\/+/, "")
    .replace(/^\/+/, "");

  return SAFE_PUBLIC_PATH_RE.test(normalized);
}

function isRelevantFile(file: ClassifiedFile): boolean {
  const normalized = normalizePath(file.path).toLowerCase();

  return (
    file.roles.includes(FileRole.API_ROUTE) ||
    file.roles.includes(FileRole.SERVER_ACTION) ||
    file.roles.includes(FileRole.SERVICE) ||
    normalized.includes("/api/") ||
    normalized.includes("/server/") ||
    normalized.includes("/worker") ||
    normalized.includes("/queue") ||
    normalized.startsWith("server/src/http/") ||
    normalized.startsWith("server/src/auth/") ||
    /\b(?:app|router|fastify|koaRouter)\s*\.\s*(?:get|post|put|patch|delete|all)\s*\(/i.test(
      file.content,
    ) ||
    /\b(?:publicProcedure|protectedProcedure|orgProcedure|projectProcedure)\b/.test(
      file.content,
    ) ||
    /\b(?:resolvers|Resolver|GraphQL|args)\b/i.test(file.content)
  );
}

function pathInsideAppDirectory(path: string): string | null {
  const normalized = normalizePath(path);
  const marker = "src/app/";
  const index = normalized.indexOf(marker);
  if (index >= 0) return normalized.slice(index + marker.length);
  if (normalized.startsWith("app/")) return normalized.slice("app/".length);

  const nested = "/app/";
  const nestedIndex = normalized.indexOf(nested);
  if (nestedIndex >= 0) return normalized.slice(nestedIndex + nested.length);

  return null;
}

function isUrlRouteSegment(segment: string): boolean {
  return Boolean(segment) && !/^\([^)]+\)$/.test(segment) && !segment.startsWith("@");
}

function routePathFromAppFile(path: string): string | null {
  const appPath = pathInsideAppDirectory(path);
  if (!appPath) return null;

  const parts = appPath.split("/");
  if (parts.length <= 1) return "/";

  return `/${parts.slice(0, -1).filter(isUrlRouteSegment).join("/")}`;
}

function inferSurface(file: ClassifiedFile): string {
  const appRoute = routePathFromAppFile(file.path);
  if (appRoute) return appRoute;

  const normalized = normalizePath(file.path);
  const routeMatch = file.content.match(
    /\b(?:router|app|fastify|koaRouter)\s*\.\s*(?:get|post|put|patch|delete|all|route)\s*\(\s*["'`]([^"'`]+)["'`]/i,
  );
  if (routeMatch?.[1]) return routeMatch[1];

  const controller = file.content.match(/@Controller\s*\(\s*["'`]([^"'`]*)["'`]\s*\)/);
  if (controller?.[1]) return `/${controller[1].replace(/^\/+/, "")}`;

  const apiIndex = normalized.indexOf("/api/");
  if (apiIndex >= 0) return normalized.slice(apiIndex);

  return normalized;
}

function inferSurfaceType(file: ClassifiedFile): string {
  const content = file.content;
  const path = normalizePath(file.path).toLowerCase();

  if (file.roles.includes(FileRole.SERVER_ACTION) || /["']use server["']/.test(content)) {
    return "server-action";
  }
  if (/\b(?:publicProcedure|protectedProcedure|orgProcedure|projectProcedure)\b/.test(content)) {
    return "trpc-procedure";
  }
  if (/\b(?:GraphQL|ApolloServer|resolver|resolvers|args)\b/i.test(content)) {
    return "graphql-resolver";
  }
  if (/@(?:Controller|Get|Post|Put|Patch|Delete)\s*\(/.test(content)) {
    return "nest-handler";
  }
  if (/\bfastify\s*\.\s*(?:get|post|put|patch|delete|route)\s*\(/i.test(content)) {
    return "fastify-route";
  }
  if (/\bnew\s+Hono\s*\(|\bc\s*\.\s*(?:json|text|req)\b/.test(content)) {
    return "hono-route";
  }
  if (/\bctx\s*\.\s*body\s*=|\bkoaRouter\s*\./i.test(content)) {
    return "koa-route";
  }
  if (/\b(?:router|app)\s*\.\s*(?:get|post|put|patch|delete|all)\s*\(/i.test(content)) {
    return "express-route";
  }
  if (path.includes("worker") || path.includes("queue") || /\bprocess\w*Job\s*\(/i.test(content)) {
    return "background-job";
  }
  if (path.includes("/api/")) return "api-route";
  return file.roles.includes(FileRole.SERVICE) ? "service-handler" : "handler";
}

function lineOf(content: string, pattern: RegExp): number {
  const lines = content.split(/\r?\n/);
  const index = lines.findIndex((line) => pattern.test(line));
  pattern.lastIndex = 0;
  return index >= 0 ? index + 1 : 1;
}

function firstLineOf(content: string, patterns: RegExp[]): number {
  const lines = content.split(/\r?\n/);

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    if (patterns.some((pattern) => pattern.test(lines[lineIndex] ?? ""))) {
      patterns.forEach((pattern) => {
        pattern.lastIndex = 0;
      });
      return lineIndex + 1;
    }
  }

  return 1;
}

function firstIndexOf(content: string, patterns: RegExp[]): number {
  const positions = patterns
    .map((pattern) => {
      const match = pattern.exec(content);
      pattern.lastIndex = 0;
      return match?.index ?? -1;
    })
    .filter((index) => index >= 0);

  return positions.length > 0 ? Math.min(...positions) : -1;
}

function collectStatements(content: string): Statement[] {
  const lines = content.split(/\r?\n/);
  const statements: Statement[] = [];
  let buffer: string[] = [];
  let startLine = 1;

  for (const [index, line] of lines.entries()) {
    const parts = line.split(/(?<=;)/);

    for (const part of parts) {
      if (part.trim().length === 0) continue;
      if (buffer.length === 0) startLine = index + 1;
      buffer.push(part);

      const trimmed = part.trim();
      const endsStatement =
        /;\s*$/.test(trimmed) ||
        trimmed.endsWith("});") ||
        trimmed.endsWith("})") ||
        trimmed.endsWith("}");

      if (endsStatement) {
        statements.push({ text: buffer.join("\n"), line: startLine });
        buffer = [];
      }
    }
  }

  if (buffer.length > 0) {
    statements.push({ text: buffer.join("\n"), line: startLine });
  }

  return statements.filter((statement) => statement.text.trim().length > 0);
}

function hasSignedUserBoundState(content: string): boolean {
  return (
    SIGNED_INSTALL_STATE_RE.test(content) &&
    /\b(userId|session\.user\.id|currentUser|stateCookie|nonce)\b/.test(content)
  );
}

function hasSameOriginGuard(content: string): boolean {
  return SAME_ORIGIN_RE.test(content);
}

function hasSafeDtoMapping(content: string): boolean {
  return SAFE_DTO_RE.test(content);
}

function hasAuthOrTrustedContext(content: string): boolean {
  return AUTH_RE.test(content) || TRUSTED_CONTEXT_RE.test(content);
}

function hasSaaSWorkflowSignal(file: ClassifiedFile): boolean {
  const normalized = normalizePath(file.path);
  return SAAS_RESOURCE_RE.test(file.content) || SAAS_RESOURCE_RE.test(normalized);
}

function hasSafeScope(text: string): boolean {
  return (
    SAFE_SCOPE_RE.test(text) ||
    SAFE_HELPER_RE.test(text) ||
    /\bwhere\s*:\s*\{[\s\S]{0,320}\b(?:userId|ownerId|organizationId|orgId|tenantId|workspaceId|projectId|repositoryId|scanId)\b[\s\S]{0,320}\b(?:membership|authorized|session|ctx|context|keyAuth|apiKey|accessContext|userId)\b/i.test(
      text,
    ) ||
    /\b(?:eq|and)\s*\([^)]*(?:organizationId|orgId|tenantId|workspaceId|projectId|userId|ownerId)[^)]*(?:membership|authorized|session|ctx|context|keyAuth|apiKey|accessContext|userId)/i.test(
      text,
    ) ||
    /\.eq\(\s*["'](?:user_id|owner_id|organization_id|org_id|tenant_id|workspace_id|project_id|scan_id)["']\s*,\s*(?:userId|membership|authorized|session|ctx|context|keyAuth|apiKey|accessContext)/i.test(
      text,
    )
  );
}

function hasClientScope(text: string): boolean {
  return CLIENT_SCOPE_RE.test(text);
}

function before(content: string, index: number): string {
  return index < 0 ? content : content.slice(0, index);
}

function hasSafeBefore(content: string, sinkIndex: number, pattern: RegExp): boolean {
  const prefix = before(content, sinkIndex);
  const result = pattern.test(prefix);
  pattern.lastIndex = 0;
  return result;
}

function hasSafeBoundaryBefore(content: string, sinkIndex: number): boolean {
  return (
    hasSafeBefore(content, sinkIndex, SAFE_HELPER_RE) ||
    hasSafeBefore(content, sinkIndex, /\bwhere\s*:\s*\{[\s\S]{0,320}(?:membership|authorized|accessContext|ctx|context|keyAuth|apiKey|session\.user|userId)[\s\S]{0,320}\}/i) ||
    hasSafeBefore(content, sinkIndex, /\.eq\(\s*["'](?:user_id|owner_id|organization_id|org_id|tenant_id|workspace_id|project_id|scan_id)["']\s*,\s*(?:userId|membership|authorized|session|ctx|context|keyAuth|apiKey|accessContext)/i)
  );
}

function isConstantPublicRead(statement: string): boolean {
  return /\b(public|catalog|plan|pricing|status|health|robots|sitemap)\b/i.test(statement) &&
    !/\b(?:organization|tenant|workspace|project|repository|scan|finding|report|artifact|billing|customer|subscription|integration|apiKey)\b/i.test(statement);
}

function isSimpleIdorOnly(content: string, statement: string): boolean {
  if (
    !/\bfind(?:Unique|First)\s*\(/i.test(statement) ||
    !/\bwhere\s*:\s*\{[^}]*\bid\s*:\s*(?:params|body|input|query|searchParams|args)\b/i.test(
      statement,
    )
  ) {
    return false;
  }

  if (TRUSTED_CONTEXT_RE.test(content)) return false;
  if (/\b(?:queue|job|worker|export|report|provider|github|stripe|cache|storage|signedUrl|integration|workflow)\b/i.test(content)) {
    return false;
  }

  return true;
}

function risk(
  file: ClassifiedFile,
  input: Omit<BoundaryRisk, "surface" | "surfaceType"> &
    Partial<Pick<BoundaryRisk, "surface" | "surfaceType">>,
): BoundaryRisk {
  return {
    surface: input.surface ?? inferSurface(file),
    surfaceType: input.surfaceType ?? inferSurfaceType(file),
    ...input,
  };
}

function buildEvidence(finding: BoundaryRisk): string {
  return [
    `ruleId: ${RULE_ID}`,
    `surface: ${finding.surface}`,
    `surfaceType: ${finding.surfaceType}`,
    `boundary: ${finding.boundary}`,
    `trustedContext: ${finding.trustedContext}`,
    `downstreamSink: ${finding.downstreamSink}`,
    `missingControl: ${finding.missingControl}`,
    `problem: ${finding.problem}`,
    "evidence:",
    ...finding.evidence.map((line) => `- ${line}`),
    `severity: ${finding.severity}`,
    `confidence: ${finding.confidence}`,
    `recommendation: ${finding.recommendation}`,
  ].join("\n");
}

function detectGitHubInstallState(file: ClassifiedFile): BoundaryRisk[] {
  const content = file.content;
  const normalized = normalizePath(file.path).toLowerCase();
  const isInstallRoute =
    normalized.includes("github") &&
    normalized.includes("install") &&
    /\binstallation_id\b/.test(content);

  if (!isInstallRoute) return [];

  const syncsInstallation =
    /\b(listInstallationRepositories|replaceConnectedRepositoriesForInstallation|saveConnectedRepository|installationId)\b/.test(
      content,
    );

  if (!syncsInstallation) return [];

  const findings: BoundaryRisk[] = [];

  if (!hasSignedUserBoundState(content)) {
    findings.push(
      risk(file, {
        line: lineOf(content, /installation_id/),
        severity: "critical",
        confidence: "high",
        boundary: "GitHub installation/repository",
        trustedContext: "authenticated user",
        downstreamSink: "GitHub installation repository sync",
        missingControl: "signed user-bound installation state verification",
        problem:
          "The GitHub installation callback reads installation_id and syncs repositories without proving the installation belongs to the authenticated user or organization.",
        evidence: [
          "installation_id is read from the callback request",
          "repository sync or binding uses the requested installation ID",
          "signed user-bound state verification is not visible before the sync",
        ],
        recommendation:
          "Verify a signed, user-bound GitHub installation state value before syncing repositories, then bind the installation to the authorized user or organization.",
      }),
    );
  } else if (!INSTALL_REPLAY_CONTROL_RE.test(content)) {
    findings.push(
      risk(file, {
        line: lineOf(content, /state/i),
        severity: "info",
        confidence: "low",
        boundary: "GitHub installation/repository",
        trustedContext: "signed install state",
        downstreamSink: "GitHub installation repository sync",
        missingControl: "expiry, nonce, cookie binding, or replay clearing",
        problem:
          "The GitHub installation callback verifies state, but replay controls are not visible before the repository sync.",
        evidence: [
          "signed state verification is present",
          "expiry, nonce, cookie binding, or state consumption is not visible",
          "repository sync occurs after the callback state check",
        ],
        recommendation:
          "Bind install state to a cookie/user, include expiry and nonce, and consume or clear state after a successful callback.",
      }),
    );
  }

  if (
    /\bexport\s+(?:async\s+)?function\s+GET\s*\(/.test(content) &&
    MUTATION_OR_SENSITIVE_ACTION_RE.test(content) &&
    !hasSameOriginGuard(content) &&
    // A signed, user-bound OAuth/install state value is the CSRF boundary for a
    // provider callback (which is cross-site by design), so same-origin is N/A.
    !hasSignedUserBoundState(content)
  ) {
    findings.push(
      risk(file, {
        line: lineOf(content, /\bexport\s+(?:async\s+)?function\s+GET\s*\(/),
        severity: "high",
        confidence: "high",
        boundary: "GitHub installation/repository",
        trustedContext: "browser session",
        downstreamSink: "repository sync or installation binding from GET",
        missingControl: "same-origin or CSRF guard before state-changing sync",
        problem:
          "A GET installation route performs repository sync or binding without a same-origin or CSRF boundary before the state-changing operation.",
        evidence: [
          "GET handler performs repository sync or binding",
          "cookie/session reachable route can be triggered by a browser request",
          "same-origin or CSRF guard is not visible before the mutation",
        ],
        recommendation:
          "Require same-origin/CSRF validation before state-changing installation syncs and keep the installation bound to signed user state.",
      }),
    );
  }

  return findings;
}

function detectCookieMutationWithoutSameOrigin(file: ClassifiedFile): BoundaryRisk[] {
  const content = file.content;

  if (!MUTATING_METHOD_RE.test(content)) return [];
  if (!COOKIE_AUTH_RE.test(content)) return [];
  if (!MUTATION_OR_SENSITIVE_ACTION_RE.test(content)) return [];
  if (hasSameOriginGuard(content)) return [];

  return [
    risk(file, {
      line: lineOf(content, MUTATING_METHOD_RE),
      severity: "high",
      confidence: "high",
      boundary: "session/user",
      trustedContext: "cookie or session authentication",
      downstreamSink: "state-changing SaaS mutation or scan action",
      missingControl: "same-origin or CSRF enforcement before mutation",
      problem:
        "A cookie/session-authenticated mutation route performs a SaaS write or scan action without a same-origin or CSRF boundary before the mutation.",
      evidence: [
        "cookie or session authentication is visible",
        "mutation or sensitive scan action is performed",
        "same-origin or CSRF enforcement is not visible before the action",
      ],
      recommendation:
        "Reject cross-site requests before cookie-authenticated mutations using same-origin, CSRF, or Sec-Fetch-Site checks.",
    }),
  ];
}

function detectInternalDtoLeak(file: ClassifiedFile): BoundaryRisk[] {
  const content = file.content;

  if (!/\b(?:NextResponse|Response)\.json\s*\(/.test(content)) return [];
  if (hasSafeDtoMapping(content)) return [];

  // Field names in type/interface declarations are not response data.
  const responseContent = stripTypeDeclarations(content);
  const leaksExplicitInternalField = INTERNAL_RESPONSE_FIELD_RE.test(responseContent);
  const leaksRawRow =
    RAW_ROW_RESPONSE_RE.test(responseContent) && SELECT_INTERNAL_FIELDS_RE.test(responseContent);

  if (!leaksExplicitInternalField && !leaksRawRow) return [];

  return [
    risk(file, {
      line: leaksExplicitInternalField
        ? firstLineOf(content, [
            /\buser_id\b\s*:/i,
            /\binstallation_id\b\s*:/i,
            /\bserverBuild\b\s*:/,
            /\bterminalReport\b\s*:/,
            /\baccess_token\b\s*:/i,
            /\brefresh_token\b\s*:/i,
            /\bprivate_key\b\s*:/i,
            /\brootPath\b\s*:/,
          ])
        : lineOf(content, /\b(?:NextResponse|Response)\.json\s*\(/),
      severity: "high",
      confidence: "high",
      boundary: "tenant/internal response",
      trustedContext: "server-side data access",
      downstreamSink: "client-visible JSON response",
      missingControl: "safe DTO or public response allowlist",
      problem: leaksExplicitInternalField
        ? "The response exposes internal database, installation, token, engine, or filesystem fields instead of a tenant-safe DTO."
        : "The response returns a raw database row selected with internal tenant or installation fields instead of mapping to a safe DTO.",
      evidence: [
        leaksExplicitInternalField
          ? "internal field appears in the JSON response"
          : "raw database row reaches the JSON response",
        "safe DTO or public allowlist mapping is not visible",
      ],
      recommendation:
        "Map repository, project, scan, report, and engine records through a safe DTO that excludes internal IDs, tokens, filesystem paths, and server-only fields.",
    }),
  ];
}

function detectSensitiveActionBeforeOwnership(file: ClassifiedFile): BoundaryRisk[] {
  const content = file.content;

  if (/\binstallation_id\b/.test(content) && hasSignedUserBoundState(content)) {
    return [];
  }

  const sensitiveIndex = firstIndexOf(content, [
    /\bcreateInstallationToken\s*\(/,
    /\brunProcliEngineScan\s*\(/,
    /\brunCloudAnalysisOnServer\s*\(/,
    /\bcheckoutRepository\s*\(/,
    /\blistInstallationRepositories\s*\(/,
    /\breplaceConnectedRepositoriesForInstallation\s*\(/,
  ]);

  if (sensitiveIndex < 0) return [];

  const hasRequestControlledResource =
    /\b(searchParams\.get\(\s*["'](?:projectId|repositoryId|installation_id|installationId|repo|owner|scanId|reportId)["']|body\.(?:projectId|repositoryId|installationId|installation_id|repoFullName|owner|repo|scanId|reportId)|params\.(?:projectId|repositoryId|installationId|installation_id|scanId|reportId)|context\.params|getRequestedProjectId|request\.json\s*\()/i.test(
      content,
    );

  if (!hasRequestControlledResource) return [];
  const sensitiveStatement =
    collectStatements(content).find((statement) =>
      /\b(?:createInstallationToken|runProcliEngineScan|runCloudAnalysisOnServer|checkoutRepository|listInstallationRepositories|replaceConnectedRepositoriesForInstallation)\s*\(/.test(
        statement.text,
      ),
    )?.text ?? "";
  // A user-scoped resolve (e.g. getConnectedRepositoryById({ userId, ... })) IS
  // the ownership check this rule looks for, even when the helper is defined
  // after the sink in source order (the text-order hasSafeBoundaryBefore misses
  // that). Client-supplied-boundary abuse is covered separately by
  // detectUnscopedDataAccess.
  if (hasUserScopedResolve(content)) {
    return [];
  }
  if (hasSafeBoundaryBefore(content, sensitiveIndex) && !hasClientScope(sensitiveStatement)) {
    return [];
  }

  return [
    risk(file, {
      line: firstLineOf(content, [
        /\bcreateInstallationToken\s*\(/,
        /\brunProcliEngineScan\s*\(/,
        /\brunCloudAnalysisOnServer\s*\(/,
        /\bcheckoutRepository\s*\(/,
        /\blistInstallationRepositories\s*\(/,
        /\breplaceConnectedRepositoriesForInstallation\s*\(/,
      ]),
      severity: "critical",
      confidence: "high",
      boundary: "organization/project/repository",
      trustedContext: "authenticated user or partial route context",
      downstreamSink: "GitHub token creation, repository checkout, scan, or sync",
      missingControl: "ownership or tenant authorization before sensitive action",
      problem:
        "A sensitive scan, GitHub token, checkout, or repository sync action appears before a visible ownership or tenant authorization check for the requested resource.",
      evidence: [
        "request-controlled repository, installation, project, scan, or report ID is visible",
        "sensitive provider or scan action runs before a scoped access check",
        "no repository-to-user, organization, or project proof is visible before the action",
      ],
      recommendation:
        "Resolve the requested repository, project, scan, or installation through the authenticated user's organization/project scope before creating tokens, syncing, checking out, or scanning.",
    }),
  ];
}

function detectApiKeyRootPathScan(file: ClassifiedFile): BoundaryRisk[] {
  const content = file.content;
  const normalized = normalizePath(file.path);
  const looksLikeCloudEndpoint =
    normalized.includes("cloud") ||
    normalized.includes("server/src/http") ||
    /\bhandleApiKeyScan\b/.test(content);

  if (!looksLikeCloudEndpoint) return [];
  if (!/\b(verifyApiKey|authenticateApiKey|Authorization|authorizationHeader|Bearer|x-api-key)\b/i.test(content)) return [];
  if (!ROOT_PATH_FROM_REQUEST_RE.test(content)) return [];
  if (!RUN_SCAN_WITH_ROOT_PATH_RE.test(content)) return [];
  if (SAFE_UPLOAD_ONLY_RE.test(content)) return [];

  return [
    risk(file, {
      line: firstLineOf(content, [/rootPath/, /project\.rootPath/]),
      severity: "critical",
      confidence: "high",
      boundary: "API key/project filesystem",
      trustedContext: "verified API key",
      downstreamSink: "server-side scan rootPath",
      missingControl: "uploaded-file or server-owned project path boundary",
      problem:
        "An API-key scan endpoint accepts project.rootPath/rootPath from the request and uses it for server-side scanning instead of requiring uploaded content or a server-owned checkout path.",
      evidence: [
        "API key authentication is visible",
        "rootPath is read from the request payload",
        "server-side scan uses the request-controlled rootPath",
      ],
      recommendation:
        "Ignore client filesystem paths for API-key scans; require uploaded file content or resolve a server-owned checkout path from the authenticated project context.",
    }),
  ];
}

function detectAdminSecretAndApiKeyBoundary(file: ClassifiedFile): BoundaryRisk[] {
  const content = file.content;
  const normalized = normalizePath(file.path);
  const isAdminOrBeta =
    normalized.includes("/admin") ||
    normalized.includes("/beta") ||
    ADMIN_OR_BETA_OPERATION_RE.test(content);

  if (!isAdminOrBeta) return [];

  const findings: BoundaryRisk[] = [];

  if (
    ADMIN_SECRET_RE.test(content) &&
    /(?:received|header|secret|token|adminSecret|onboardingSecret)\s*!?={2,3}\s*(?:expected|process\.env\.PROCLI_|adminSecret|onboardingSecret)/.test(
      content,
    ) &&
    !SAFE_ADMIN_SECRET_RE.test(content)
  ) {
    findings.push(
      risk(file, {
        line: firstLineOf(content, [/={2,3}/, /PROCLI_ADMIN_SECRET/, /PROCLI_ONBOARDING_SECRET/]),
        severity: "high",
        confidence: "high",
        boundary: "admin/support credential",
        trustedContext: "admin or onboarding secret",
        downstreamSink: "admin or beta operation",
        missingControl: "centralized timing-safe admin credential verifier",
        problem:
          "An admin or onboarding secret is compared with direct string equality instead of a centralized timing-safe verifier.",
        evidence: [
          "admin/onboarding secret header or token is compared directly",
          "timing-safe verifier is not visible",
        ],
        recommendation:
          "Use a centralized timing-safe admin credential verifier and keep admin/beta actions behind explicit server-side authorization.",
      }),
    );
  }

  if (
    /\b(verifyApiKey|authenticateApiKey|Authorization|authorizationHeader|Bearer|x-api-key)\b/i.test(
      content,
    ) &&
    (normalized.includes("/admin") ||
      normalized.includes("/beta") ||
      ADMIN_OR_BETA_OPERATION_RE.test(content)) &&
    !/\b(requireAdmin|assertAdmin|verifyAdminSecret|verifyOnboardingAdminSecret|requireRole|hasRole)\b/.test(
      content,
    ) &&
    !EXPLICIT_ADMIN_CREDENTIAL_BOUNDARY_RE.test(content)
  ) {
    findings.push(
      risk(file, {
        line: firstLineOf(content, [/verifyApiKey/, /Authorization/, /Bearer/, /createBetaUserWithApiKey/]),
        severity: "high",
        confidence: "high",
        boundary: "admin/support credential",
        trustedContext: "generic API key or bearer credential",
        downstreamSink: "admin or beta operation",
        missingControl: "explicit admin-only authorization",
        problem:
          "An admin or beta operation appears reachable with a generic bearer or API-key credential instead of explicit admin-only authorization.",
        evidence: [
          "generic API-key or bearer authentication is visible",
          "admin/beta operation runs without explicit admin credential type or role proof",
        ],
        recommendation:
          "Require an explicit admin credential type, role, permission, or support policy before running admin or beta operations.",
      }),
    );
  }

  return findings;
}

function resourceName(text: string): string {
  const match = text.match(
    /\b(project|organization|org|tenant|workspace|repository|repo|installation|scan|finding|report|artifact|workflow|integration|apiKey|api_key|membership|member|invitation|subscription|billing|invoice|customer|dashboard|analytics)\w*/i,
  );
  return match?.[1]?.toLowerCase() ?? "SaaS resource";
}

function hasUnscopedListQuery(statement: string): boolean {
  return (
    /\bfindMany\s*\(\s*(?:\{?\s*\}?\s*)\)/i.test(statement) ||
    /\bfindMany\s*\(\s*\{[\s\S]{0,240}\}\s*\)/i.test(statement) ||
    /\bgetAll(?:Projects|Organizations|Repositories|Scans|Findings|Reports|Members|Integrations|Workflows)\s*\(/.test(
      statement,
    ) ||
    /\bselect\s*\([^)]*\)\s*\.from\s*\([^)]+\)(?![\s\S]{0,180}\.where\s*\()/i.test(
      statement,
    )
  );
}

function queryIsScoped(statement: string): boolean {
  if (/\bOR\s*:\s*\[[\s\S]{0,320}\{\s*\}[\s\S]{0,320}\]/i.test(statement)) {
    return false;
  }
  if (hasSafeScope(statement)) return true;
  if (
    /\bfindMany\s*\(\s*\{[\s\S]{0,480}\bwhere\s*:\s*\{[\s\S]{0,320}\b(?:organizationId|orgId|tenantId|workspaceId|userId|ownerId|projectId|repositoryId|scanId)\b[\s\S]{0,320}\}\s*\}/i.test(
      statement,
    ) &&
    !hasClientScope(statement)
  ) {
    return true;
  }

  return false;
}

function detectUnscopedDataAccess(file: ClassifiedFile): BoundaryRisk[] {
  const content = file.content;
  if (!hasSaaSWorkflowSignal(file)) return [];
  if (
    !hasAuthOrTrustedContext(content) &&
    !/\bfunction\s+\w*(?:ForUser|ForOrg|ForTenant|Scoped)\w*\s*\(/i.test(content) &&
    !/\b(?:worker|process\w*Job|exportReport|queue)\b/i.test(content)
  ) {
    return [];
  }

  const findings: BoundaryRisk[] = [];

  for (const statement of collectStatements(content)) {
    if (!SAAS_RESOURCE_RE.test(statement.text)) continue;
    if (!/\b(?:findMany|findUnique|findFirst|update|delete|upsert|select\s*\(|getAll|query\s*\(|execute\s*\()\b/i.test(statement.text)) {
      continue;
    }
    if (isConstantPublicRead(statement.text)) continue;
    if (queryIsScoped(statement.text)) continue;
    if (isSimpleIdorOnly(content, statement.text)) continue;

    const parentGuard =
      /\brequireOrg(?:anization)?Access|requireMembership|authorizedOrg/i.test(content)
        ? "organization or membership"
        : /\brequireProjectAccess|authorizedProject/i.test(content)
          ? "project"
          : /\brequireScanAccess|authorizedScan/i.test(content)
            ? "scan"
            : /\brequireReportAccess|authorizedReport/i.test(content)
              ? "report"
              : "authenticated user";

    const usesClientScope = hasClientScope(statement.text);
    const isGlobalList = hasUnscopedListQuery(statement.text);
    const resource = resourceName(statement.text);

    if (!isGlobalList && !usesClientScope && !TRUSTED_CONTEXT_RE.test(content)) {
      continue;
    }

    findings.push(
      risk(file, {
        line: statement.line,
        severity: usesClientScope ? "critical" : "high",
        confidence: "high",
        boundary:
          resource === "repository" || resource === "repo"
            ? "organization/project/repository"
            : resource === "finding" || resource === "artifact"
              ? "organization/project/scan/finding"
              : resource === "invoice" || resource === "subscription" || resource === "customer" || resource === "billing"
                ? "organization/billing/customer"
                : "user/organization/tenant",
        trustedContext: parentGuard,
        downstreamSink: `${resource} database query`,
        missingControl: usesClientScope
          ? "membership-derived server-side scope instead of client-supplied boundary ID"
          : "tenant/org/user/project scoped query predicate",
        problem: usesClientScope
          ? "The query uses a client-supplied tenant, organization, user, project, or resource boundary value instead of a trusted membership-derived scope."
          : "The route or service has authentication or a partial SaaS boundary check, but the downstream query is not constrained to the trusted user, organization, tenant, project, repository, scan, or report scope.",
        evidence: [
          `Source line ${statement.line}: authenticated or partial trusted context is visible`,
          `Sink line ${statement.line}: ${resource} query is unscoped or uses request-controlled scope`,
          usesClientScope
            ? "request-controlled boundary value is used in the query"
            : "trusted boundary is not propagated into the query predicate",
        ],
        recommendation: usesClientScope
          ? "Resolve tenant, organization, project, and resource scope from authenticated membership or API-key context before querying."
          : "Carry the trusted user, organization, tenant, project, repository, scan, or report scope into every downstream query predicate.",
      }),
    );
  }

  return findings;
}

function rawIdEvidence(content: string): boolean {
  return CLIENT_SCOPE_RE.test(content) || /\b(?:job|payload|message|event)\.(?:orgId|tenantId|projectId|repositoryId|repoId|installationId|scanId|findingId|reportId|artifactId|workflowId|integrationId|customerId|subscriptionId|invoiceId)\b/i.test(content);
}

function detectJobProviderStorageCacheRisks(file: ClassifiedFile): BoundaryRisk[] {
  const content = file.content;
  if (!hasSaaSWorkflowSignal(file)) return [];
  const hasInternalForwardedBoundary =
    /\bfetch\s*\([^)]*(?:internal|service|localhost)|\bheaders\s*:\s*\{[\s\S]{0,160}x-(?:org|tenant|user|project)-id/i.test(
      content,
    );
  if (
    !hasAuthOrTrustedContext(content) &&
    !/\b(?:worker|queue|job|webhook|cron)\b/i.test(content) &&
    !hasInternalForwardedBoundary
  ) {
    return [];
  }

  const risks: BoundaryRisk[] = [];
  const statements = collectStatements(content);

  for (const statement of statements) {
    const text = statement.text;
    if (!rawIdEvidence(text) && !rawIdEvidence(content)) continue;

    if (/\b(?:queue|job|jobs|worker|scanQueue|exportQueue)\s*\.\s*(?:add|enqueue|push|create)|\b(?:createScanJob|enqueueScan|enqueueExport|createWorkflowRun|process\w*Job)\s*\(/i.test(text)) {
      if (
        /\b(?:signScopedJobPayload|createScopedJobToken|scopedJobPayload|verifyScopedJobToken|revalidateRepositoryAccess|revalidateProjectAccess|revalidateScanAccess)\s*\(/i.test(
          before(content, content.indexOf(text) + text.length),
        ) ||
        (!hasClientScope(text) &&
          SAFE_HELPER_RE.test(before(content, content.indexOf(text) + text.length)))
      ) {
        continue;
      }
      risks.push(
        risk(file, {
          line: statement.line,
          severity: "critical",
          confidence: "high",
          boundary: "organization/project/repository/job",
          trustedContext: TRUSTED_CONTEXT_RE.test(content)
            ? "partial route or service access context"
            : "job payload",
          downstreamSink: "background job or queue payload",
          missingControl: "scoped job payload or worker revalidation",
          problem:
            "A background job or queue payload carries raw tenant, project, repository, scan, report, or provider IDs without a signed scoped payload or worker-side revalidation.",
          evidence: [
            `Sink line ${statement.line}: job or worker payload uses request/job resource IDs`,
            "no signed scoped job token or worker revalidation is visible before work",
          ],
          recommendation:
            "Create jobs only after proving the resource belongs to the trusted org/project scope, and pass a signed scoped payload or revalidate access inside the worker.",
        }),
      );
      continue;
    }

    if (/\b(?:createInstallationToken|listInstallationRepositories|github\.[\w.]+|octokit\.[\w.]+|checkoutRepository|stripe\.[\w.]+|billing\.[\w.]+|createCheckoutSession|fetchInvoice|getInvoice|getSubscription|updateSubscription|sendNotification|providerCall)\s*\(/i.test(text)) {
      // A GitHub install-repository/token call is authorized when the file proves
      // installation ownership (userCanAccessGitHubInstallation / linked-to-user /
      // consumed signed state) alongside signed user-bound state. The installation
      // id then flows from verified state, so a `input.installationId`-style
      // reference is server-resolved, not client-controlled.
      const provenInstallOwnership =
        /\b(?:userCanAccessGitHubInstallation|isGitHubInstallationLinkedToUser|consumeGitHubInstallState|consumeGitHubAuthorizeState)\s*\(/i.test(
          content,
        ) && hasSignedUserBoundState(content);
      if (
        provenInstallOwnership &&
        /\b(?:listInstallationRepositories|createInstallationToken)\s*\(/i.test(text)
      ) {
        continue;
      }
      if (
        !hasClientScope(text) &&
        (SAFE_HELPER_RE.test(before(content, content.indexOf(text) + text.length)) ||
          (/\b(?:listInstallationRepositories|createInstallationToken)\s*\(/i.test(text) &&
            hasSignedUserBoundState(content)) ||
          /\brepository\.(?:installation_id|installationId)|authorizedRepository\.(?:installation_id|installationId)|customer\.id|subscription\.id|invoice\.id/i.test(
            text,
          ))
      ) {
        continue;
      }
      risks.push(
        risk(file, {
          line: statement.line,
          severity: "critical",
          confidence: "high",
          boundary: /stripe|billing|invoice|subscription|customer/i.test(text)
            ? "organization/billing/customer"
            : "organization/project/repository/provider",
          trustedContext: hasAuthOrTrustedContext(content)
            ? "authenticated user or partial membership context"
            : "provider event",
          downstreamSink: "provider or integration action",
          missingControl: "server-owned provider ID mapping to tenant/org/project",
          problem:
            "A provider, billing, GitHub, integration, or notification call uses a request or payload ID without proving the ID maps to the authorized tenant, organization, project, repository, customer, or installation.",
          evidence: [
            `Sink line ${statement.line}: provider/integration action uses an untrusted resource ID`,
            "server-owned provider mapping or authorized installation/repository lookup is not visible",
          ],
          recommendation:
            "Resolve provider IDs through server-owned tenant, organization, project, repository, customer, or installation mappings before provider calls.",
        }),
      );
      continue;
    }

    if (/\b(?:getSignedUrl|createSignedUrl|downloadArtifact|downloadFile|deleteObject|storage\.(?:from|bucket)|bucket\.file|readFile|writeFile)\s*\(/i.test(text)) {
      if (
        /\b(?:assertStorageObjectAccess|assertArtifactAccess|deriveStorageKeyFromContext|getArtifactForScan|storageKeyFromContext|membership)\s*\(/i.test(
          before(content, content.indexOf(text) + text.length),
        ) ||
        /(?:session\.user\.id|membership\.organizationId|authorizedProject)/.test(text) ||
        (!hasClientScope(text) &&
          /\bstorageKey\b/.test(text) &&
          /\b(?:userId|membership|authorized|accessContext)\b/.test(before(content, content.indexOf(text))))
      ) {
        continue;
      }
      risks.push(
        risk(file, {
          line: statement.line,
          severity: "critical",
          confidence: "high",
          boundary: "organization/project/storage/artifact",
          trustedContext: "authenticated user or project access",
          downstreamSink: "storage object access or signed URL",
          missingControl: "storage ownership check or trusted scoped key derivation",
          problem:
            "A storage key, artifact ID, or object path from the request is used for download, deletion, or signed URL creation without proving it belongs to the authorized org/project/user.",
          evidence: [
            `Sink line ${statement.line}: storage operation uses a raw request or payload key`,
            "artifact ownership, membership check, or trusted key derivation is not visible",
          ],
          recommendation:
            "Derive storage keys from trusted user/org/project context or check artifact ownership before issuing signed URLs or storage operations.",
        }),
      );
      continue;
    }

    if (/\b(?:cache|redis|kv)\s*\.\s*(?:get|set|mget|hmget|hget|put)\s*\(|\bunstable_cache\s*\(/i.test(text)) {
      const keyText = text;
      const includesScope =
        /\b(?:tenant|org|organization|workspace|user)\b/i.test(keyText) ||
        /\$\{(?:membership\.organizationId|authorizedOrg|authorizedTenant|session\.user\.id|userId|tenantId|orgId|organizationId)\}/i.test(
          keyText,
        );
      if (includesScope) continue;
      risks.push(
        risk(file, {
          line: statement.line,
          severity: "critical",
          confidence: "high",
          boundary: "tenant/org/user/cache",
          trustedContext: "authenticated user or tenant-specific dashboard context",
          downstreamSink: "cache read/write",
          missingControl: "tenant/org/user/project key namespace",
          problem:
            "Tenant-specific data is read from or written to a cache key that omits the trusted tenant, organization, user, or project boundary.",
          evidence: [
            `Sink line ${statement.line}: cache key is based only on a resource ID or generic dashboard key`,
            "tenant/org/user/project namespace is not visible in the cache key",
          ],
          recommendation:
            "Include trusted tenant, organization, user, and project scope in cache keys for tenant-specific data.",
        }),
      );
      continue;
    }

    if (/\bfetch\s*\([^)]*(?:internal|service|localhost)|\bheaders\s*:\s*\{[\s\S]{0,160}x-(?:org|tenant|user|project)-id/i.test(text)) {
      if (/\b(?:signedBoundaryContext|verifyServiceSignature|signServiceRequest|serviceAuth|verifyBoundaryContext)\s*\(/i.test(before(content, content.indexOf(text) + text.length))) {
        continue;
      }
      risks.push(
        risk(file, {
          line: statement.line,
          severity: "high",
          confidence: "high",
          boundary: "cross-service/internal API",
          trustedContext: "browser/client request context",
          downstreamSink: "internal service request",
          missingControl: "server-signed boundary context or trusted service auth",
          problem:
            "An internal service call forwards user, organization, tenant, or project IDs from the client request without a server-signed boundary context or service authentication proof.",
          evidence: [
            `Sink line ${statement.line}: internal request forwards boundary headers or IDs`,
            "server-signed context or trusted service auth is not visible",
          ],
          recommendation:
            "Use server-signed boundary context or trusted service authentication, and re-check scope in the downstream service.",
        }),
      );
    }
  }

  return risks;
}

function detectWebhookMappingRisks(file: ClassifiedFile): BoundaryRisk[] {
  const content = file.content;
  const normalized = normalizePath(file.path).toLowerCase();
  if (!/\bwebhook\b/i.test(content) && !normalized.includes("webhook")) return [];
  if (!/\b(?:constructEvent|verifyWebhook|verifySignature|webhooks\.verify|stripe-signature|x-hub-signature)\b/i.test(content)) {
    return [];
  }
  if (/\b(?:mapCustomerToOrg|resolveCustomerForOrg|findOrgByCustomer|mapInstallationToOrg|resolveInstallationForOrg|findInstallationForOrg|serverOwnedCustomer|serverOwnedInstallation)\s*\(/i.test(content)) {
    return [];
  }
  // A fail-closed HMAC verification (createHmac + timingSafeEqual, rejecting when
  // no secret is configured) authenticates the payload, so acting on the
  // provider's own scoping key (e.g. GitHub installation_id) from the signed body
  // is authorized — this is not an unmapped-external-ID mutation.
  if (
    /\bcreateHmac\s*\(/.test(content) &&
    /\btimingSafeEqual\s*\(/.test(content) &&
    /\bif\s*\(\s*!\s*(?:secret|signature|sig)\b|no secret|return\s+false/i.test(content)
  ) {
    return [];
  }
  if (!/\b(?:customerId|customer|subscriptionId|installationId|repositoryId|externalId)\b/i.test(content)) {
    return [];
  }
  // `create(...)` excludes crypto constructors (createHmac/createHash/...), which
  // are signature-verification calls, not tenant-record mutations.
  if (
    !/\b(?:update|upsert|delete|mutate|save|create(?!Hmac|Hash|Cipher|Decipher|Sign|Verify)\w*)\s*\(/i.test(content) &&
    !/\bprisma\.\w+\.(?:update|upsert|delete|create)\s*\(/i.test(content)
  ) {
    return [];
  }

  return [
    risk(file, {
      line: firstLineOf(content, [/customerId/, /installationId/, /externalId/, /subscriptionId/]),
      severity: "high",
      confidence: "high",
      boundary: "webhook/provider/tenant",
      trustedContext: "verified provider webhook",
      downstreamSink: "provider event mutation",
      missingControl: "server-owned provider ID to tenant/org/customer mapping",
      problem:
        "The webhook verifies provider authenticity but mutates tenant records by customer, installation, repository, subscription, or external ID without mapping the provider object to a server-owned tenant, organization, project, or customer record.",
      evidence: [
        "provider signature verification is visible",
        "provider external ID is used for a mutation",
        "server-owned tenant/org/customer mapping is not visible before the mutation",
      ],
      recommendation:
        "After verifying the webhook signature, resolve provider IDs through server-owned tenant/org/customer mappings before mutating records or running side effects.",
    }),
  ];
}

function detectServiceContextIgnored(file: ClassifiedFile): BoundaryRisk[] {
  const content = file.content;
  if (!hasSaaSWorkflowSignal(file)) return [];

  const receivesContext =
    /\bfunction\s+\w*(?:ForUser|ForOrg|ForTenant|Scoped|WithAccess)\w*\s*\([^)]*(?:userId|orgId|organizationId|tenantId|projectId|membership|accessContext|ctx)[^)]*\)/i.test(
      content,
    ) ||
    /\b(?:userId|orgId|organizationId|tenantId|projectId|membership|accessContext|ctx)\s*:\s*(?:string|AccessContext|Membership)/i.test(
      content,
    );

  if (!receivesContext) return [];

  const statement = collectStatements(content).find(
    (candidate) =>
      /\b(?:findMany|getAll(?:Projects|Findings|Reports|Members|Repositories)|select\s*\()\b/i.test(
        candidate.text,
      ) &&
      SAAS_RESOURCE_RE.test(candidate.text) &&
      !/\bwhere\s*:/i.test(candidate.text),
  );

  if (!statement) return [];

  return [
    risk(file, {
      line: statement.line,
      severity: "high",
      confidence: "high",
      boundary: "service-layer tenant context",
      trustedContext: "function argument access context",
      downstreamSink: "service database query",
      missingControl: "use access context in downstream query",
      problem:
        "A service helper receives user, organization, tenant, project, membership, or access context but does not use that context in the downstream SaaS data query.",
      evidence: [
        "service function name or parameters indicate a trusted access context",
        `Sink line ${statement.line}: downstream query is not scoped by that context`,
      ],
      recommendation:
        "Require service-layer helpers to enforce the trusted access context in every downstream query or action.",
    }),
  ];
}

function detectAdminSupportBoundary(file: ClassifiedFile): BoundaryRisk[] {
  const content = file.content;
  const normalized = normalizePath(file.path).toLowerCase();
  // Require a real admin/support/impersonation signal — an admin/support route
  // segment or an admin/impersonation code token — not the substring "support"
  // buried in words like `isSupportedScanFile`/`unsupported` or prose such as
  // "contact support".
  const pathAdminSurface = /(?:^|\/)(?:admin|support|impersonat)/i.test(normalized);
  const codeAdminSignal =
    /\bimpersonat/i.test(content) ||
    /\b(?:requireAdmin|isAdmin|adminOnly|makeAdmin|actAsUser|targetUserId|supportAgent|supportTicket|requireSupportPermission|adminAudit|recordSupportAudit)\b/i.test(
      content,
    ) ||
    /\badmin\b/i.test(content);
  if (!pathAdminSurface && !codeAdminSignal) {
    return [];
  }
  const isSupportOrImpersonation =
    /(?:^|\/)(?:support|impersonat)/i.test(normalized) ||
    /\bimpersonat/i.test(content) ||
    /\b(?:supportAgent|supportTicket|requireSupportPermission|recordSupportAudit)\b/i.test(
      content,
    );
  const hasTenantCustomerScope =
    /\b(?:tenant|organization|customer|billing|subscription|project|repository)\b/i.test(
      content,
    );
  if (!isSupportOrImpersonation && !hasTenantCustomerScope) {
    return [];
  }
  if (!/\b(?:tenant|organization|customer|userId|targetUserId|user|impersonat|billing|subscription|project|repository)\b/i.test(content)) {
    return [];
  }
  if (/\badminAudit\w*\s*\(/i.test(content)) {
    return [];
  }
  if (
    /\b(?:requireSupportPermission|requirePermission|requireRole|requireAdmin)\s*\(/i.test(content) &&
    /\b(?:auditImpersonation|recordSupportAudit|auditLog|logSupportAccess)\s*\(/i.test(content) &&
    /\b(?:tenantId|organizationId|orgId|customerId|scope|authorizedTenant|authorizedOrg)\b/i.test(content)
  ) {
    return [];
  }
  if (!/\b(?:requireAuth|auth\s*\(|requireAdmin|targetUserId|userId|customerId|tenantId)/i.test(content)) {
    return [];
  }

  return [
    risk(file, {
      line: firstLineOf(content, [/impersonat/i, /tenantId/, /customerId/, /requireAdmin/, /requireAuth/]),
      severity: "critical",
      confidence: "high",
      boundary: "admin/support/impersonation",
      trustedContext: /\brequireAdmin\b/.test(content)
        ? "server-side admin check"
        : "authenticated user",
      downstreamSink: "tenant/customer support data access or impersonation",
      missingControl: "support permission plus scoped tenant selection and audit boundary",
      problem:
        "An admin/support/impersonation workflow accesses tenant or customer data without proving explicit support permission, scoped tenant selection, and audit logging before the access.",
      evidence: [
        "support, admin, tenant, customer, or impersonation access is visible",
        "complete support permission, scope, and audit boundary is not visible",
      ],
      recommendation:
        "Require explicit support/admin permission, prove the selected tenant/customer scope, and record an audit event before support or impersonation access.",
    }),
  ];
}

function detectPublicShareBoundary(file: ClassifiedFile): BoundaryRisk[] {
  const content = file.content;
  const normalized = normalizePath(file.path).toLowerCase();

  if (!/(?:share|public)/i.test(normalized) && !/\bshare\b/i.test(content)) {
    return [];
  }
  if (/\b(?:verifyShareToken|assertShareToken|assertPublicReport|public\s*:\s*true|isPublicReport)\s*\(/i.test(content)) {
    return [];
  }
  if (!/\b(?:reportId|artifactId|scanId|params\.id|params\.reportId|body\.reportId)\b/i.test(content)) {
    return [];
  }
  if (!/\b(?:Response|NextResponse)\.json|downloadArtifact|getSignedUrl|prisma\.(?:report|artifact|scan)\.find/i.test(content)) {
    return [];
  }

  return [
    risk(file, {
      line: firstLineOf(content, [/reportId/, /artifactId/, /scanId/, /findUnique/, /getSignedUrl/]),
      severity: "high",
      confidence: "high",
      boundary: "public share/report/artifact",
      trustedContext: "public or share route",
      downstreamSink: "report, artifact, or scan read",
      missingControl: "verified share token or public object proof",
      problem:
        "A public/share route reads a report, scan, or artifact by ID without proving a valid share token or intentional public object state.",
      evidence: [
        "public/share route accepts a report, scan, or artifact identifier",
        "share token or public object proof is not visible before the read",
      ],
      recommendation:
        "Verify a share token or public object flag against the requested report/artifact before returning private SaaS data.",
    }),
  ];
}

function detectManualReviewRisks(file: ClassifiedFile): BoundaryRisk[] {
  const content = file.content;
  if (!hasSaaSWorkflowSignal(file)) return [];
  if (!/\b(?:canAccess\w*|authorizeAccess\w*|policy\.can|withTenantBoundary\w*|accessHelper\w*|signJobPayload\w*|mapProvider\w*|scopedCacheKey\w*|internalOnly\w*|adminAudit\w*|withOrgContext\w*|projectProcedure\w*|orgProcedure\w*|providerMapping\w*|serviceBoundary\w*|verifyBoundary\w*)\s*\(/i.test(content)) {
    return [];
  }
  if (!/\b(?:findMany|queue|job|provider|github|stripe|cache|storage|fetch|workflow|report|export|scan)\b/i.test(content)) {
    return [];
  }
  if (SAFE_HELPER_RE.test(content)) return [];

  return [
    risk(file, {
      line: firstLineOf(content, [/canAccess/, /policy\.can/, /withTenantBoundary/, /providerMapping/, /queue/, /cache/, /fetch/]),
      severity: "info",
      confidence: "low",
      boundary: "unresolved SaaS access boundary",
      trustedContext: "unresolved helper or wrapper",
      downstreamSink: "SaaS workflow sink",
      missingControl: "locally proven boundary propagation",
      problem:
        "A helper, policy engine, wrapper, signed-payload helper, provider-mapping helper, cache helper, or internal-only boundary may enforce scope, but the detector cannot prove the trusted boundary reaches the downstream sink locally.",
      evidence: [
        "unresolved boundary helper or wrapper is visible",
        "downstream SaaS query, job, provider, cache, storage, internal API, workflow, report, or export sink is visible",
        "local evidence is insufficient for a high-confidence finding",
      ],
      recommendation:
        "Verify the helper enforces tenant/org/project/resource scope before the sink; otherwise add an explicit scoped query, mapping, signed job token, or worker revalidation.",
    }),
  ];
}

function dedupe(findings: BoundaryRisk[]): BoundaryRisk[] {
  const seen = new Set<string>();
  const results: BoundaryRisk[] = [];

  for (const finding of findings) {
    const key = `${finding.line}:${finding.boundary}:${finding.downstreamSink}:${finding.missingControl}`;
    if (seen.has(key)) continue;
    seen.add(key);
    results.push(finding);
  }

  return results;
}

function sortRisk(a: BoundaryRisk, b: BoundaryRisk): number {
  const severityRank = { critical: 4, high: 3, warning: 2, info: 1 };
  const confidenceRank = { high: 3, medium: 2, low: 1 };

  return (
    severityRank[b.severity] - severityRank[a.severity] ||
    confidenceRank[b.confidence] - confidenceRank[a.confidence] ||
    a.line - b.line
  );
}

function detectSaasAccessBoundary(file: ClassifiedFile): AuditV2DetectionResult[] {
  if (file.content.trim().length === 0) return [];
  if (!isRelevantFile(file)) return [];
  if (isSafeFilePath(file.path)) return [];

  const findings = dedupe([
    ...detectGitHubInstallState(file),
    ...detectCookieMutationWithoutSameOrigin(file),
    ...detectInternalDtoLeak(file),
    ...detectSensitiveActionBeforeOwnership(file),
    ...detectApiKeyRootPathScan(file),
    ...detectAdminSecretAndApiKeyBoundary(file),
    ...detectUnscopedDataAccess(file),
    ...detectJobProviderStorageCacheRisks(file),
    ...detectWebhookMappingRisks(file),
    ...detectServiceContextIgnored(file),
    ...detectAdminSupportBoundary(file),
    ...detectPublicShareBoundary(file),
    ...detectManualReviewRisks(file),
  ])
    .filter((finding) => isLineProductionReachable(file.content, finding.line))
    .sort(sortRisk);

  const seenLines = new Set<number>();

  return findings
    .filter((finding) => {
      if (seenLines.has(finding.line)) return false;
      seenLines.add(finding.line);
      return true;
    })
    .slice(0, 2)
    .map((finding) => ({
      status: finding.confidence === "low" ? "low_confidence" : "found",
      patternId: PATTERN_ID,
      severity: finding.severity,
      line: finding.line,
      confidence: finding.confidence,
      evidence: buildEvidence(finding),
    }));
}

export const saasAccessControlBoundaryV2Detector: AuditV2PatternDetector = {
  patternId: PATTERN_ID,
  detect: detectSaasAccessBoundary,
};
