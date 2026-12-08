import { Project, ScriptKind, SyntaxKind, type CallExpression } from "ts-morph";
import { FileRole, type ClassifiedFile } from "../types/file-role";
import type { AuditV2DeepAnalysisContext } from "../deep-analysis/deep-analysis-context";
import { buildSecurityContext } from "../security-context/security-context";
import type {
  AuditV2DetectionResult,
  AuditV2PatternDetector,
} from "./detector-contract";
import { isLineProductionReachable } from "../flow/production-reachability";
import { classifyCallSemantics } from "../flow/call-semantics";
import { analyzeMiddlewareCoverage } from "../config/middleware-coverage-model";

const DATABASE_WRITE_ID = "database_write";
const DATABASE_READ_ID = "database_read";
const DATABASE_QUERY_ID = "database_query";
const PROTECTED_LABEL = "protected";
const UNCERTAIN_LABEL = "uncertain";
const MIDDLEWARE_FILE_NAME_RE = /(?:^|\/)(?:middleware|proxy)\.(?:ts|js)$/i;

type AdminSurfaceType =
  | "admin-route"
  | "admin-api-route"
  | "dashboard-admin-page"
  | "role-management"
  | "user-management"
  | "organization-settings"
  | "billing-management"
  | "impersonation"
  | "audit-logs"
  | "secret-management"
  | "github-management"
  | "dangerous-action"
  | "ambiguous-admin-surface";

type AdminSurfaceEvidence = {
  surfaceType: AdminSurfaceType;
  detectedPrivilege: string;
  line: number;
  confidence: "high" | "medium" | "low";
};

type PrivilegedOperationEvidence = {
  kind:
    | "database_write"
    | "database_read"
    | "dangerous_action"
    | "admin_api_fetch"
    | "admin_route_shell";
  line: number;
  detectedPrivilege: string;
  text: string;
  confidence: "high" | "medium" | "low";
};

type AuthorizationAssessment = {
  protected: boolean;
  reason: string;
  evidence?: string;
};

type MiddlewareProtectionAssessment = {
  status: "none" | "protected" | "uncertain";
  evidence?: string;
};

const ADMIN_PATH_PATTERNS: Array<{
  surfaceType: AdminSurfaceType;
  pattern: RegExp;
  privilege: string;
  confidence: "high" | "medium" | "low";
}> = [
  {
    surfaceType: "admin-api-route",
    pattern: /(?:^|\/)api\/admin(?:\/|$)/i,
    privilege: "admin API route",
    confidence: "high",
  },
  {
    surfaceType: "admin-route",
    pattern: /(?:^|\/)admin(?:\/|$)/i,
    privilege: "admin route",
    confidence: "high",
  },
  {
    surfaceType: "dashboard-admin-page",
    pattern: /(?:^|\/)dashboard\/admin(?:\/|$)|(?:^|\/)admin-dashboard(?:\/|$)/i,
    privilege: "dashboard admin page",
    confidence: "high",
  },
  {
    surfaceType: "role-management",
    pattern: /(?:^|\/)(?:roles?|permissions?)(?:\/|$)/i,
    privilege: "role or permission management",
    confidence: "medium",
  },
  {
    surfaceType: "user-management",
    pattern: /(?:^|\/)(?:users?|members?)(?:\/|$)/i,
    privilege: "user management",
    confidence: "medium",
  },
  {
    surfaceType: "organization-settings",
    pattern: /(?:^|\/)(?:org|orgs|organization|organizations|workspace|workspaces|tenant|tenants)(?:\/|$)[\s\S]*(?:settings|members|roles|permissions|admin)/i,
    privilege: "organization settings or membership management",
    confidence: "medium",
  },
  {
    surfaceType: "billing-management",
    pattern:
      /(?:^|\/)(?:admin|manage|staff)(?:\/|$)[\s\S]*(?:billing|subscriptions?|invoices?|payments?)|(?:^|\/)(?:billing|subscriptions?|invoices?|payments?)(?:\/|$)[\s\S]*(?:admin|manage|staff)/i,
    privilege: "billing management",
    confidence: "medium",
  },
  {
    surfaceType: "impersonation",
    pattern: /(?:^|\/)impersonat/i,
    privilege: "user impersonation",
    confidence: "high",
  },
  {
    surfaceType: "audit-logs",
    pattern: /(?:^|\/)audit-?logs?(?:\/|$)/i,
    privilege: "audit log access",
    confidence: "medium",
  },
  {
    surfaceType: "secret-management",
    pattern: /(?:^|\/)(?:api-?keys?|secrets?|tokens?)(?:\/|$)/i,
    privilege: "API key or secret management",
    confidence: "medium",
  },
  {
    surfaceType: "github-management",
    pattern: /(?:^|\/)github(?:\/|$)[\s\S]*(?:installations?|repositories?|repos?)/i,
    privilege: "GitHub installation or repository management",
    confidence: "high",
  },
];

const DANGEROUS_ACTION_NAMES = [
  "createUser",
  "deleteUser",
  "grantAccess",
  "revokeAccess",
  "updateUserRole",
  "grantRole",
  "revokeRole",
  "impersonateUser",
  "deleteOrganization",
  "updateBilling",
  "rotateSecret",
  "createApiKey",
  "deleteApiKey",
  "deleteRepository",
  "changeOwner",
  "updatePermissions",
  "manageInstallation",
  "banUser",
  "suspendUser",
  "disableUser",
  "removeUser",
  "assignRole",
  "setRole",
  "makeAdmin",
  "removeAdmin",
  "promoteUser",
  "accessAll",
  "getAllUsers",
  "listAllOrders",
  "exportData",
] as const;

const DANGEROUS_ACTION_RE = new RegExp(
  `\\b(${DANGEROUS_ACTION_NAMES.join("|")})\\s*\\(`,
  "i",
);

const DANGEROUS_PROCEDURE_RE = new RegExp(
  `\\b(${DANGEROUS_ACTION_NAMES.join("|")})\\s*:`,
  "i",
);

const PRIVILEGED_CONTENT_PATTERNS: Array<{
  surfaceType: AdminSurfaceType;
  pattern: RegExp;
  privilege: string;
  confidence: "high" | "medium" | "low";
}> = [
  {
    surfaceType: "role-management",
    pattern:
      /\b(?:role|roles|permission|permissions|isAdmin|makeAdmin|grantRole|revokeRole|updateUserRole|setRole|assignRole)\b/i,
    privilege: "role or permission management",
    confidence: "high",
  },
  {
    surfaceType: "user-management",
    pattern:
      /\b(?:deleteUser|createUser|banUser|suspendUser|disableUser|removeUser|getAllUsers|user\.delete|users\.delete)\b/i,
    privilege: "user management",
    confidence: "high",
  },
  {
    surfaceType: "organization-settings",
    pattern:
      /\b(?:deleteOrganization|organizationMember|orgMember|workspaceMember|tenantMember|changeOwner|updatePermissions)\b/i,
    privilege: "organization or workspace administration",
    confidence: "medium",
  },
  {
    surfaceType: "billing-management",
    pattern:
      /\b(?:updateBilling|manageBilling|billingAdmin|adminBilling|paymentAdmin|stripe\.billingPortal|billingPortal)\b/i,
    privilege: "billing management",
    confidence: "medium",
  },
  {
    surfaceType: "impersonation",
    pattern: /\b(?:impersonate|impersonation|impersonateUser)\b/i,
    privilege: "user impersonation",
    confidence: "high",
  },
  {
    surfaceType: "audit-logs",
    pattern: /\b(?:auditLog|auditLogs|audit_logs)\b/i,
    privilege: "audit log access",
    confidence: "medium",
  },
  {
    surfaceType: "secret-management",
    pattern:
      /\b(?:rotateSecret|createApiKey|deleteApiKey|apiKey|api_key|secret|token)\b/i,
    privilege: "API key or secret management",
    confidence: "medium",
  },
  {
    surfaceType: "github-management",
    pattern:
      /\b(?:manageInstallation|installation_id|installationId|deleteRepository|repositories|repository|github)\b/i,
    privilege: "GitHub installation or repository management",
    confidence: "medium",
  },
  {
    surfaceType: "dangerous-action",
    pattern: DANGEROUS_ACTION_RE,
    privilege: "dangerous administrative action",
    confidence: "high",
  },
];

const TRUSTED_AUTHORIZATION_HELPER_RE =
  /\b(?:requireAdmin|assertAdmin|checkAdmin|requireRole|assertRole|requirePermission|assertPermission|hasPermission|withAdminAuth|withAdmin|withRole|withPermission|adminProcedure|createAdminHandler|adminHandler|requireOrgAdmin|assertOrgAdmin|requireOrganizationAdmin|requireOrgRole|requireOrgPermission|assertOrgPermission)\s*\(/i;

const TRUSTED_AUTHORIZATION_SIGNAL_RE =
  /\b(?:requireAdmin|assertAdmin|checkAdmin|requireRole|assertRole|requirePermission|assertPermission|hasPermission|withAdminAuth|withAdmin|withRole|withPermission|adminProcedure|createAdminHandler|adminHandler|requireOrgAdmin|assertOrgAdmin|requireOrganizationAdmin|requireOrgRole|requireOrgPermission|assertOrgPermission)\b/i;

const AUTH_ONLY_RE =
  /\b(?:requireAuth|requireUser|requireSession|requireAuthenticatedUser|assertAuth|assertUser|getServerSession|getSession|auth|getAuth|currentUser)\s*\(/i;

const ROLE_OR_PERMISSION_CHECK_RE =
  /\b(?:role|roles|actorRole|isAdmin|permissions?|canManage|canAdmin|canAccessAdmin|hasRole|hasPermission|ability\.can|policy\.can|authorize|allowedTo|membership|member|organizationMember|orgMember|workspaceMember|projectUsers)\b/i;

const SERVER_TRUSTED_AUTHZ_RE =
  /\b(?:session\.user|currentUser|authUser|user|member|membership|organizationMember|orgMember|workspaceMember|projectUsers)\??\.(?:role|roles|actorRole|isAdmin|permissions?)\b|\binput\.actorRole\b|\b(?:db|prisma)\.[a-zA-Z0-9_$]*(?:member|user|role|permission|organization|workspace|projectUsers)[a-zA-Z0-9_$]*\.(?:findUnique|findFirst|findMany)\s*\(|\b(?:requireAdmin|requireRole|requirePermission|hasRole|hasPermission|ability\.can|policy\.can|authorize)\s*\(/is;

const CLIENT_CONTROLLED_AUTHZ_RE =
  /\b(?:body|input|parsed|req\.body|requestBody|data|payload)\s*\.\s*(?:role|roles|isAdmin|permissions?|userId|customerId)\b|(?:searchParams|formData)\.get\s*\(\s*["'`](?:role|roles|isAdmin|permissions?|userId|customerId)["'`]\s*\)/i;

const HARDCODED_ADMIN_IDENTITY_RE =
  /\b(?:ADMIN_EMAILS|ADMIN_USERS|adminEmails|adminEmailAllowlist|allowedAdmins|adminAllowlist)\b|["'`][^"'`\s]+@[^"'`\s]+["'`][\s\S]{0,120}\b(?:admin|isAdmin|includes|allowed)\b/i;

const BLOCKING_RE =
  /\b(?:return|throw|redirect|notFound)\b|\bstatus\s*:\s*403\b|\bstatus\s*:\s*401\b|\bres\.status\s*\(\s*403\s*\)|\breply\.(?:code|status)\s*\(\s*403\s*\)|\bNextResponse\.redirect\s*\(/i;

const SERVER_COMPONENT_CLIENT_ONLY_RE =
  /^\s*["']use client["'];?/m;

const ADMIN_API_FETCH_RE =
  /\b(?:fetch|axios\.(?:get|post|put|patch|delete)|client\.(?:get|post|put|patch|delete))\s*\([^)]*["'`]\/api\/admin(?:\/|["'`])/i;

function isRelevantRole(file: ClassifiedFile): boolean {
  return (
    file.roles.includes(FileRole.API_ROUTE) ||
    file.roles.includes(FileRole.SERVER_ACTION) ||
    file.roles.includes(FileRole.PAGE) ||
    file.roles.includes(FileRole.SERVICE)
  );
}

function normalizePath(input: string): string {
  return input.replace(/\\/g, "/");
}

function isCodeLikeFile(file: ClassifiedFile): boolean {
  return /\.(?:ts|tsx|js|jsx|mjs|cjs)$/.test(file.path);
}

function isRootNonRuntimePath(path: string): boolean {
  const normalized = normalizePath(path)
    .replace(/^\.\/+/, "")
    .replace(/^\/+/, "")
    .toLowerCase();

  if (
    /^(?:docs?|readme(?:\.[a-z0-9]+)?|examples?|tests?|test|__tests__|fixtures?|mocks?)(?:\/|$)/.test(
      normalized,
    )
  ) {
    return true;
  }

  return (
    normalized.includes("/__generated__/") ||
    normalized.includes("/generated/") ||
    normalized.includes(".generated.") ||
    normalized.endsWith("/generated.ts") ||
    normalized.endsWith("/generated.tsx") ||
    normalized.endsWith("/generated.js") ||
    normalized.endsWith("/generated.jsx") ||
    normalized.endsWith("prisma/seed.ts") ||
    normalized.endsWith("prisma/seed.js") ||
    normalized.endsWith("scripts/seed.ts") ||
    normalized.endsWith("scripts/seed.js") ||
    normalized.endsWith("seed.ts") ||
    normalized.endsWith("seed.js")
  );
}

function isNextApiHelperUnderAppApi(file: ClassifiedFile): boolean {
  const normalized = normalizePath(file.path).toLowerCase();
  const appPath = pathInsideAppDirectory(normalized);

  if (
    !normalized.includes("/app/api/") &&
    !normalized.startsWith("app/api/") &&
    !appPath?.includes("/api/")
  ) {
    return false;
  }

  if (/\/route\.(?:ts|tsx|js|jsx)$/.test(normalized)) {
    return false;
  }

  return !/\bexport\s+(?:async\s+)?function\s+(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s*\(|\bexport\s+const\s+(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b|\bexport\s*\{\s*(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/.test(
    file.content,
  );
}

function stripCommentsPreserveLines(content: string): string {
  return content
    .replace(/\/\*[\s\S]*?\*\//g, (match) =>
      match
        .split(/\r?\n/)
        .map(() => "")
        .join("\n"),
    )
    .split(/\r?\n/)
    .map((line) => line.replace(/\/\/.*$/g, ""))
    .join("\n");
}

function lineNumberForIndex(content: string, index: number): number {
  return content.slice(0, Math.max(0, index)).split(/\r?\n/).length;
}

function findFirstLine(content: string, pattern: RegExp): number | null {
  const match = pattern.exec(content);
  return match ? lineNumberForIndex(content, match.index) : null;
}

function compact(text: string, limit = 220): string {
  const value = text.replace(/\s+/g, " ").trim();
  return value.length <= limit ? value : `${value.slice(0, limit - 3)}...`;
}

function appRouteBaseFromFilePath(filePath: string): string {
  const normalized = normalizePath(filePath);
  const appPath = pathInsideAppDirectory(normalized) ?? normalized;

  if (/\/route\.(?:ts|tsx|js|jsx)$/.test(appPath)) {
    return routePathFromAppPath(appPath.replace(/\/route\.(?:ts|tsx|js|jsx)$/, ""));
  }

  if (/\/page\.(?:ts|tsx|js|jsx)$/.test(appPath)) {
    return routePathFromAppPath(appPath.replace(/\/page\.(?:ts|tsx|js|jsx)$/, ""));
  }

  return routePathFromAppPath(appPath.replace(/\.(?:ts|tsx|js|jsx)$/, ""));
}

function pathInsideAppDirectory(normalizedPath: string): string | null {
  const srcAppMarker = "src/app/";
  const srcAppIndex = normalizedPath.indexOf(srcAppMarker);

  if (srcAppIndex >= 0) {
    return normalizedPath.slice(srcAppIndex + srcAppMarker.length);
  }

  if (normalizedPath.startsWith("app/")) {
    return normalizedPath.slice("app/".length);
  }

  const nestedAppMarker = "/app/";
  const nestedAppIndex = normalizedPath.indexOf(nestedAppMarker);

  if (nestedAppIndex >= 0) {
    return normalizedPath.slice(nestedAppIndex + nestedAppMarker.length);
  }

  return null;
}

function routePathFromAppPath(appPath: string): string {
  const routeParts = appPath.split("/").filter(isUrlRouteSegment);
  return `/${routeParts.join("/")}`;
}

function isUrlRouteSegment(segment: string): boolean {
  return Boolean(segment) && !/^\([^)]+\)$/.test(segment) && !segment.startsWith("@");
}

function findAdminSurface(file: ClassifiedFile): AdminSurfaceEvidence | null {
  const normalizedPath = normalizePath(file.path);
  const stripped = stripCommentsPreserveLines(file.content);

  for (const candidate of ADMIN_PATH_PATTERNS) {
    if (candidate.pattern.test(normalizedPath)) {
      return {
        surfaceType: candidate.surfaceType,
        detectedPrivilege: candidate.privilege,
        line: 1,
        confidence: candidate.confidence,
      };
    }
  }

  for (const candidate of PRIVILEGED_CONTENT_PATTERNS) {
    const line = findFirstLine(stripped, candidate.pattern);
    if (line !== null) {
      return {
        surfaceType: candidate.surfaceType,
        detectedPrivilege: candidate.privilege,
        line,
        confidence: candidate.confidence,
      };
    }
  }

  return null;
}

type SemanticPrivilegedOperationEvidence = {
  kind: "database_write" | "database_read";
  line: number;
  confidence: "low" | "medium" | "high";
};

function findSemanticPrivilegedDatabaseOperations(
  content: string,
  acceptedKinds: ReadonlySet<
    "database_write" | "database_read" | "database_query"
  >,
): SemanticPrivilegedOperationEvidence[] {
  const project = new Project({
    useInMemoryFileSystem: true,
    compilerOptions: {
      allowJs: true,
      checkJs: false,
    },
  });

  let sourceFile;

  try {
    sourceFile = project.createSourceFile(
      "src/p08-semantic-input.ts",
      content,
      {
        overwrite: true,
        scriptKind: ScriptKind.TS,
      },
    );
  } catch {
    return [];
  }

  const calls = sourceFile.getDescendantsOfKind(
    SyntaxKind.CallExpression,
  ) as CallExpression[];
  const operations: SemanticPrivilegedOperationEvidence[] = [];

  for (const call of calls) {
    const classification = classifyCallSemantics(call);

    if (
      classification.kind !== DATABASE_WRITE_ID &&
      classification.kind !== DATABASE_READ_ID &&
      classification.kind !== DATABASE_QUERY_ID
    ) {
      continue;
    }

    if (!acceptedKinds.has(classification.kind)) {
      continue;
    }

    operations.push({
      kind:
        classification.kind === DATABASE_WRITE_ID
          ? DATABASE_WRITE_ID
          : DATABASE_READ_ID,
      line: call.getStartLineNumber(),
      confidence: classification.confidence,
    });
  }

  return operations.sort(
    (a, b) => a.line - b.line || a.kind.localeCompare(b.kind),
  );
}

function findSemanticDatabaseWrites(
  content: string,
): SemanticPrivilegedOperationEvidence[] {
  return findSemanticPrivilegedDatabaseOperations(
    content,
    new Set([DATABASE_WRITE_ID]),
  );
}

function findSemanticDatabaseReads(
  content: string,
): SemanticPrivilegedOperationEvidence[] {
  return findSemanticPrivilegedDatabaseOperations(
    content,
    new Set([DATABASE_READ_ID, DATABASE_QUERY_ID]),
  );
}

function findTextualDatabaseReads(
  content: string,
): SemanticPrivilegedOperationEvidence[] {
  const lines = stripCommentsPreserveLines(content).split(/\r?\n/);
  const reads: SemanticPrivilegedOperationEvidence[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";

    if (
      /\b(?:prisma|db)\.[A-Za-z0-9_$]+\.(?:findMany|findFirst|findUnique|groupBy|select)\s*\(/i.test(
        line,
      )
    ) {
      reads.push({
        kind: DATABASE_READ_ID,
        line: index + 1,
        confidence: "medium",
      });
    }
  }

  return reads;
}

function findDangerousActionOperation(
  content: string,
): PrivilegedOperationEvidence | null {
  const lines = stripCommentsPreserveLines(content).split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const callMatch = DANGEROUS_ACTION_RE.exec(line);

    if (callMatch?.[1] && !/\bfunction\s+[A-Za-z_$][\w$]*\s*\(/.test(line)) {
      return {
        kind: "dangerous_action",
        line: index + 1,
        detectedPrivilege: callMatch[1],
        text: compact(line),
        confidence: "high",
      };
    }

    const procedureMatch = DANGEROUS_PROCEDURE_RE.exec(line);
    if (
      procedureMatch?.[1] &&
      /\b(?:protectedProcedure|publicProcedure|procedure|mutation|query|resolver)\b/i.test(
        line,
      )
    ) {
      return {
        kind: "dangerous_action",
        line: index + 1,
        detectedPrivilege: procedureMatch[1],
        text: compact(line),
        confidence: "medium",
      };
    }
  }

  return null;
}

function findAdminApiFetchOperation(
  content: string,
): PrivilegedOperationEvidence | null {
  const stripped = stripCommentsPreserveLines(content);
  const match = ADMIN_API_FETCH_RE.exec(stripped);

  if (!match) return null;

  return {
    kind: "admin_api_fetch",
    line: lineNumberForIndex(stripped, match.index),
    detectedPrivilege: "admin API request",
    text: compact(match[0]),
    confidence: "medium",
  };
}

function operationBlockFromLine(content: string, line: number): string {
  const lines = content.split(/\r?\n/);
  const start = Math.max(0, line - 1);
  const block: string[] = [];

  for (let index = start; index < Math.min(lines.length, start + 18); index += 1) {
    const currentLine = lines[index] ?? "";
    block.push(currentLine);

    if (index > start && /;\s*$/.test(currentLine)) {
      break;
    }
  }

  return block.join("\n");
}

function isTrustedEntitlementLookup(content: string, line: number): boolean {
  const nearby = operationBlockFromLine(content, line);
  const hasTrustedIdentity =
    /\b(?:session\.user\.id|userId|currentUser\.id|authUser\.id)\b/i.test(
      nearby,
    );

  return (
    (/\b(?:findUnique|findFirst)\s*\(/i.test(nearby) &&
      /\bselect\s*:\s*\{[\s\S]{0,220}\b(?:role|roles|isAdmin|permissions?|plan|tier|subscription)\s*:\s*true/i.test(
        nearby,
      ) &&
      hasTrustedIdentity) ||
    (/\b(?:organizationMember|orgMember|workspaceMember|projectUsers|membership|member)\b[\s\S]{0,220}\b(?:findUnique|findFirst|findMany)\s*\(/i.test(
      nearby,
    ) &&
      hasTrustedIdentity &&
      /\b(?:organizationId|orgId|workspaceId|tenantId|projectId)\b/i.test(
        nearby,
      ) &&
      /\brole\s*:\s*(?:\{[\s\S]{0,120}\bin\s*:|["'`](?:admin|owner|staff)["'`])|\bisAdmin\s*:\s*true|\bpermissions?\b/i.test(
        nearby,
      ))
  );
}

function dedupePrivilegedOperations(
  operations: PrivilegedOperationEvidence[],
): PrivilegedOperationEvidence[] {
  const seen = new Set<string>();
  const deduped: PrivilegedOperationEvidence[] = [];

  for (const operation of operations) {
    const key = `${operation.kind}:${operation.line}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(operation);
  }

  return deduped;
}

function findPrivilegedOperation(
  file: ClassifiedFile,
  surface: AdminSurfaceEvidence,
): PrivilegedOperationEvidence | null {
  const operations: PrivilegedOperationEvidence[] = [];

  for (const semanticWrite of findSemanticDatabaseWrites(file.content)) {
    operations.push({
      kind: "database_write",
      line: semanticWrite.line,
      detectedPrivilege: `${surface.detectedPrivilege} database write`,
      text: "database write",
      confidence: semanticWrite.confidence,
    });
  }

  const dangerousAction = findDangerousActionOperation(file.content);
  if (dangerousAction) operations.push(dangerousAction);

  const adminFetch = findAdminApiFetchOperation(file.content);
  if (adminFetch) operations.push(adminFetch);

  for (const semanticRead of [
    ...findSemanticDatabaseReads(file.content),
    ...findTextualDatabaseReads(file.content),
  ]) {
    if (isTrustedEntitlementLookup(file.content, semanticRead.line)) {
      continue;
    }

    operations.push({
      kind: "database_read",
      line: semanticRead.line,
      detectedPrivilege: `${surface.detectedPrivilege} database read`,
      text: "database read",
      confidence: semanticRead.confidence,
    });
  }

  const dedupedOperations = dedupePrivilegedOperations(operations);

  if (
    dedupedOperations.length === 0 &&
    file.roles.includes(FileRole.PAGE) &&
    surface.surfaceType !== "dangerous-action"
  ) {
    dedupedOperations.push({
      kind: "admin_route_shell",
      line: surface.line,
      detectedPrivilege: surface.detectedPrivilege,
      text: "admin route/page shell",
      confidence: "low",
    });
  }

  return (
    dedupedOperations.sort(
      (a, b) =>
        a.line - b.line ||
        operationScore(b) - operationScore(a) ||
        a.detectedPrivilege.localeCompare(b.detectedPrivilege),
    )[0] ?? null
  );
}

function operationScore(operation: PrivilegedOperationEvidence): number {
  switch (operation.kind) {
    case "database_write":
      return 5;
    case "dangerous_action":
      return 4;
    case "admin_api_fetch":
      return 3;
    case "database_read":
      return 2;
    case "admin_route_shell":
      return 1;
  }
}

function getContentBeforeLine(content: string, line: number): string {
  return content.split(/\r?\n/).slice(0, Math.max(0, line - 1)).join("\n");
}

function getContentThroughLine(content: string, line: number): string {
  return content.split(/\r?\n/).slice(0, Math.max(0, line)).join("\n");
}

function findVariableInitializer(
  contentBeforeGuard: string,
  variableName: string,
): string | null {
  const escaped = variableName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(
    `\\b(?:const|let|var)\\s+${escaped}\\s*=\\s*([\\s\\S]{0,900}?);`,
    "gi",
  );
  let last: RegExpExecArray | null = null;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(contentBeforeGuard)) !== null) {
    last = match;
  }

  if (last?.[1]) {
    return last[1].trim();
  }

  const singleLinePattern = new RegExp(
    `\\b(?:const|let|var)\\s+${escaped}\\s*=\\s*([^;\\n]+)`,
    "gi",
  );
  let singleLineLast: RegExpExecArray | null = null;
  let singleLineMatch: RegExpExecArray | null;

  while ((singleLineMatch = singleLinePattern.exec(contentBeforeGuard)) !== null) {
    singleLineLast = singleLineMatch;
  }

  return singleLineLast?.[1]?.trim() ?? null;
}

function extractGuardBlock(lines: string[], startIndex: number): string {
  const firstLine = lines[startIndex] ?? "";

  if (!firstLine.includes("{")) {
    return lines.slice(startIndex, Math.min(lines.length, startIndex + 2)).join("\n");
  }

  let depth = 0;
  const blockLines: string[] = [];

  for (let index = startIndex; index < Math.min(lines.length, startIndex + 16); index += 1) {
    const line = lines[index] ?? "";
    blockLines.push(line);

    for (const character of line) {
      if (character === "{") depth += 1;
      if (character === "}") depth -= 1;
    }

    if (depth <= 0 && index > startIndex) {
      break;
    }
  }

  return blockLines.join("\n");
}

function hasHardcodedAdminIdentity(text: string): boolean {
  return HARDCODED_ADMIN_IDENTITY_RE.test(text);
}

function usesClientControlledAuthorization(text: string): boolean {
  return CLIENT_CONTROLLED_AUTHZ_RE.test(text);
}

function isTrustedAuthorizationText(
  text: string,
  contentBeforeGuard: string,
): boolean {
  if (usesClientControlledAuthorization(text)) return false;
  if (hasHardcodedAdminIdentity(text)) return false;
  if (SERVER_TRUSTED_AUTHZ_RE.test(text)) return true;

  for (const variableMatch of text.matchAll(/\b([A-Za-z_$][\w$]*)\b/g)) {
    const name = variableMatch[1];
    if (!name || !/^(?:actor|adminUser|currentMember|isAdmin|can[A-Z]|has[A-Z]|allowed|authorized|membership|member)$/i.test(name)) {
      continue;
    }

    const initializer = findVariableInitializer(contentBeforeGuard, name);
    if (!initializer) continue;
    if (usesClientControlledAuthorization(initializer)) return false;
    if (hasHardcodedAdminIdentity(initializer)) return false;

    if (
      SERVER_TRUSTED_AUTHZ_RE.test(initializer) ||
      /\b(?:role|roles|isAdmin|permissions?|organizationMember|orgMember|workspaceMember|projectUsers)\b/i.test(
        initializer,
      )
    ) {
      return true;
    }
  }

  return false;
}

function blockHasRealControlFlowExit(blockText: string): boolean {
  return (
    /\breturn\b|\bthrow\b|\bredirect\s*\(|\bnotFound\s*\(/i.test(blockText) ||
    /\bres\.status\s*\(\s*403\s*\)\s*\.\s*(?:json|send|end)\s*\(/i.test(
      blockText,
    ) ||
    /\breply\.(?:code|status)\s*\(\s*403\s*\)\s*\.\s*send\s*\(/i.test(
      blockText,
    )
  );
}

function findBlockingAuthorizationCheckBefore(
  content: string,
  riskLine: number,
): AuthorizationAssessment | null {
  const stripped = stripCommentsPreserveLines(content);
  const lines = stripped.split(/\r?\n/);

  for (let index = 0; index < Math.min(riskLine, lines.length); index += 1) {
    const line = lines[index] ?? "";

    if (!ROLE_OR_PERMISSION_CHECK_RE.test(line)) {
      continue;
    }

    const blockText = extractGuardBlock(lines, index);
    const contentBeforeGuard = lines.slice(0, index).join("\n");

    if (!BLOCKING_RE.test(blockText) || !blockHasRealControlFlowExit(blockText)) {
      continue;
    }

    if (!isTrustedAuthorizationText(`${line}\n${blockText}`, contentBeforeGuard)) {
      continue;
    }

    return {
      protected: true,
      reason: "trusted server-side role or permission check blocks before the privileged operation",
      evidence: compact(line),
    };
  }

  return null;
}

const AUTHORIZATION_HELPER_CALL_RE =
  /\b((?:assert|require|check|ensure|verify|enforce|can|is|has)[A-Za-z0-9_$]*(?:Manage|Admin|Role|Permission|Perms|Access|Owner|Ownership|Policy|Ability|Authz|Member|Tenant|Org|Workspace)[A-Za-z0-9_$]*)\s*\(/g;

function authorizationHelperImplementationEnforces(implementation: string): boolean {
  const checksRoleOrPermission =
    /\b(?:role|roles|isAdmin|permission|permissions|membership|member)\b/i.test(
      implementation,
    ) ||
    /\bcan[A-Z][A-Za-z0-9_$]*\b/.test(implementation) ||
    /\.\s*(?:role|roles|permissions?)\b/i.test(implementation);

  const deniesUnauthorized =
    /\bthrow\b/.test(implementation) ||
    /\breturn\s+false\b/.test(implementation) ||
    /\b(?:Forbidden|Unauthorized)\b/.test(implementation) ||
    /\bstatus\s*:\s*40[13]\b/.test(implementation) ||
    /\bnotFound\s*\(/.test(implementation);

  return checksRoleOrPermission && deniesUnauthorized;
}

function getImportBindings(content: string): Map<string, string> {
  const bindings = new Map<string, string>();
  const importPattern = /import\s*\{([\s\S]*?)\}\s*from\s*["']([^"']+)["'];?/g;

  for (const match of content.matchAll(importPattern)) {
    const specifier = match[2] ?? "";

    for (const rawPart of (match[1] ?? "").split(",")) {
      const part = rawPart.trim();
      const bindingMatch =
        /^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/.exec(part);
      if (!bindingMatch?.[1]) continue;
      bindings.set(bindingMatch[2] ?? bindingMatch[1], specifier);
    }
  }

  return bindings;
}

function moduleExportsBinding(content: string, name: string): boolean {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(
    `export\\s+(?:async\\s+)?(?:function|const|let|var|class)\\s+${escaped}\\b`,
  ).test(content) ||
    new RegExp(`export\\s*\\{[^}]*\\b${escaped}\\b`).test(content);
}

// Resolves an imported module to a project file. Tries standard relative
// resolution first, then falls back to matching the specifier's basename plus
// the exported binding name. The fallback intentionally covers tsconfig path
// aliases (@/lib/...), monorepo package paths, and imperfect relative depths —
// the common real-world reasons a guard/validator import fails to resolve and a
// detector then false-flags the route.
function resolveImportedModuleFile(
  fromPath: string,
  specifier: string,
  bindingName: string,
  projectFiles: readonly ClassifiedFile[],
): ClassifiedFile | undefined {
  if (specifier.startsWith(".")) {
    const parts = fromPath.replace(/\\/g, "/").split("/");
    parts.pop();
    for (const segment of specifier.split("/")) {
      if (!segment || segment === ".") continue;
      if (segment === "..") parts.pop();
      else parts.push(segment);
    }
    const base = parts.join("/");
    const candidates = new Set(
      [".ts", ".tsx", ".js", ".jsx", "/index.ts", "/index.tsx", "/index.js"]
        .map((suffix) => `${base}${suffix}`)
        .concat(base),
    );
    const direct = projectFiles.find((candidate) =>
      candidates.has(candidate.path.replace(/\\/g, "/")),
    );
    if (direct) return direct;
  }

  const lastSegment = specifier.split("/").filter(Boolean).at(-1);
  if (!lastSegment) return undefined;
  const basenameRe = new RegExp(
    `(?:^|/)${lastSegment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:\\.(?:ts|tsx|js|jsx)|/index\\.(?:ts|tsx|js|jsx))$`,
  );

  return projectFiles.find(
    (candidate) =>
      basenameRe.test(candidate.path.replace(/\\/g, "/")) &&
      moduleExportsBinding(candidate.content, bindingName),
  );
}

function extractExportedFunctionSource(
  content: string,
  name: string,
): string | null {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const declaration = new RegExp(
    `export\\s+(?:async\\s+)?function\\s+${escaped}\\s*\\(`,
  ).exec(content);
  if (declaration) {
    const start = declaration.index;
    // Skip past the parameter list so a destructured/typed parameter brace
    // (e.g. `{ role: string }`) is not mistaken for the function body.
    const parenStart = content.indexOf("(", start);
    let parenDepth = 0;
    let afterParams = parenStart;
    for (let i = parenStart; i >= 0 && i < content.length; i += 1) {
      if (content[i] === "(") parenDepth += 1;
      else if (content[i] === ")") {
        parenDepth -= 1;
        if (parenDepth === 0) {
          afterParams = i + 1;
          break;
        }
      }
    }
    const braceStart = content.indexOf("{", afterParams);
    if (braceStart >= 0) {
      let depth = 0;
      for (let i = braceStart; i < content.length; i += 1) {
        if (content[i] === "{") depth += 1;
        else if (content[i] === "}") {
          depth -= 1;
          if (depth === 0) return content.slice(start, i + 1);
        }
      }
    }
  }
  const variable = new RegExp(`export\\s+const\\s+${escaped}\\s*=`).exec(content);
  if (variable) {
    const nextExport = content.indexOf("\nexport ", variable.index + 1);
    return content.slice(
      variable.index,
      nextExport >= 0 ? nextExport : content.length,
    );
  }
  return null;
}

// True when an imported authorization helper called before the privileged
// operation resolves to an implementation that actually enforces a role or
// permission gate. Only resolved-and-enforcing helpers are trusted, so a fake
// no-op guard is not mistaken for authorization.
function resolvedAuthorizationHelperEnforces(
  file: ClassifiedFile,
  projectFiles: readonly ClassifiedFile[] | undefined,
  riskLine: number,
): boolean {
  if (!projectFiles || projectFiles.length === 0) return false;

  const before = getContentThroughLine(file.content, riskLine);
  const bindings = getImportBindings(file.content);

  for (const match of before.matchAll(AUTHORIZATION_HELPER_CALL_RE)) {
    const name = match[1];
    if (!name) continue;
    const specifier = bindings.get(name);
    if (!specifier) continue;

    const target = resolveImportedModuleFile(
      file.path,
      specifier,
      name,
      projectFiles,
    );
    if (!target) continue;

    const implementation = extractExportedFunctionSource(target.content, name);
    if (implementation && authorizationHelperImplementationEnforces(implementation)) {
      return true;
    }
  }

  return false;
}

function findDirectAuthorizationHelperBefore(
  content: string,
  riskLine: number,
): AuthorizationAssessment | null {
  const before = stripCommentsPreserveLines(getContentThroughLine(content, riskLine));

  if (hasHardcodedAdminIdentity(before)) {
    return null;
  }

  const helperMatch = TRUSTED_AUTHORIZATION_SIGNAL_RE.exec(before);
  if (!helperMatch) {
    return null;
  }

  return {
    protected: true,
    reason: "trusted admin/role/permission helper is called before the privileged operation",
    evidence: compact(helperMatch[0]),
  };
}

function expressRouteHasAdminMiddlewareBeforeHandler(
  content: string,
  riskLine: number,
): AuthorizationAssessment | null {
  const before = stripCommentsPreserveLines(getContentThroughLine(content, riskLine));
  const routePattern =
    /\b(?:app|router|fastify)\s*\.\s*(?:get|post|put|patch|delete|route)\s*\(([^;\n]+)/gi;

  for (const match of before.matchAll(routePattern)) {
    const routeText = match[1] ?? "";
    if (!/["'`][^"'`]*(?:\/admin|\/api\/admin|\/manage|\/staff)[^"'`]*["'`]/i.test(routeText)) {
      continue;
    }

    const adminIndex = routeText.search(TRUSTED_AUTHORIZATION_SIGNAL_RE);
    if (adminIndex < 0) continue;

    const handlerIndex = routeText.search(/\basync\b|\(\s*(?:req|request|ctx|context)\b|function\s*\(/i);
    if (handlerIndex >= 0 && adminIndex > handlerIndex) {
      continue;
    }

    return {
      protected: true,
      reason: "Express/Fastify admin middleware runs before the handler",
      evidence: compact(match[0]),
    };
  }

  return null;
}

function hasStrongInlineAuthorizationBefore(
  content: string,
  riskLine: number,
): AuthorizationAssessment {
  const directHelper = findDirectAuthorizationHelperBefore(content, riskLine);
  if (directHelper) return directHelper;

  const expressMiddleware = expressRouteHasAdminMiddlewareBeforeHandler(
    content,
    riskLine,
  );
  if (expressMiddleware) return expressMiddleware;

  const blockingCheck = findBlockingAuthorizationCheckBefore(content, riskLine);
  if (blockingCheck) return blockingCheck;

  return {
    protected: false,
    reason: inferMissingGuardReason(content, riskLine),
  };
}

function hasAuthorizationSignalAfter(content: string, riskLine: number): boolean {
  const after = stripCommentsPreserveLines(
    content.split(/\r?\n/).slice(riskLine).join("\n"),
  );

  return (
    TRUSTED_AUTHORIZATION_SIGNAL_RE.test(after) ||
    ROLE_OR_PERMISSION_CHECK_RE.test(after)
  );
}

function hasNonBlockingForbiddenBefore(content: string, riskLine: number): boolean {
  const before = stripCommentsPreserveLines(getContentBeforeLine(content, riskLine));
  return (
    /\bstatus\s*:\s*403\b|Forbidden|Unauthorized/i.test(before) &&
    !/\breturn\b|\bthrow\b/.test(before)
  );
}

function inferMissingGuardReason(content: string, riskLine: number): string {
  const before = stripCommentsPreserveLines(getContentBeforeLine(content, riskLine));

  if (SERVER_COMPONENT_CLIENT_ONLY_RE.test(content)) {
    return "only client-side admin UI or redirect logic is visible; no server-side role or permission guard runs before the privileged surface";
  }

  if (hasAuthorizationSignalAfter(content, riskLine)) {
    return "a role or permission check appears after the privileged operation, so it cannot protect the data/action";
  }

  if (hasNonBlockingForbiddenBefore(content, riskLine)) {
    return "a 401/403 response is created before the privileged operation, but no blocking return/throw was proven";
  }

  if (hasHardcodedAdminIdentity(before)) {
    return "the visible admin check relies on a hardcoded email/user allowlist instead of a generic trusted role or permission source";
  }

  if (usesClientControlledAuthorization(before)) {
    return "the visible role/isAdmin/permission check trusts request-controlled input";
  }

  if (AUTH_ONLY_RE.test(before)) {
    return "authentication-only checks such as requireAuth() do not prove admin role or permission authorization";
  }

  if (ROLE_OR_PERMISSION_CHECK_RE.test(before)) {
    return "a role-like signal exists, but no trusted blocking server-side role or permission enforcement was proven before the privileged operation";
  }

  return "no trusted server-side role or permission enforcement was proven before the privileged data/action";
}

function isMiddlewareFile(file: ClassifiedFile): boolean {
  return MIDDLEWARE_FILE_NAME_RE.test(normalizePath(file.path));
}

function routePathFamily(routePath: string): "api" | "admin" | "other" {
  const normalized = routePath.toLowerCase();
  if (normalized.startsWith("/api/")) return "api";
  if (
    normalized.startsWith("/admin") ||
    normalized.startsWith("/manage") ||
    normalized.startsWith("/staff")
  ) {
    return "admin";
  }
  return "other";
}

function matcherCoversRoutePath(pattern: string, routePath: string): boolean {
  const matcher = pattern.trim().replace(/\\/g, "/");
  const normalizedRoute = routePath.toLowerCase();
  const normalizedMatcher = matcher.toLowerCase();

  if (
    normalizedMatcher === "/:path*" ||
    normalizedMatcher === "/(.*)" ||
    normalizedMatcher.startsWith("/((?!") ||
    normalizedMatcher.startsWith("/((?=")
  ) {
    return true;
  }

  let base = normalizedMatcher
    .replace(/\/:path\*$/, "")
    .replace(/\/\(\.\*\)$/, "")
    .replace(/\(\.\*\)$/, "")
    .replace(/\(\?:\.\*\)$/, "");

  if (base.endsWith("/")) base = base.slice(0, -1);

  if (base.length === 0) return false;

  return normalizedRoute === base || normalizedRoute.startsWith(`${base}/`);
}

function middlewareContentMentionsRoute(content: string, routePath: string): boolean {
  const escaped = routePath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const firstTwoSegments = `/${routePath.split("/").filter(Boolean).slice(0, 2).join("/")}`;
  const escapedPrefix = firstTwoSegments.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  return (
    new RegExp(`pathname\\.startsWith\\(\\s*["'\`]${escapedPrefix}`, "i").test(
      content,
    ) ||
    new RegExp(`["'\`]${escaped}(?:/|["'\`])`, "i").test(content)
  );
}

function middlewareProtectsAdminRoute(
  file: ClassifiedFile,
  projectFiles?: readonly ClassifiedFile[],
): MiddlewareProtectionAssessment {
  if (!projectFiles) return { status: "none" };

  const routePath = appRouteBaseFromFilePath(file.path);
  if (!routePath || routePath === "/") return { status: "none" };

  const family = routePathFamily(routePath);
  let sawAdminAuthMiddlewareWithoutCoverage = false;

  for (const middleware of projectFiles.filter(isMiddlewareFile)) {
    const lineCount = middleware.content.split(/\r?\n/).length;
    const authorization = hasStrongInlineAuthorizationBefore(
      middleware.content,
      lineCount,
    );

    if (!authorization.protected) {
      continue;
    }

    const coverage = analyzeMiddlewareCoverage([
      {
        path: middleware.path,
        content: middleware.content,
      },
    ]);

    const coversByMatcher = coverage.matchers.some((matcher) =>
      matcherCoversRoutePath(matcher.pattern, routePath),
    );
    const coversByContent = middlewareContentMentionsRoute(
      middleware.content,
      routePath,
    );
    const coversByFamily =
      family === "admin"
        ? coverage.coveredPrivateRouteFamilies.includes("admin")
        : family === "api"
          ? coverage.coveredPrivateRouteFamilies.includes("api") &&
            (/\/api\/admin/i.test(middleware.content) ||
              coverage.matchers.some((matcher) =>
                matcherCoversRoutePath(matcher.pattern, "/api/admin"),
              ))
          : false;

    if (coversByMatcher || coversByContent || coversByFamily) {
      return {
        status: PROTECTED_LABEL,
        evidence: `${middleware.path} has admin authorization coverage for ${routePath}.`,
      };
    }

    sawAdminAuthMiddlewareWithoutCoverage = true;
  }

  if (sawAdminAuthMiddlewareWithoutCoverage) {
    return {
      status: UNCERTAIN_LABEL,
      evidence:
        "Admin authorization middleware was found, but its matcher or path condition did not prove coverage for this route.",
    };
  }

  return { status: "none" };
}

function parentLayoutProtectsAdminRoute(
  file: ClassifiedFile,
  projectFiles?: readonly ClassifiedFile[],
): MiddlewareProtectionAssessment {
  if (!projectFiles) return { status: "none" };
  if (file.roles.includes(FileRole.API_ROUTE)) return { status: "none" };

  const normalizedPath = normalizePath(file.path);
  const layouts = projectFiles.filter((candidate) => {
    const normalized = normalizePath(candidate.path);
    return /\/layout\.(?:ts|tsx|js|jsx)$/.test(normalized);
  });

  for (const layout of layouts) {
    const layoutDir = normalizePath(layout.path).replace(
      /\/layout\.(?:ts|tsx|js|jsx)$/,
      "/",
    );

    if (!normalizedPath.startsWith(layoutDir)) {
      continue;
    }

    if (SERVER_COMPONENT_CLIENT_ONLY_RE.test(layout.content)) {
      continue;
    }

    const lineCount = layout.content.split(/\r?\n/).length;
    const authorization = hasStrongInlineAuthorizationBefore(
      layout.content,
      lineCount,
    );

    if (authorization.protected) {
      return {
        status: PROTECTED_LABEL,
        evidence: `${layout.path} protects child admin route with ${authorization.reason}.`,
      };
    }
  }

  return { status: "none" };
}

function inferConfidence(
  file: ClassifiedFile,
  surface: AdminSurfaceEvidence,
  operation: PrivilegedOperationEvidence,
): "high" | "medium" | "low" {
  if (operation.kind === "admin_route_shell") return "low";
  if (file.roles.includes(FileRole.API_ROUTE) && surface.confidence === "high") {
    return "high";
  }
  if (
    file.roles.includes(FileRole.PAGE) &&
    surface.confidence === "high" &&
    operation.kind === "database_read"
  ) {
    return "high";
  }
  if (operation.kind === "database_write" && surface.confidence !== "low") {
    return "high";
  }
  if (surface.confidence === "low" || operation.confidence === "low") {
    return "low";
  }
  return "medium";
}

function buildAdminAuthorizationEvidence(input: {
  file: ClassifiedFile;
  surface: AdminSurfaceEvidence;
  operation: PrivilegedOperationEvidence;
  missingGuardReason: string;
  deepContext?: AuditV2DeepAnalysisContext;
  externalEvidence?: string;
}): string {
  const context = buildSecurityContext(input.file, input.deepContext);
  const lines = [
    "Admin-looking operation exists but no visible admin role check was proven before it.",
    `File: ${input.file.path}`,
    `Surface type: ${input.surface.surfaceType}`,
    `Detected privilege: ${input.operation.detectedPrivilege}`,
    `Privileged operation: ${input.operation.kind} on line ${input.operation.line} (${input.operation.text}).`,
    `Missing guard reason: ${input.missingGuardReason}`,
    "Recommendation: enforce requireAdmin(), requireRole(), requirePermission(), adminProcedure, withAdminAuth(), or an org-scoped owner/admin membership check on the server before reaching this data/action.",
  ];

  if (input.externalEvidence) {
    lines.push(`External protection analysis: ${input.externalEvidence}`);
  }

  if (context.authorization.hasAdminIntent) {
    lines.push(
      "Authorization context: admin or privileged action intent was detected.",
    );
  }

  if (context.authorization.hasRoleCheck) {
    lines.push("Authorization context: a role or permission signal was detected.");
  } else {
    lines.push(
      "Authorization context: no role or permission signal was detected before the privileged action.",
    );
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

  return lines.join("\n");
}

export const adminRoleV2Detector: AuditV2PatternDetector = {
  patternId: "P08-V2",

  detect(
    file: ClassifiedFile,
    projectFiles?: ClassifiedFile[],
    deepContext?: AuditV2DeepAnalysisContext,
  ): AuditV2DetectionResult[] {
    if (file.content.trim().length === 0) return [];
    if (!isCodeLikeFile(file)) return [];
    if (isRootNonRuntimePath(file.path)) return [];
    if (!isRelevantRole(file)) return [];
    if (isNextApiHelperUnderAppApi(file)) return [];

    const surface = findAdminSurface(file);
    if (!surface) return [];

    const operation = findPrivilegedOperation(file, surface);
    if (!operation) return [];

    if (!isLineProductionReachable(file.content, operation.line)) {
      return [];
    }

    const inlineAuthorization = hasStrongInlineAuthorizationBefore(
      file.content,
      operation.line,
    );
    if (inlineAuthorization.protected) return [];

    // An imported authorization helper (e.g. assertCanManageUsers) whose resolved
    // implementation actually enforces a role/permission gate protects the route,
    // even though its call name is not a recognized inline keyword.
    if (resolvedAuthorizationHelperEnforces(file, projectFiles, operation.line)) {
      return [];
    }

    const layoutProtection = parentLayoutProtectsAdminRoute(file, projectFiles);
    if (layoutProtection.status === PROTECTED_LABEL) return [];

    const middlewareProtection = middlewareProtectsAdminRoute(file, projectFiles);
    if (middlewareProtection.status === PROTECTED_LABEL) return [];

    const externalEvidence =
      layoutProtection.evidence ?? middlewareProtection.evidence;
    const confidence =
      layoutProtection.status === UNCERTAIN_LABEL ||
      middlewareProtection.status === UNCERTAIN_LABEL
        ? "low"
        : inferConfidence(file, surface, operation);
    const status = confidence === "low" ? "low_confidence" : "found";
    const severity =
      confidence === "low" || operation.kind === "admin_route_shell"
        ? "warning"
        : undefined;

    return [
      {
        status,
        patternId: "P08-V2",
        severity,
        line: operation.line,
        confidence,
        evidence: buildAdminAuthorizationEvidence({
          file,
          surface,
          operation,
          missingGuardReason:
            externalEvidence && confidence === "low"
              ? `${inlineAuthorization.reason}; ${externalEvidence}`
              : inlineAuthorization.reason,
          deepContext,
          externalEvidence,
        }),
      },
    ];
  },
};
