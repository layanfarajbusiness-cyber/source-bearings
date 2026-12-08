import { FileRole, type ClassifiedFile } from "../types/file-role";
import type { AuditV2DeepAnalysisContext } from "../deep-analysis/deep-analysis-context";
import type {
  AuditV2DetectionResult,
  AuditV2PatternDetector,
} from "./detector-contract";
import {
  buildSecurityContext,
  hasSensitiveData,
  hasSink,
  type SensitiveDataKind,
} from "../security-context/security-context";
import {
  hasFakeResolvedAuthHelper,
  hasStrongResolvedAuthHelper,
  resolveCalledHelperContexts,
} from "../security-context/helper-context";
import { isLikelyPublicRoute, isTinyWrapper } from "./shared/file-role-guards";
import {
  analyzeMiddlewareCoverage,
  matcherCoversFamily,
  type PrivateRouteFamily,
} from "../config/middleware-coverage-model";
const PROTECTED_LABEL = "protected";
const UNCERTAIN_TEXT = "uncertain";

const MIDDLEWARE_TS = "middleware.ts";

const PRIVATE_ROUTE_SEGMENTS = [
  "/dashboard",
  "/account",
  "/settings",
  "/profile",
  "/orders",
  "/billing",
  "/subscriptions",
  "/invoices",
  "/projects",
  "/repositories",
  "/scans",
  "/audits",
  "/findings",
  "/reports",
  "/workflows",
  "/integrations",
  "/uploads",
  "/files",
  "/admin",
  "/inbox",
  "/notifications",
  "/messages",
  "/workspace",
  "/organization",
  "/organizations",
  "/members",
  "/team",
  "/manage",
  "/portal",
  "/private",
  "/api/me",
  "/api/user",
  "/api/users/current",
  "/api/account",
  "/api/profile",
  "/api/settings",
  "/api/billing",
  "/api/projects",
  "/api/repositories",
  "/api/scans",
  "/api/findings",
  "/api/reports",
  "/api/workflows",
  "/api/integrations",
  "/api/uploads",
  "/api/files",
  "/api/github/installations",
  "/api/github/repositories",
  "/api/dashboard",
  "/api/private",
  "/api/internal",
];

const AUTH_SIGNALS = [
  "auth()",
  "auth.protect(",
  "getAuth(",
  "currentUser(",
  "getServerSession(",
  "getSession(",
  "requireAuth",
  "requireUser",
  "requireSession",
  "requireAuthenticatedUser",
  "assertAuth",
  "assertUser",
  "assertSession",
  "withAuth",
  "redirect('/login')",
  'redirect("/login")',
  "redirect('/sign-in')",
  'redirect("/sign-in")',
  "verifyToken(",
  "auth.getUser(",
  ".auth.getUser(",
  "getAuthUserFromRequest(",

  "requireAdmin",
  "requireAdmin(",
  "assertAdmin",
  "assertAdmin(",
  "checkAdmin",
  "checkAdmin(",
  "requireRole",
  "requireRole(",
];

function isRouteOrPage(file: ClassifiedFile): boolean {
  return (
    file.roles.includes(FileRole.PAGE) ||
    file.roles.includes(FileRole.API_ROUTE) ||
    file.roles.includes(FileRole.SERVER_ACTION) ||
    isFrameworkRequestSurface(file)
  );
}

function isNextRouteEntrypoint(file: ClassifiedFile): boolean {
  const normalized = normalizePath(file.path).toLowerCase();

  if (file.roles.includes(FileRole.SERVER_ACTION)) {
    return isServerActionSurface(file);
  }

  if (isFrameworkRequestSurface(file)) {
    return true;
  }

  if (file.roles.includes(FileRole.PAGE)) {
    return /\/(page)\.(ts|tsx|js|jsx)$/.test(normalized);
  }

  if (!file.roles.includes(FileRole.API_ROUTE)) {
    return false;
  }

  // Canonical Next App Router API entrypoint.
  if (/\/route\.(ts|tsx|js|jsx)$/.test(normalized)) {
    return true;
  }

  // Non-canonical helper files under /api should not be treated as routes just
  // because they export functions, unless the file itself is named like a route
  // handler in a pages-style API shape.
  if (/\/api\/[^/]+\.(ts|tsx|js|jsx)$/.test(normalized)) {
    return (
      /\bexport\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s*\(/.test(
        file.content,
      ) ||
      /\bexport\s+const\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/.test(
        file.content,
      ) ||
      /\bexport\s*\{\s*(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s*\}/.test(
        file.content,
      )
    );
  }

  return false;
}

function isServerActionSurface(file: ClassifiedFile): boolean {
  return (
    file.roles.includes(FileRole.SERVER_ACTION) ||
    /["']use server["']/.test(file.content) ||
    /\bexport\s+async\s+function\s+\w+/.test(file.content)
  );
}

function isFrameworkRequestSurface(file: ClassifiedFile): boolean {
  const content = file.content;

  return (
    /\b(?:router|app)\s*\.\s*(?:get|post|put|patch|delete|all)\s*\(/i.test(
      content,
    ) ||
    /\bfastify\s*\.\s*(?:get|post|put|patch|delete|route)\s*\(/i.test(
      content,
    ) ||
    /\b(?:koaRouter|router)\s*\.\s*(?:get|post|put|patch|delete|all)\s*\(/i.test(
      content,
    ) ||
    /\bnew\s+Hono\s*\(/.test(content) ||
    /\b(?:publicProcedure|protectedProcedure)\s*\.(?:query|mutation)\s*\(/.test(
      content,
    ) ||
    /\b(?:query|mutation)\s*:\s*\{[\s\S]{0,400}\b(?:viewer|account|project|repository|scan|finding|report|billing|settings)\b/i.test(
      content,
    ) ||
    /@(?:Controller|Get|Post|Put|Patch|Delete)\s*\(/.test(content)
  );
}

function normalizePath(path: string): string {
  return path.replace(/\\/g, "/");
}

function isRootNonRuntimePath(path: string): boolean {
  const normalized = normalizePath(path)
    .replace(/^\.\/+/, "")
    .replace(/^\/+/, "")
    .toLowerCase();

  return /^(?:examples?|tests?|__tests__|fixtures?|mocks?)(?:\/|$)/.test(
    normalized,
  );
}

function isPrivatePath(path: string): boolean {
  const normalized = normalizePath(path).toLowerCase();
  const appRoutePath = routePathFromAppFile(path)?.toLowerCase() ?? "";

  return (
    normalized.includes("/api/cron/") ||
    PRIVATE_ROUTE_SEGMENTS.some(
      (segment) =>
        normalized.includes(segment) || appRoutePath.startsWith(segment),
    ) ||
    appRoutePath === "/app" ||
    appRoutePath.startsWith("/app/")
  );
}

const AUTH_CALL_PATTERNS = [
  /\bauth\s*\(/,
  /\bauth\.protect\s*\(/,
  /\bauth\s*\(\s*\)\.protect\s*\(/,
  /\bgetAuth\s*\(/,
  /\bcurrentUser\s*\(/,
  /\bgetServerSession\s*\(/,
  /\bgetSession\s*\(/,
  /\brequireAuth\s*\(/,
  /\brequireUser\s*\(/,
  /\brequireSession\s*\(/,
  /\brequireAuthenticatedUser\s*\(/,
  /\bassertAuth\s*\(/,
  /\bassertUser\s*\(/,
  /\bassertSession\s*\(/,
  /\bwithAuth\s*\(/,
  /\bverifyToken\s*\(/,
  /\bcookies\s*\(/,
  /\bauth\.getUser\s*\(/,
  /\.auth\.getUser\s*\(/,
  /\bgetAuthUserFromRequest\s*\(/,
  /\brequireAdmin\s*\(/,
  /\bassertAdmin\s*\(/,
  /\bcheckAdmin\s*\(/,
  /\brequireRole\s*\(/,
  /\bredirect\s*\(\s*["']\/login["']\s*\)/,
  /\bredirect\s*\(\s*["']\/sign-in["']\s*\)/,
  /\bsession\.user\b/,
];

function hasAuthSignal(content: string): boolean {
  return AUTH_CALL_PATTERNS.some((pattern) => pattern.test(content));
}

// Recognizes a common hand-rolled middleware auth gate that named auth helpers
// miss: it reads a session/auth credential (cookie, header, or token) AND blocks
// unauthenticated requests (redirect to a login/sign-in route, or a 401/403).
// Both halves are required so a middleware that merely touches a cookie, or one
// that only sets headers, is not mistaken for authentication.
function hasCookieSessionAuthGate(content: string): boolean {
  const readsCredential =
    /\bget\s*\(\s*["'`](?:cookie|authorization|session|token|sb-[^"'`]*|__session)["'`]/i.test(
      content,
    ) ||
    /\bcookies?\b[\s\S]{0,120}\b(?:session|sessionToken|accessToken|authToken|jwt|token|auth)\b/i.test(
      content,
    ) ||
    /\b(?:session|sessionToken|accessToken|authToken)\s*=/.test(content) ||
    /\.(?:includes|startsWith|match|test)\s*\(\s*[^)]*(?:session|token|auth)/i.test(
      content,
    );

  const blocksUnauthenticated =
    /\bNextResponse\.redirect\b[\s\S]{0,160}\/(?:login|sign-?in|signin|auth)\b/i.test(
      content,
    ) ||
    /\bredirect\s*\(\s*(?:new\s+URL\s*\(\s*)?["'`]\/(?:login|sign-?in|signin)\b/i.test(
      content,
    ) ||
    /\bstatus\s*:\s*(?:401|403)\b/.test(content) ||
    /\bnew\s+Response\s*\([\s\S]{0,120}\b(?:401|403)\b/.test(content) ||
    /\b(?:Unauthorized|Forbidden)\b/.test(content);

  return readsCredential && blocksUnauthenticated;
}

function middlewareEnforcesAuth(content: string): boolean {
  return hasAuthSignal(content) || hasCookieSessionAuthGate(content);
}

function isMiddlewareFile(file: ClassifiedFile): boolean {
  const path = normalizePath(file.path).toLowerCase();

  return (
    path === MIDDLEWARE_TS ||
    path === "middleware.js" ||
    path === "src/middleware.ts" ||
    path === "src/middleware.js" ||
    path === "proxy.ts" ||
    path === "proxy.js" ||
    path === "src/proxy.ts" ||
    path === "src/proxy.js" ||
    path.endsWith("/middleware.ts") ||
    path.endsWith("/middleware.js") ||
    path.endsWith("/proxy.ts") ||
    path.endsWith("/proxy.js")
  );
}

function routePathFromAppFile(path: string): string | null {
  const normalized = normalizePath(path);
  const appPath = pathInsideAppDirectory(normalized);

  if (!appPath) return null;

  const parts = appPath.split("/");

  if (parts.length <= 1) return "/";

  const routeParts = parts.slice(0, -1).filter(isUrlRouteSegment);
  return "/" + routeParts.join("/");
}

function middlewareCoversRoute(
  file: ClassifiedFile,
  projectFiles?: ClassifiedFile[],
): boolean {
  const routePath = routePathFromAppFile(file.path);
  if (!routePath || routePath === "/") return false;

  const firstSegment = "/" + routePath.split("/").filter(Boolean)[0];
  if (!firstSegment || firstSegment === "/") return false;

  return Boolean(
    projectFiles?.some((candidate) => {
      if (!isMiddlewareFile(candidate)) return false;
      if (!middlewareEnforcesAuth(candidate.content)) return false;

      const content = candidate.content.toLowerCase();
      const segment = firstSegment.toLowerCase();

      return (
        content.includes(`"${segment}"`) ||
        content.includes(`'${segment}'`) ||
        content.includes(`"${segment}/:path*"`) ||
        content.includes(`'${segment}/:path*'`) ||
        content.includes(`${segment}/:path*`) ||
        content.includes(`startswith("${segment}")`) ||
        content.includes(`startswith('${segment}')`)
      );
    }),
  );
}

function parentLayoutCoversRoute(
  file: ClassifiedFile,
  projectFiles?: ClassifiedFile[],
): boolean {
  if (file.roles.includes(FileRole.API_ROUTE)) return false;

  const normalized = normalizePath(file.path);
  const marker = "src/app/";
  const index = normalized.indexOf(marker);

  if (index === -1) return false;

  const afterApp = normalized.slice(index + marker.length);
  const parts = afterApp.split("/");

  if (parts.length <= 1) return false;

  const candidateLayoutPaths = new Set<string>();

  for (let depth = parts.length - 1; depth >= 0; depth -= 1) {
    const dir = parts.slice(0, depth).join("/");
    const prefix = dir ? `src/app/${dir}` : "src/app";

    candidateLayoutPaths.add(`${prefix}/layout.tsx`);
    candidateLayoutPaths.add(`${prefix}/layout.ts`);
    candidateLayoutPaths.add(`${prefix}/layout.jsx`);
    candidateLayoutPaths.add(`${prefix}/layout.js`);
  }

  return Boolean(
    projectFiles?.some((candidate) => {
      const candidatePath = normalizePath(candidate.path);
      return (
        candidateLayoutPaths.has(candidatePath) &&
        assessInlineAuthProtection(candidate.content, candidate.content.length)
          .status === PROTECTED_LABEL
      );
    }),
  );
}

function hasExternalRouteAuthCoverage(
  file: ClassifiedFile,
  projectFiles?: ClassifiedFile[],
): boolean {
  return (
    middlewareCoversRoute(file, projectFiles) ||
    parentLayoutCoversRoute(file, projectFiles)
  );
}

function inferPrivateRouteConfidence(
  file: ClassifiedFile,
): "high" | "medium" | "low" {
  const normalized = normalizePath(file.path).toLowerCase();

  if (file.content.trim().length === 0) return "low";

  if (
    normalized.includes("/api/private/") ||
    normalized.includes("/api/admin/") ||
    normalized.includes("/api/billing/")
  ) {
    return "high";
  }

  if (isTinyWrapper(file.content) || isLikelyPublicRoute(file.path))
    return "low";

  if (
    normalized.includes("/dashboard/") ||
    normalized.includes("/admin/") ||
    normalized.includes("/billing/") ||
    normalized.includes("/workspace/") ||
    normalized.includes("/settings/")
  ) {
    return "high";
  }

  return "medium";
}

function isWebhookRoute(path: string, content: string): boolean {
  const normalizedPath = normalizePath(path).toLowerCase();

  return (
    normalizedPath.includes("/webhook") ||
    normalizedPath.includes("/webhooks") ||
    /\b(stripe|paddle|lemonsqueezy|svix|webhook)\b/i.test(content)
  );
}

const MACHINE_VERIFIER_NAME_RE =
  /^(?:verifyQstashSignature|verifyVercelSignature|verifyCronSignature|verifyInternalSignature|verifySignature)$/;

type ImportedMachineVerifierBinding = {
  importedName: string;
  localName: string;
  specifier: string;
};

function getImportedMachineVerifierBindings(
  content: string,
): ImportedMachineVerifierBinding[] {
  const bindings: ImportedMachineVerifierBinding[] = [];

  const importPattern = /import\s*\{([\s\S]*?)\}\s*from\s*["']([^"']+)["'];?/g;

  for (const match of content.matchAll(importPattern)) {
    const block = match[1] ?? "";
    const specifier = match[2] ?? "";

    for (const rawPart of block.split(",")) {
      const part = rawPart.trim();

      if (!part) {
        continue;
      }

      const bindingMatch =
        /^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/.exec(part);

      if (!bindingMatch?.[1]) {
        continue;
      }

      const importedName = bindingMatch[1];
      const localName = bindingMatch[2] ?? importedName;

      if (!MACHINE_VERIFIER_NAME_RE.test(importedName)) {
        continue;
      }

      bindings.push({
        importedName,
        localName,
        specifier,
      });
    }
  }

  return bindings;
}

function hasMachineAuthenticationFailurePath(content: string): boolean {
  return (
    /\b(?:Unauthorized|Unauthenticated|Forbidden|Invalid signature|Invalid token|Invalid cron secret|Signature verification failed)\b/i.test(
      content,
    ) ||
    /\bstatus\s*:\s*(?:401|403)\b/.test(content) ||
    /\bthrow\s+new\s+(?:Error|TypeError)\s*\(/.test(content) ||
    /\breturn\s+new\s+Response\s*\([\s\S]{0,300}\bstatus\s*:\s*(?:401|403)\b/.test(
      content,
    ) ||
    /\bif\s*\(\s*!\s*[A-Za-z_$][\w$]*\s*\)[\s\S]{0,300}\b(?:throw|return)\b/.test(
      content,
    )
  );
}

function hasMachineAuthenticationVerificationEvidence(
  content: string,
): boolean {
  return (
    /\b(?:Receiver|QStashReceiver|qstashReceiver|receiver)\s*\.\s*verify\s*\(/i.test(
      content,
    ) ||
    /\b(?:jwtVerify|verifyJwt|verifyJWT|verifyToken)\s*\(/.test(content) ||
    /\bcrypto\.subtle\.verify\s*\(/.test(content) ||
    /\b(?:timingSafeEqual|createHmac|createVerify)\s*\(/.test(content) ||
    /\b(?:svix|qstash|upstash|vercel)\b[\s\S]{0,500}\bverify\s*\(/i.test(
      content,
    ) ||
    (/\b(?:authorization|x-vercel-cron|upstash-signature|Upstash-Signature|cron-secret|x-cron-secret)\b/i.test(
      content,
    ) &&
      /\b(?:compare|equal|verify|validate|authenticate|secret|token|signature)\b/i.test(
        content,
      ))
  );
}

function hasStrongMachineAuthenticationEnforcement(content: string): boolean {
  return (
    hasMachineAuthenticationVerificationEvidence(content) &&
    hasMachineAuthenticationFailurePath(content)
  );
}

function importedMachineVerifierIsStrong(
  file: ClassifiedFile,
  binding: ImportedMachineVerifierBinding,
  projectFiles?: readonly ClassifiedFile[],
): boolean | null {
  if (!binding.specifier.startsWith(".")) {
    return null;
  }

  const target = resolveRelativeProjectModule(
    file.path,
    binding.specifier,
    projectFiles,
  );

  if (!target) {
    return false;
  }

  const implementation = extractExportedFunctionImplementation(
    target.content,
    binding.importedName,
  );

  if (!implementation) {
    return false;
  }

  return hasStrongMachineAuthenticationEnforcement(implementation);
}

function hasCalledImportedMachineVerifier(
  file: ClassifiedFile,
  projectFiles?: readonly ClassifiedFile[],
): {
  hasImportedCall: boolean;
  allResolvedLocalCallsAreStrong: boolean;
} {
  const bindings = getImportedMachineVerifierBindings(file.content);

  let hasImportedCall = false;
  let allResolvedLocalCallsAreStrong = true;

  for (const binding of bindings) {
    const escapedLocalName = binding.localName.replace(
      /[.*+?^${}()|[\]\\]/g,
      "\\$&",
    );

    const callPattern = new RegExp(`\\b${escapedLocalName}\\s*\\(`);

    if (!callPattern.test(file.content)) {
      continue;
    }

    hasImportedCall = true;

    const strength = importedMachineVerifierIsStrong(
      file,
      binding,
      projectFiles,
    );

    if (strength === false) {
      allResolvedLocalCallsAreStrong = false;
    }
  }

  return {
    hasImportedCall,
    allResolvedLocalCallsAreStrong,
  };
}

function hasInlineMachineToMachineVerification(content: string): boolean {
  return (
    /\bverifyQstashSignature\s*\(/.test(content) ||
    /\bverifyVercelSignature\s*\(/.test(content) ||
    /\bverifyCronSignature\s*\(/.test(content) ||
    /\bverifyInternalSignature\s*\(/.test(content) ||
    /\bverifySignature\s*\([^)]*(?:qstash|cron|internal|upstash)/i.test(
      content,
    ) ||
    /\b(?:Upstash-Signature|upstash-signature)\b[\s\S]{0,500}\bverify/i.test(
      content,
    )
  );
}

function hasMachineToMachineCronAuth(
  file: ClassifiedFile,
  projectFiles?: readonly ClassifiedFile[],
): boolean {
  const normalized = normalizePath(file.path).toLowerCase();

  if (!normalized.includes("/api/cron/")) {
    return false;
  }

  const importedAssessment = hasCalledImportedMachineVerifier(
    file,
    projectFiles,
  );

  if (importedAssessment.hasImportedCall && projectFiles) {
    return importedAssessment.allResolvedLocalCallsAreStrong;
  }

  // When no project context is available, implementation resolution is
  // impossible. Preserve the established visible-verification signal rather
  // than converting missing analysis context into a false positive.
  return hasInlineMachineToMachineVerification(file.content);
}

function isPublicOperationalRoute(file: ClassifiedFile): boolean {
  const path = normalizePath(file.path).toLowerCase();
  const content = file.content;

  if (path.includes("/api/contact/")) {
    return (
      /\b(checkRateLimit|enforceRateLimit|assertRateLimit|requireRateLimit|withRateLimit)\s*\(/i.test(
        content,
      ) &&
      /\.parse\s*\(/.test(content) &&
      !/return\s+Response\.json\s*\(\s*\{\s*error\s*\}/.test(content)
    );
  }

  if (path.includes("/api/webhook/") || path.includes("/webhook")) {
    return (
      /stripe-signature/i.test(content) ||
      /constructEvent\s*\(/.test(content) ||
      /verifyWebhookSignature\s*\(/.test(content)
    );
  }

  return false;
}

type ReExportedHandler = {
  sourceName: string;
  exportedName: string;
  specifier: string;
};

const HTTP_HANDLER_NAMES = new Set([
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
]);

function collectReExportedHandlers(content: string): {
  handlers: ReExportedHandler[];
  hasUnsupportedOrConflictingExport: boolean;
} {
  const handlers: ReExportedHandler[] = [];
  const consumedRanges: Array<{ start: number; end: number }> = [];

  const namedExportPattern =
    /export\s*\{([\s\S]*?)\}\s*from\s*["']([^"']+)["'];?/g;

  for (const match of content.matchAll(namedExportPattern)) {
    const fullMatch = match[0];
    const block = match[1] ?? "";
    const specifier = match[2] ?? "";
    const index = match.index ?? -1;

    if (index >= 0) {
      consumedRanges.push({
        start: index,
        end: index + fullMatch.length,
      });
    }

    for (const rawEntry of block.split(",")) {
      const entry = rawEntry.trim();

      if (!entry) {
        continue;
      }

      const bindingMatch =
        /^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/.exec(entry);

      if (!bindingMatch?.[1]) {
        return {
          handlers,
          hasUnsupportedOrConflictingExport: true,
        };
      }

      const sourceName = bindingMatch[1];
      const exportedName = bindingMatch[2] ?? sourceName;

      if (exportedName !== "default" && !HTTP_HANDLER_NAMES.has(exportedName)) {
        continue;
      }

      handlers.push({
        sourceName,
        exportedName,
        specifier,
      });
    }
  }

  if (/export\s*\*\s+from\s*["'][^"']+["'];?/.test(content)) {
    return {
      handlers,
      hasUnsupportedOrConflictingExport: true,
    };
  }

  let unconsumed = content;

  for (const range of [...consumedRanges].sort((a, b) => b.start - a.start)) {
    unconsumed = unconsumed.slice(0, range.start) + unconsumed.slice(range.end);
  }

  unconsumed = unconsumed
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/[^\n]*/g, "")
    .replace(/["']use server["'];?/g, "")
    .replace(/["']use client["'];?/g, "")
    .replace(/;/g, "")
    .trim();

  return {
    handlers,
    hasUnsupportedOrConflictingExport: unconsumed.length > 0,
  };
}

function resolvedHandlerEnforcesAuthentication(
  target: ClassifiedFile,
  handlerName: string,
  projectFiles?: readonly ClassifiedFile[],
): boolean {
  const implementation = extractExportedFunctionImplementation(
    target.content,
    handlerName,
  );

  if (!implementation) {
    return false;
  }

  return (
    hasStrongAuthEnforcement(implementation) ||
    hasStrongAuthWrapperProtection(target, projectFiles) ||
    hasResolvedStrongAuthProtection(target)
  );
}

function isReExportOnlyRouteOrPage(
  file: ClassifiedFile,
  projectFiles?: readonly ClassifiedFile[],
): boolean {
  const assessment = collectReExportedHandlers(file.content);

  if (assessment.handlers.length === 0) {
    return false;
  }

  if (assessment.hasUnsupportedOrConflictingExport) {
    return false;
  }

  if (!projectFiles) {
    return false;
  }

  return assessment.handlers.every((handler) => {
    if (!handler.specifier.startsWith(".")) {
      return false;
    }

    const target = resolveRelativeProjectModule(
      file.path,
      handler.specifier,
      projectFiles,
    );

    if (!target) {
      return false;
    }

    return resolvedHandlerEnforcesAuthentication(
      target,
      handler.sourceName,
      projectFiles,
    );
  });
}

function isRedirectOnlyPage(file: ClassifiedFile): boolean {
  if (!file.roles.includes(FileRole.PAGE)) return false;

  const content = file.content.trim();

  return (
    /\bimport\s+\{\s*redirect\s*\}\s+from\s+["']next\/navigation["'];/.test(
      content,
    ) &&
    /\bexport\s+default\s+function\b/.test(content) &&
    /\bredirect\s*\(\s*["'][^"']+["']\s*\)/.test(content) &&
    !/\b(prisma|fetch|cookies|headers|getSession|getServerSession|auth|process\.env)\b/.test(
      content,
    )
  );
}

function isPureRenderShellPage(file: ClassifiedFile): boolean {
  if (!file.roles.includes(FileRole.PAGE)) return false;

  if (
    /\b(headers|cookies)\s*\(|\bsearchParams\b|\bparams\b|\brequestHeaders\b|\bprisma\b|\bdb\.\b|\bfetch\s*\(/.test(
      file.content,
    )
  ) {
    return false;
  }

  const content = file.content.trim();

  if (!/\bexport\s+default\s+(?:async\s+)?function\b/.test(content)) {
    return false;
  }

  const hasServerSideSensitiveWork =
    /\b(prisma|db\.|sql`|fetch\s*\(|cookies\s*\(|headers\s*\(|getSession\s*\(|getServerSession\s*\(|auth\s*\(|getAuth\s*\(|currentUser\s*\(|process\.env)\b/.test(
      content,
    ) ||
    /\b(POST|PUT|PATCH|DELETE)\b/.test(content) ||
    /\b(password|token|apiKey|secret|Authorization)\b/.test(content);

  if (hasServerSideSensitiveWork) {
    return false;
  }

  const jsxOnlyShell =
    /return\s*(?:\(|<[A-Z][A-Za-z0-9_.]*)/.test(content) &&
    /<[A-Z][A-Za-z0-9_.]*/.test(content);

  const importsComponent = /^import\s+.+from\s+["'].+["'];/m.test(content);

  return jsxOnlyShell && importsComponent;
}

function isClientOnlyDelegatedPage(file: ClassifiedFile): boolean {
  if (!file.roles.includes(FileRole.PAGE)) return false;
  if (!/^\s*["']use client["'];?/m.test(file.content)) return false;

  const withoutImportsAndStrings = file.content
    .replace(/^\s*import\s+[^;]+;?/gm, "")
    .replace(/(["'`])(?:\\.|(?!\1)[\s\S])*?\1/g, "\"\"");

  if (
    /\b(?:prisma|db\.|sql`|cookies\s*\(|headers\s*\(|getServerSession\s*\(|auth\s*\(|getAuth\s*\(|currentUser\s*\(|process\.env)\b/.test(
      withoutImportsAndStrings,
    )
  ) {
    return false;
  }

  return /\bfetch\s*\(\s*["'`]\/api\//.test(file.content);
}

// A route that verifies a token/credential before granting access is protected,
// regardless of its path. This generalizes the reset-password, OAuth userinfo,
// unsubscribe, and share-link token flows: a recognized token verification or
// token-record lookup, gated by an explicit denial path on failure.
function hasTokenVerificationAuthGate(content: string): boolean {
  const verifiesToken =
    /\b(?:verify|validate|assert|consume|check)\w*(?:Token|Signature)\s*\(/i.test(
      content,
    ) ||
    /\b(?:getAuthToken|getAccessToken|getBearerToken)\w*\s*\(/.test(content) ||
    /\b\w*(?:Token|Session|ApiKey|Credential)\s*\.\s*(?:findFirst|findUnique)\s*\(/.test(
      content,
    ) ||
    /\bhashToken\s*\(/.test(content);

  if (!verifiesToken) return false;

  const blocksOnFailure =
    /\bif\s*\(\s*!\s*[A-Za-z_$][\w$]*\s*\)[\s\S]{0,200}\b(?:throw|return)\b/.test(
      content,
    ) ||
    /\bcode\s*:\s*["'](?:unauthorized|forbidden)["']/i.test(content) ||
    /\bstatus\s*:\s*40[0-3]\b/.test(content) ||
    /\b(?:Unauthorized|Forbidden|Invalid[\s-]*(?:or expired\s*)?(?:share\s*)?token|not found or expired)\b/i.test(
      content,
    ) ||
    /\bthrow\s+new\s+\w*(?:ApiError|Error)\s*\(/.test(content);

  return blocksOnFailure;
}

// A route that reads an Authorization secret and delegates request handling to a
// controller/handler with that secret is authenticated by that delegate. This
// generalizes the SCIM apiSecret delegation flow.
function hasApiSecretDelegationGate(content: string): boolean {
  const readsAuthSecret =
    /\.\s*get\s*\(\s*["'`]Authorization["'`]\s*\)/i.test(content) &&
    /\b(?:apiSecret|authHeader|bearer|accessToken)\b/i.test(content);

  const delegatesWithSecret =
    /\.\s*(?:handle|handleRequest|authenticate|verify)\s*\(/.test(content) &&
    /\b(?:apiSecret|accessToken|token)\b/.test(content);

  return readsAuthSecret && delegatesWithSecret;
}

// A route that explicitly checks a resource "public" flag and forbids access
// when it is absent is a deliberate public endpoint, not a missing-auth bug.
// This generalizes the public analytics dashboard flow.
function hasPublicResourceFlagGate(content: string): boolean {
  const checksPublicFlag =
    /\bif\s*\(\s*!\s*[A-Za-z_$][\w$]*\??\s*\.\s*(?:dashboard|public|isPublic|publicStats|published|sharing)\b/i.test(
      content,
    );

  const forbidsWhenNotPublic =
    /\bcode\s*:\s*["']forbidden["']/i.test(content) ||
    /\bstatus\s*:\s*403\b/.test(content) ||
    /\b(?:forbidden|not have a public|throw)\b/i.test(content);

  return checksPublicFlag && forbidsWhenNotPublic;
}

type RenderedImportBinding = {
  importedName: string | null;
  localName: string;
  specifier: string;
};

function getRenderedImportedComponentBindings(
  content: string,
): RenderedImportBinding[] {
  const bindings: RenderedImportBinding[] = [];
  const importPattern =
    /import\s+(?:(?:([A-Z][A-Za-z0-9_$]*)\s*,\s*)?\{([\s\S]*?)\}|([A-Z][A-Za-z0-9_$]*))\s+from\s*["']([^"']+)["'];?/g;

  for (const match of content.matchAll(importPattern)) {
    const defaultName = match[1] ?? match[3] ?? "";
    const namedBlock = match[2] ?? "";
    const specifier = match[4] ?? "";

    if (!specifier.startsWith(".")) continue;

    if (defaultName && new RegExp(`<${defaultName}\\b`).test(content)) {
      bindings.push({
        importedName: null,
        localName: defaultName,
        specifier,
      });
    }

    for (const rawPart of namedBlock.split(",")) {
      const part = rawPart.trim();
      if (!part) continue;

      const bindingMatch =
        /^([A-Z][A-Za-z0-9_$]*)(?:\s+as\s+([A-Z][A-Za-z0-9_$]*))?$/.exec(
          part,
        );

      if (!bindingMatch?.[1]) continue;

      const importedName = bindingMatch[1];
      const localName = bindingMatch[2] ?? importedName;

      if (!new RegExp(`<${localName}\\b`).test(content)) continue;

      bindings.push({
        importedName,
        localName,
        specifier,
      });
    }
  }

  return bindings;
}

function importedServerComponentEnforcesAuth(
  file: ClassifiedFile,
  projectFiles?: readonly ClassifiedFile[],
): boolean {
  if (!projectFiles || !file.roles.includes(FileRole.PAGE)) return false;

  return getRenderedImportedComponentBindings(file.content).some((binding) => {
    const target = resolveRelativeProjectModule(
      file.path,
      binding.specifier,
      projectFiles,
    );

    if (!target) return false;
    if (/["']use client["']/.test(target.content)) return false;

    return hasStrongAuthEnforcement(target.content);
  });
}

function isKnownSafePublicOrDelegatedRoute(
  file: ClassifiedFile,
  projectFiles?: readonly ClassifiedFile[],
): boolean {
  return (
    isReExportOnlyRouteOrPage(file, projectFiles) ||
    importedServerComponentEnforcesAuth(file, projectFiles) ||
    isRedirectOnlyPage(file) ||
    isPureRenderShellPage(file) ||
    hasTokenVerificationAuthGate(file.content) ||
    hasApiSecretDelegationGate(file.content) ||
    hasPublicResourceFlagGate(file.content)
  );
}

function appRouteBaseFromFilePath(filePath: string): string {
  const normalized = normalizePath(filePath);
  const appPath = pathInsideAppDirectory(normalized) ?? normalized;

  if (appPath.endsWith("/route.ts") || appPath.endsWith("/route.js")) {
    return routePathFromAppPath(appPath.replace(/\/route\.(ts|js)x?$/, ""));
  }

  if (appPath.endsWith("/page.tsx") || appPath.endsWith("/page.ts")) {
    return routePathFromAppPath(appPath.replace(/\/page\.(ts|js)x?$/, ""));
  }

  return routePathFromAppPath(appPath.replace(/\.(ts|tsx|js|jsx)$/, ""));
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

function middlewareMatcherCoversPath(
  middlewareContent: string,
  routePath: string,
): boolean {
  const family = privateRouteFamilyFromRoutePath(routePath);
  if (!family) return false;

  const coverage = analyzeMiddlewareCoverage([
    {
      path: MIDDLEWARE_TS,
      content: middlewareContent,
    },
  ]);

  const hasAuthCheck = coverage.signals.some(
    (signal) => signal.kind === "auth_check",
  );

  return (
    hasAuthCheck &&
    (coverage.coveredPrivateRouteFamilies.includes(family) ||
      coverage.matchers.some((matcher) =>
        matcherCoversFamily(matcher.pattern, family),
      ))
  );
}

type ProjectAuthProtectionAssessment = {
  status: "none" | "protected" | "uncertain";
  evidence?: string;
};

function privateRouteFamilyFromRoutePath(
  routePath: string,
): PrivateRouteFamily | null {
  const normalized = routePath.toLowerCase();

  if (
    normalized.startsWith("/api/private") ||
    normalized.startsWith("/api/admin") ||
    normalized.startsWith("/api/billing") ||
    normalized.startsWith("/api/dashboard") ||
    normalized.startsWith("/api/settings") ||
    normalized.startsWith("/api/account") ||
    normalized.startsWith("/api/projects") ||
    normalized.startsWith("/api/repositories") ||
    normalized.startsWith("/api/scans") ||
    normalized.startsWith("/api/findings") ||
    normalized.startsWith("/api/reports") ||
    normalized.startsWith("/api/workflows") ||
    normalized.startsWith("/api/integrations")
  ) {
    return "api";
  }

  if (normalized.startsWith("/dashboard")) return "dashboard";
  if (normalized.startsWith("/admin") || normalized.startsWith("/manage")) {
    return "admin";
  }
  if (
    normalized.startsWith("/account") ||
    normalized.startsWith("/accounts") ||
    normalized.startsWith("/profile") ||
    normalized.startsWith("/profiles")
  ) {
    return "account";
  }
  if (normalized.startsWith("/billing") || normalized.startsWith("/invoices")) {
    return "billing";
  }
  if (normalized.startsWith("/settings")) return "settings";

  return null;
}

function assessMiddlewareProtection(
  file: ClassifiedFile,
  projectFiles?: readonly ClassifiedFile[],
): ProjectAuthProtectionAssessment {
  if (!projectFiles) return { status: "none" };

  const routePath = appRouteBaseFromFilePath(file.path);
  const family = privateRouteFamilyFromRoutePath(routePath);
  if (!family) return { status: "none" };

  let sawAmbiguousAuthBearingMiddleware = false;

  for (const middleware of projectFiles.filter(isMiddlewareFile)) {
    const coverage = analyzeMiddlewareCoverage([
      {
        path: middleware.path,
        content: middleware.content,
      },
    ]);
    const hasAuthCheck =
      middlewareEnforcesAuth(middleware.content) ||
      coverage.signals.some((signal) => signal.kind === "auth_check");

    if (!hasAuthCheck) continue;

    const coversRoute =
      middlewareMatcherCoversPath(middleware.content, routePath) ||
      coverage.coveredPrivateRouteFamilies.includes(family) ||
      coverage.matchers.some((matcher) =>
        matcherCoversFamily(matcher.pattern, family),
      );

    if (coversRoute) {
      return {
        status: PROTECTED_LABEL,
        evidence: `${middleware.path} has auth middleware/proxy coverage for ${routePath}.`,
      };
    }

    if (
      coverage.matchers.length === 0 &&
      coverage.coveredPrivateRouteFamilies.length === 0
    ) {
      sawAmbiguousAuthBearingMiddleware = true;
    }
  }

  if (sawAmbiguousAuthBearingMiddleware) {
    return {
      status: UNCERTAIN_TEXT,
      evidence:
        "Project-level middleware/proxy auth was detected, but static matcher coverage for this route was not conclusive.",
    };
  }

  return { status: "none" };
}

function hasClientAuthBoundarySignal(content: string): boolean {
  return (
    /\b(WorkspaceAuth|PartnerProfileAuth|AuthGuard|ProtectedRoute|RequireAuth|RequireSession)\b/.test(
      content,
    ) ||
    /\b(useWorkspace|usePartnerProfile|useRefreshSession|useSession)\s*\(/.test(
      content,
    ) ||
    /\b(redirect|notFound)\s*\(/.test(content)
  );
}

function layoutProtectsRoute(
  file: ClassifiedFile,
  projectFiles?: readonly ClassifiedFile[],
): boolean {
  if (!projectFiles) return false;
  if (file.roles.includes(FileRole.API_ROUTE)) return false;

  const normalizedPath = normalizePath(file.path);

  const layouts = projectFiles.filter((candidate) => {
    const normalized = normalizePath(candidate.path);
    return (
      normalized.endsWith("/layout.tsx") ||
      normalized.endsWith("/layout.ts") ||
      normalized.endsWith("/layout.jsx") ||
      normalized.endsWith("/layout.js")
    );
  });

  return layouts.some((layout) => {
    const layoutDir = normalizePath(layout.path).replace(
      /\/layout\.(ts|tsx|js|jsx)$/,
      "/",
    );

    return (
      normalizedPath.startsWith(layoutDir) &&
      assessInlineAuthProtection(layout.content, layout.content.length)
        .status === PROTECTED_LABEL
    );
  });
}

function middlewareEnforcesAdminOrAuth(content: string): boolean {
  return (
    /\b(?:getToken|getUserViaToken|getServerSession|getSession|currentUser|auth)\s*\(/.test(
      content,
    ) ||
    (/\.\s*(?:findUnique|findFirst)\s*\(/.test(content) &&
      /\b(?:admin|role|isAdmin|membership|projectUsers|orgUsers)\b/i.test(
        content,
      )) ||
    /\bUnauthorized\b/.test(content) ||
    /\bredirect\s*\(\s*[^)]*\/(?:login|sign-?in)\b/i.test(content) ||
    hasCookieSessionAuthGate(content)
  );
}

// Generalizes host-routed middleware protection: a root middleware that branches
// on the request hostname and dispatches to another middleware which enforces
// admin/auth. This is the common multi-tenant "admin subdomain" setup and is not
// tied to any specific host or file path.
function projectHasHostRoutedAuthMiddleware(
  projectFiles?: readonly ClassifiedFile[],
): boolean {
  if (!projectFiles) return false;

  const rootMiddleware = projectFiles.find((candidate) => {
    const normalized = normalizePath(candidate.path).toLowerCase();
    return (
      normalized.endsWith("/middleware.ts") ||
      normalized.endsWith("/middleware.js") ||
      normalized === MIDDLEWARE_TS
    );
  });

  if (!rootMiddleware) return false;

  const rootBranchesOnHost =
    /\b(?:nextUrl\.hostname|req(?:uest)?\.headers[\s\S]{0,40}\bhost\b|\bhostname\b)/.test(
      rootMiddleware.content,
    ) && /\b[A-Za-z_$][\w$]*Middleware\s*\(/.test(rootMiddleware.content);

  if (!rootBranchesOnHost) return false;

  return projectFiles.some((candidate) => {
    if (candidate === rootMiddleware) return false;
    const normalized = normalizePath(candidate.path).toLowerCase();
    const looksLikeMiddleware =
      /middleware/.test(normalized) || /\/lib\//.test(normalized);
    return looksLikeMiddleware && middlewareEnforcesAdminOrAuth(candidate.content);
  });
}

// A route-group segment (e.g. "(ee)") followed by a hostname-like directory
// (contains a dot, e.g. "admin.dub.co") indicates a host-scoped route group.
function isHostScopedRouteGroupPath(path: string): boolean {
  return /\/\([^)]+\)\/[a-z0-9-]+\.[a-z0-9.-]+\//i.test(
    normalizePath(path).toLowerCase(),
  );
}

function adminHostMiddlewareProtectsRoute(
  file: ClassifiedFile,
  projectFiles?: readonly ClassifiedFile[],
): boolean {
  if (!isHostScopedRouteGroupPath(file.path)) {
    return false;
  }

  return projectHasHostRoutedAuthMiddleware(projectFiles);
}

const AUTH_WRAPPER_CALL_RE =
  /\b(withUser|withAuth|withSession|withAuthenticatedUser|protectedRoute|requireRouteAuth|createProtectedHandler|withAdmin|withWorkspace|withPartnerProfile|withCron|createAdminHandler)\s*\(/;

function getCalledAuthWrapperNames(content: string): string[] {
  const names = new Set<string>();

  for (const match of content.matchAll(
    /\b(withUser|withAuth|withSession|withAuthenticatedUser|protectedRoute|requireRouteAuth|createProtectedHandler|withAdmin|withWorkspace|withPartnerProfile|withCron|createAdminHandler)\s*\(/g,
  )) {
    if (match[1]) names.add(match[1]);
  }

  return [...names];
}

const DIRECT_AUTH_HELPER_NAME_RE =
  /^(?:auth|getAuth|currentUser|getServerSession|getSession|getAuthUser|requireAuth|requireUser|requireSession|requireAuthenticatedUser|assertAuth|assertUser|assertSession|getAuthUserFromRequest|requireAdmin|assertAdmin|checkAdmin|requireRole)$/;

type ImportedAuthCallAssessment = {
  hasResolvedWeakOrFakeCall: boolean;
  hasUnresolvedCall: boolean;
};

const BLOCKING_AUTH_HELPER_NAME_RE =
  /^(?:getAuthUser|requireAuth|requireUser|requireSession|requireAuthenticatedUser|assertAuthenticated|assertAuth|assertUser|assertSession|requireAdmin|assertAdmin|checkAdmin|requireRole|requirePermission)$/;

function implementationLooksFakeAuth(content: string): boolean {
  return /\b(?:return\s+null|return\s+true|mockAuth|fakeAuth|fake[-_]?user|authenticated\s*:\s*true|optionalUser|maybeUser|requireUserMaybe)\b/i.test(
    content,
  );
}

function getImportedAuthBindings(
  content: string,
): Array<{ importedName: string; localName: string; specifier: string }> {
  const bindings: Array<{
    importedName: string;
    localName: string;
    specifier: string;
  }> = [];

  const importPattern = /import\s*\{([\s\S]*?)\}\s*from\s*["']([^"']+)["'];?/g;

  for (const match of content.matchAll(importPattern)) {
    const block = match[1] ?? "";
    const specifier = match[2] ?? "";

    for (const rawPart of block.split(",")) {
      const part = rawPart.trim();
      if (!part) continue;

      const bindingMatch =
        /^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/.exec(part);

      if (!bindingMatch?.[1]) continue;

      const importedName = bindingMatch[1];
      const localName = bindingMatch[2] ?? importedName;

      if (!DIRECT_AUTH_HELPER_NAME_RE.test(importedName)) continue;

      bindings.push({
        importedName,
        localName,
        specifier,
      });
    }
  }

  return bindings;
}

function resolveRelativeProjectModule(
  fromFilePath: string,
  specifier: string,
  projectFiles?: readonly ClassifiedFile[],
): ClassifiedFile | undefined {
  if (!projectFiles || !specifier.startsWith(".")) {
    return undefined;
  }

  const sourceParts = normalizePath(fromFilePath).split("/");
  sourceParts.pop();

  for (const part of specifier.split("/")) {
    if (!part || part === ".") continue;

    if (part === "..") {
      sourceParts.pop();
      continue;
    }

    sourceParts.push(part);
  }

  const targetBase = sourceParts.join("/");

  const candidates = new Set([
    targetBase,
    `${targetBase}.ts`,
    `${targetBase}.tsx`,
    `${targetBase}.js`,
    `${targetBase}.jsx`,
    `${targetBase}.mts`,
    `${targetBase}.cts`,
    `${targetBase}/index.ts`,
    `${targetBase}/index.tsx`,
    `${targetBase}/index.js`,
    `${targetBase}/index.jsx`,
    `${targetBase}/index.mts`,
    `${targetBase}/index.cts`,
  ]);

  return projectFiles.find((candidate) =>
    candidates.has(normalizePath(candidate.path)),
  );
}

function extractExportedFunctionImplementation(
  content: string,
  exportedName: string,
): string | null {
  const escapedName = exportedName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  const functionParametersPattern = "\\(" + "[^)]*" + "\\)";

  const declarationPattern = new RegExp(
    `export\\s+(?:async\\s+)?function\\s+${escapedName}` +
      `\\s*${functionParametersPattern}\\s*\\{`,
  );

  const declaration = declarationPattern.exec(content);

  if (declaration) {
    const openingBrace = content.indexOf(
      "{",
      declaration.index + declaration[0].length - 1,
    );

    if (openingBrace >= 0) {
      let braceDepth = 0;
      let quote: "'" | '"' | "`" | null = null;
      let escaped = false;
      let lineComment = false;
      let blockComment = false;

      for (let index = openingBrace; index < content.length; index += 1) {
        const character = content[index];
        const nextCharacter = content[index + 1];

        if (lineComment) {
          if (character === "\n") {
            lineComment = false;
          }
          continue;
        }

        if (blockComment) {
          if (character === "*" && nextCharacter === "/") {
            blockComment = false;
            index += 1;
          }
          continue;
        }

        if (quote) {
          if (escaped) {
            escaped = false;
            continue;
          }

          if (character === "\\") {
            escaped = true;
            continue;
          }

          if (character === quote) {
            quote = null;
          }

          continue;
        }

        if (character === "/" && nextCharacter === "/") {
          lineComment = true;
          index += 1;
          continue;
        }

        if (character === "/" && nextCharacter === "*") {
          blockComment = true;
          index += 1;
          continue;
        }

        if (character === "'" || character === '"' || character === "`") {
          quote = character;
          continue;
        }

        if (character === "{") {
          braceDepth += 1;
          continue;
        }

        if (character === "}") {
          braceDepth -= 1;

          if (braceDepth === 0) {
            return content.slice(declaration.index, index + 1);
          }
        }
      }
    }
  }

  const variablePattern = new RegExp(`export\\s+const\\s+${escapedName}\\s*=`);

  const variable = variablePattern.exec(content);

  if (!variable) {
    return null;
  }

  const nextExport = content.indexOf(
    "\nexport ",
    variable.index + variable[0].length,
  );

  return content.slice(
    variable.index,
    nextExport >= 0 ? nextExport : content.length,
  );
}

function importedAuthCallAssessment(
  file: ClassifiedFile,
  projectFiles?: readonly ClassifiedFile[],
): ImportedAuthCallAssessment {
  const bindings = getImportedAuthBindings(file.content);

  let hasResolvedWeakOrFakeCall = false;
  let hasUnresolvedCall = false;

  for (const binding of bindings) {
    const escapedLocalName = binding.localName.replace(
      /[.*+?^${}()|[\]\\]/g,
      "\\$&",
    );

    const callPattern = new RegExp(`\\b${escapedLocalName}\\s*\\(`);

    if (!callPattern.test(file.content)) {
      continue;
    }

    if (!binding.specifier.startsWith(".")) {
      continue;
    }

    const target = resolveRelativeProjectModule(
      file.path,
      binding.specifier,
      projectFiles,
    );

    if (!target) {
      hasUnresolvedCall = true;
      continue;
    }

    const implementation = extractExportedFunctionImplementation(
      target.content,
      binding.importedName,
    );

    if (!implementation) {
      hasUnresolvedCall = true;
      continue;
    }

    if (
      !hasStrongAuthEnforcement(implementation) &&
      (!BLOCKING_AUTH_HELPER_NAME_RE.test(binding.importedName) ||
        implementationLooksFakeAuth(implementation))
    ) {
      hasResolvedWeakOrFakeCall = true;
    }
  }

  return {
    hasResolvedWeakOrFakeCall,
    hasUnresolvedCall,
  };
}

function assessInlineAuthProtection(
  content: string,
  protectedAccessIndex: number,
): AuthProtectionAssessment {
  const beforeAccess = content.slice(0, Math.max(0, protectedAccessIndex));

  if (hasClientOnlyAuthSignal(beforeAccess)) {
    return { status: "none" };
  }

  if (
    /\bauth\s*\(\s*\)\.protect\s*\(/.test(beforeAccess) ||
    /\bauth\.protect\s*\(/.test(beforeAccess) ||
    /\bwithApiAuthRequired\s*\(/.test(beforeAccess) ||
    /\bprotectedProcedure\s*\.(?:query|mutation)\s*\(/.test(beforeAccess) ||
    /\badminProcedure\s*\.(?:query|mutation)\s*\(/.test(beforeAccess) ||
    /@UseGuards\s*\([^)]*AuthGuard/i.test(beforeAccess)
  ) {
    return {
      status: "protected",
      evidence: "A route/procedure auth wrapper runs before private access.",
    };
  }

  if (hasFrameworkAuthMiddlewareBeforeHandler(beforeAccess)) {
    return {
      status: "protected",
      evidence: "Framework auth middleware is listed before the handler.",
    };
  }

  if (hasVerifiedIdentityGuard(beforeAccess)) {
    return {
      status: "protected",
      evidence: "A verified server-side identity guard blocks unauthenticated requests before private access.",
    };
  }

  if (hasUnresolvedAuthHelperBeforeAccess(beforeAccess)) {
    return {
      status: "uncertain",
      evidence:
        "An auth-looking helper appears before private access, but enforcement could not be proven locally.",
    };
  }

  return { status: "none" };
}

function hasClientOnlyAuthSignal(content: string): boolean {
  return (
    /\b(useUser|useSession|useAuth|useClerk)\s*\(/.test(content) ||
    /\b(?:localStorage|sessionStorage|window\.Clerk|window\.localStorage)\b/.test(
      content,
    )
  );
}

function hasFrameworkAuthMiddlewareBeforeHandler(content: string): boolean {
  return (
    /\b(?:router|app)\s*\.\s*(?:get|post|put|patch|delete|all)\s*\(\s*["'`][^"'`]+["'`]\s*,\s*(?:requireAuth|requireUser|authenticate|authMiddleware|withAuth)\b/i.test(
      content,
    ) ||
    /\bfastify\s*\.\s*(?:get|post|put|patch|delete|route)\s*\([\s\S]{0,300}\bpreHandler\s*:\s*(?:fastify\.)?(?:authenticate|requireAuth|requireUser)\b/i.test(
      content,
    ) ||
    /\b(?:router|app)\s*\.\s*use\s*\([^)]*(?:requireAuth|authenticate|authMiddleware|withAuth)/i.test(
      content,
    )
  );
}

function hasVerifiedIdentityGuard(content: string): boolean {
  const hasAssignedRequireAuth =
    /\b(?:const|let|var)\s+\w+\s*=\s*await\s+requireAuth\s*\(/.test(
      content,
    );

  if (
    /\bawait\s+(?:requireUser|requireSession|requireAuthenticatedUser|assertAuthenticated|assertAuth|assertUser|assertSession|requireAdmin|assertAdmin|checkAdmin|requireRole|requirePermission)\s*\(/.test(
      content,
    ) ||
    (!hasAssignedRequireAuth && /\bawait\s+requireAuth\s*\(/.test(content))
  ) {
    return true;
  }

  if (/\b(?:jwtVerify|verifyJwt|verifyJWT|verifyIdToken|verifyToken)\s*\(/.test(content)) {
    return true;
  }

  if (
    /\bif\s*\(\s*!\s*(?:await\s+)?(?:verify|check|assert|require)[A-Za-z0-9_]*(?:Auth|Admin|Permission|Role)\s*\([^)]*\)\s*\)\s*\{?[\s\S]{0,220}\b(?:return|throw|redirect|notFound)\b/i.test(
      content,
    ) &&
    /\b(?:Unauthorized|Unauthenticated|Forbidden|Admin authentication required|status\s*:\s*401|status\s*:\s*403)\b/i.test(
      content,
    )
  ) {
    return true;
  }

  if (
    /\bapiKey\b[\s\S]{0,300}\b(?:findUnique|findFirst|lookup|verify|validate)\s*\(/i.test(
      content,
    ) &&
    /\bif\s*\(\s*!\s*\w+[\s\S]{0,180}\b(?:return|throw|redirect)\b/i.test(
      content,
    )
  ) {
    return true;
  }

  if (
    /\bif\s*\(\s*!\s*(?:ctx|context)\.(?:user|session|viewer|auth)\b[\s\S]{0,240}\b(?:return|throw|redirect|notFound)\b/i.test(
      content,
    )
  ) {
    return true;
  }

  const identityCall =
    /\b(?:auth|getAuth|currentUser|getServerSession|getSession|getAuthenticatedUser|getAuthUser|getAuthUserFromRequest)\s*\(|(?:^|\W)(?:supabase|serverSupabase|client)\.auth\.getUser\s*\(/.test(
      content,
    );

  if (!identityCall) {
    return false;
  }

  return hasBlockingFailureAfterIdentity(content);
}

function privateAccessOperationIndex(matchIndex: number, matchedText: string): number {
  const operationPattern =
    /\b(?:findMany|findFirst|findUnique|select|query|groupBy|aggregate|create|update|upsert|delete|deleteMany|createMany|Response\.json|NextResponse\.json|res\.json|stream|download|sendFile|createReadStream|getSettings|getProfile|getBilling|getInvoices|getProjects|getRepositories|getScans|getFindings|getReports|getIntegrations|getApiKeys|listUploads|listFiles|updateProfile|updateSettings|updateProject|triggerScan|runScan|startAudit|exportReport|createExport|createNotification|sendNotification|createMessage|updateWorkflow|createRepositoryJob)\s*\(/gi;
  let operationIndex = 0;

  for (const operationMatch of matchedText.matchAll(operationPattern)) {
    operationIndex = operationMatch.index ?? operationIndex;
  }

  return matchIndex + operationIndex;
}

function isOptionalAuthPublicFallback(file: ClassifiedFile): boolean {
  const content = file.content;

  return (
    !isPrivatePath(file.path) &&
    /\b(?:getServerSession|getSession|auth|currentUser)\s*\(/.test(content) &&
    /\bwhere\s*:\s*\{[\s\S]{0,120}\bpublic\s*:\s*true\b/i.test(content) &&
    /\b(?:personalized|publicFallback|Boolean\s*\(\s*(?:session|user|userId)\s*\))\b/i.test(
      content,
    )
  );
}

function isCreateOnlyCrudBoundary(file: ClassifiedFile): boolean {
  const path = inferSurfacePath(file).toLowerCase();
  const content = file.content;

  if (
    path.includes("/admin") ||
    path.includes("/billing") ||
    path.includes("/invoice") ||
    path.includes("/report") ||
    path.includes("/scan") ||
    path.includes("/finding") ||
    path.includes("/repository") ||
    path.includes("/integration")
  ) {
    return false;
  }

  return (
    /\b(?:prisma|db|database)\b[\s\S]{0,180}\bcreate(?:Many)?\s*\(/i.test(
      content,
    ) &&
    !/\b(?:prisma|db|database)\b[\s\S]{0,180}\b(?:findMany|findFirst|findUnique|update|upsert|delete|deleteMany)\s*\(/i.test(
      content,
    ) &&
    !/\b(?:getSettings|getProfile|getBilling|getInvoices|getProjects|getRepositories|getScans|getFindings|getReports|getIntegrations|getApiKeys|listUploads|listFiles|updateProfile|updateSettings|updateProject|triggerScan|runScan|startAudit|exportReport|createExport|createNotification|sendNotification|createMessage|updateWorkflow|createRepositoryJob)\s*\(/i.test(
      content,
    )
  );
}

function hasBlockingFailureAfterIdentity(content: string): boolean {
  return (
    /\bif\s*\(\s*!\s*(?:ctx|context)\.(?:user|session|viewer|auth)\b[\s\S]{0,240}\b(?:return|throw|redirect|notFound)\b/i.test(
      content,
    ) ||
    /\bif\s*\(\s*!\s*(?:user|currentUser|session|userId|sessionId|data\.user|authUser|account|subject|payload\.sub)\b[\s\S]{0,240}\b(?:return|throw|redirect|notFound)\b/i.test(
      content,
    ) ||
    /\bif\s*\(\s*(?:user|currentUser|session|userId|sessionId|data\.user|authUser|account|subject|payload\.sub)\s*={2,3}\s*(?:null|undefined)\s*\)[\s\S]{0,240}\b(?:return|throw|redirect|notFound)\b/i.test(
      content,
    ) ||
    /\b(?:Unauthorized|Unauthenticated|Forbidden|status\s*:\s*401|status\s*:\s*403)\b[\s\S]{0,160}\b(?:return|throw|redirect)\b/i.test(
      content,
    ) ||
    /\b(?:return|throw|redirect)\b[\s\S]{0,160}\b(?:Unauthorized|Unauthenticated|Forbidden|status\s*:\s*401|status\s*:\s*403)\b/i.test(
      content,
    )
  );
}

function hasUnresolvedAuthHelperBeforeAccess(content: string): boolean {
  return /\b(?:ensureUser|ensureSession|loadSession|serverSession|requireMaybeAuth|customSession|validateSession|withSessionUser|ensureGatewayAuth|maybeAuthenticated)\s*\(/.test(
    content,
  );
}

function hasTrustedScopedIdentityAccess(
  content: string,
  protectedAccessIndex: number,
): boolean {
  const beforeAccess = content.slice(0, Math.max(0, protectedAccessIndex));
  const hasTrustedIdentity =
    /\bconst\s+\{\s*userId\s*\}\s*=\s*(?:await\s+)?auth\s*\(/.test(
      beforeAccess,
    ) ||
    /\bconst\s+\w+\s*=\s*await\s+(?:requireUser|requireAuthenticatedUser|currentUser)\s*\(/.test(
      beforeAccess,
    );

  if (!hasTrustedIdentity) {
    return false;
  }

  return (
    /\bget[A-Za-z0-9]*(?:ForUser|ForCurrentUser)\s*\(\s*\{[\s\S]{0,320}\b(?:userId|\w+\.id|\w+\.tenantId)\b/i.test(
      beforeAccess,
    ) &&
    /\bif\s*\(\s*!\s*\w+\s*\)\s*\{?[\s\S]{0,180}\b(?:return|throw|notFound)\b/i.test(
      beforeAccess,
    )
  );
}

function hasMiddlewareDerivedIdentityAuth(
  file: ClassifiedFile,
  projectFiles?: readonly ClassifiedFile[],
): boolean {
  if (!projectFiles || !/\bgetAuthUser\s*\(/.test(file.content)) {
    return false;
  }

  const routePath = inferSurfacePath(file);

  return projectFiles.some((candidate) => {
    const normalized = normalizePath(candidate.path);

    if (!/(?:^|\/)(?:middleware|proxy)\.(?:ts|js)$/.test(normalized)) {
      return false;
    }

    const coversRoute =
      middlewareMatcherCoversPath(candidate.content, routePath) ||
      routePath
        .split("/")
        .filter(Boolean)
        .some((segment) => segment.length > 2 && candidate.content.includes(segment));

    return (
      coversRoute &&
      middlewareEnforcesAuth(candidate.content) &&
      /\b(?:verifyJwt|verifyJWT|jwtVerify|verifyToken|verifyIdToken)\s*\(/.test(
        candidate.content,
      ) &&
      /\.set\s*\(\s*["'`]x-user-id["'`]\s*,/i.test(candidate.content)
    );
  });
}

// Index of the first real protected data operation (DB read/write/query), used
// as the boundary for auth ordering. Returns -1 when no such sink is visible, in
// which case callers fall back to the private-signal index.
function firstProtectedDataSinkIndex(content: string): number {
  const match =
    /\b(?:prisma|db|tx|trx|prismaClient|drizzle|knex|sequelize|supabase|ctx\s*\.\s*db)\s*\.\s*[A-Za-z0-9_$]+\s*\.\s*(?:update|create|delete|upsert|createMany|updateMany|deleteMany|findUnique|findFirst|findMany|aggregate|count|groupBy|insert|select)\s*\(/.exec(
      content,
    ) ??
    /\bgetAdmin[A-Za-z0-9_$]*\s*\(/.exec(content) ??
    /\.\s*(?:insert|update|delete|upsert|save|remove|createQueryBuilder)\s*\(/.exec(
      content,
    ) ??
    /\b(?:await\s+)?sql`/.exec(content);

  return match?.index ?? -1;
}

function firstAuthCallIndex(content: string): number {
  const match =
    /\b(?:auth|getAuth|currentUser|getServerSession|getSession|getAuthUser|requireAuth|requireUser|requireSession|requireAuthenticatedUser|assertAuthenticated|assertAuth|assertUser|assertSession|getAuthUserFromRequest|requireAdmin|assertAdmin|checkAdmin|requireRole|requirePermission|withUser|withAuth|withApiAuthRequired|withSession|withAuthenticatedUser|protectedRoute|createProtectedHandler|withAdmin|withWorkspace|withPartnerProfile|withCron|createAdminHandler|protectedProcedure|adminProcedure)\s*\(/.exec(
      content,
    ) ??
    /\bauth\s*\(\s*\)\.protect\s*\(/.exec(content) ??
    /@UseGuards\s*\([^)]*AuthGuard/i.exec(content);

  return match?.index ?? -1;
}

function hasStrongAuthEnforcement(content: string): boolean {
  if (/\bauth(?:\s*\(\s*\))?\.protect\s*\(/.test(content)) {
    return true;
  }

  if (hasVerifiedIdentityGuard(content)) {
    return true;
  }

  const hasIdentitySignal =
    /\b(auth|getAuth|currentUser|getServerSession|getSession|getAuthUser|requireUser|requireAuth|requireSession|requireAuthenticatedUser|verifyToken|requireAdmin|assertAdmin|withUser|withAuth|withAdmin|withWorkspace|withPartnerProfile|createProtectedHandler|createAdminHandler)\s*\(/.test(
      content,
    ) || /\.auth\.getUser\s*\(/.test(content);

  const hasFailureSignal =
    /Unauthorized|Unauthenticated|Forbidden|status\s*:\s*401|status\s*:\s*403|redirect\s*\(\s*["']\/(?:login|sign-in)/.test(
      content,
    ) ||
    /throw\s+new\s+Error\s*\(\s*["'](?:Unauthorized|Unauthenticated|Forbidden)/.test(
      content,
    );

  return hasIdentitySignal && hasFailureSignal;
}

function hasVisibleMachineToMachineVerification(content: string): boolean {
  return (
    /\b(verifyQstashSignature|verifyVercelSignature|verifyCronSignature|verifyInternalSignature|verifySignature)\s*\(/.test(
      content,
    ) || /\b(Upstash-Signature|upstash-signature)\b/i.test(content)
  );
}

function hasTrustedRouteWrapper(content: string): boolean {
  const hasWorkspacePermissionWrapper =
    /\bwithWorkspace\s*\(/.test(content) &&
    /\brequiredPermissions\s*:\s*\[/.test(content);

  const hasPartnerProfileWrapper = /\bwithPartnerProfile\s*\(/.test(content);

  const hasVerifiedCronWrapper =
    /\bwithCron\s*\(/.test(content) &&
    hasVisibleMachineToMachineVerification(content);

  return (
    hasWorkspacePermissionWrapper ||
    hasPartnerProfileWrapper ||
    hasVerifiedCronWrapper
  );
}

function localAuthWrapperIsStrong(file: ClassifiedFile): boolean {
  if (!AUTH_WRAPPER_CALL_RE.test(file.content)) return false;

  if (hasTrustedRouteWrapper(file.content)) {
    return true;
  }

  return hasStrongAuthEnforcement(file.content);
}

function importedAuthWrapperIsStrong(
  wrapperName: string,
  projectFiles?: readonly ClassifiedFile[],
): boolean {
  if (!projectFiles) return false;

  return projectFiles.some((candidate) => {
    if (
      !candidate.path.includes("/lib/") &&
      !candidate.path.includes("/auth")
    ) {
      return false;
    }

    const exportsWrapper =
      new RegExp(
        `export\\s+(?:async\\s+)?function\\s+${wrapperName}\\s*\\(`,
      ).test(candidate.content) ||
      new RegExp(`export\\s+const\\s+${wrapperName}\\s*=`).test(
        candidate.content,
      );

    if (!exportsWrapper) return false;

    const wrapperIsAdminAuth =
      /^(withAdmin|withWorkspace|withPartnerProfile|createAdminHandler|adminHandler)$/.test(
        wrapperName,
      ) &&
      /\b(requireAdmin|assertAdmin|checkAdmin|requireRole|requirePermission)\s*\(/.test(
        candidate.content,
      );

    const wrapperIsVerifiedCron =
      wrapperName === "withCron" &&
      hasVisibleMachineToMachineVerification(candidate.content);

    return (
      hasStrongAuthEnforcement(candidate.content) ||
      wrapperIsAdminAuth ||
      wrapperIsVerifiedCron
    );
  });
}

function hasStrongAuthWrapperProtection(
  file: ClassifiedFile,
  projectFiles?: readonly ClassifiedFile[],
): boolean {
  const wrapperNames = getCalledAuthWrapperNames(file.content);

  if (wrapperNames.length === 0) return false;

  if (localAuthWrapperIsStrong(file)) return true;

  return wrapperNames.some((wrapperName) =>
    importedAuthWrapperIsStrong(wrapperName, projectFiles),
  );
}

function calledResolvedServiceHelperEnforcesAuth(
  file: ClassifiedFile,
  projectFiles: readonly ClassifiedFile[] | undefined,
  protectedAccessIndex: number,
): boolean {
  if (!projectFiles) return false;

  for (const binding of getRelativeImportedBindings(file.content)) {
    const callMatch = new RegExp(`\\b${binding.localName}\\s*\\(`).exec(
      file.content,
    );

    if (!callMatch || callMatch.index > protectedAccessIndex) {
      continue;
    }

    const target = resolveRelativeProjectModule(
      file.path,
      binding.specifier,
      projectFiles,
    );

    if (!target) continue;

    const implementation = extractExportedFunctionImplementation(
      target.content,
      binding.importedName,
    );

    if (implementation && hasStrongAuthEnforcement(implementation)) {
      return true;
    }
  }

  return false;
}

function getRelativeImportedBindings(
  content: string,
): Array<{ importedName: string; localName: string; specifier: string }> {
  const bindings: Array<{
    importedName: string;
    localName: string;
    specifier: string;
  }> = [];
  const importPattern = /import\s*\{([\s\S]*?)\}\s*from\s*["']([^"']+)["'];?/g;

  for (const match of content.matchAll(importPattern)) {
    const specifier = match[2] ?? "";
    if (!specifier.startsWith(".")) continue;

    for (const rawPart of (match[1] ?? "").split(",")) {
      const part = rawPart.trim();
      if (!part) continue;

      const bindingMatch =
        /^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/.exec(part);

      if (!bindingMatch?.[1]) continue;

      bindings.push({
        importedName: bindingMatch[1],
        localName: bindingMatch[2] ?? bindingMatch[1],
        specifier,
      });
    }
  }

  return bindings;
}

type PrivateRouteContextDecision = {
  isPrivate: boolean;
  confidence: "high" | "medium" | "low";
  evidence: string;
};

type PrivateAccessSignal = {
  index: number;
  privateSignal: string;
  sink: string;
  critical: boolean;
  evidence: string[];
};

type AuthProtectionAssessment = {
  status: "protected" | "none" | "uncertain";
  evidence?: string;
};

function inferSurfacePath(file: ClassifiedFile): string {
  const appRoutePath = routePathFromAppFile(file.path);
  if (appRoutePath) return appRoutePath;

  const normalized = normalizePath(file.path);
  const apiIndex = normalized.indexOf("/api/");
  if (apiIndex >= 0) {
    return normalized.slice(apiIndex);
  }

  const expressRoute = file.content.match(
    /\b(?:router|app|fastify|koaRouter)\s*\.\s*(?:get|post|put|patch|delete|all|route)\s*\(\s*["'`]([^"'`]+)["'`]/i,
  );
  if (expressRoute?.[1]) return expressRoute[1];

  const controllerRoute = file.content.match(/@Controller\s*\(\s*["'`]([^"'`]*)["'`]\s*\)/);
  if (controllerRoute?.[1]) return `/${controllerRoute[1].replace(/^\/+/, "")}`;

  return normalized;
}

function inferSurfaceType(file: ClassifiedFile): string {
  const content = file.content;

  if (file.roles.includes(FileRole.SERVER_ACTION) || /["']use server["']/.test(content)) {
    return "server-action";
  }

  if (file.roles.includes(FileRole.PAGE)) return "page";
  if (/\b(?:publicProcedure|protectedProcedure)\s*\.(?:query|mutation)\s*\(/.test(content)) {
    return "trpc-procedure";
  }
  if (/\b(?:Query|Mutation)\s*:\s*\{|\b(?:query|mutation)\s*:\s*\{/.test(content)) {
    return "graphql-resolver";
  }
  if (/@(?:Controller|Get|Post|Put|Patch|Delete)\s*\(/.test(content)) {
    return "nest-controller";
  }
  if (/\bfastify\s*\.\s*(?:get|post|put|patch|delete|route)\s*\(/i.test(content)) {
    return "fastify-route";
  }
  if (/\bnew\s+Hono\s*\(|\bapp\s*\.\s*(?:get|post|put|patch|delete)\s*\(/i.test(content)) {
    return "hono-route";
  }
  if (/\b(?:router|app)\s*\.\s*(?:get|post|put|patch|delete|all)\s*\(/i.test(content)) {
    return "express-route";
  }

  return file.roles.includes(FileRole.API_ROUTE) ? "api-route" : "request-surface";
}

const PRIVATE_DATA_SIGNAL_PATTERNS: Array<{
  pattern: RegExp;
  signal: string;
  critical?: boolean;
}> = [
  { pattern: /\b(?:dashboard|project|projects)\b/i, signal: "dashboard project data" },
  { pattern: /\b(?:account|profile|settings|preference|preferences)\b/i, signal: "account/profile settings data" },
  { pattern: /\b(?:billing|invoice|invoices|subscription|subscriptions|payment|payments)\b/i, signal: "billing or invoice data", critical: true },
  { pattern: /\b(?:repository|repositories|installation|installations|github)\b/i, signal: "repository or GitHub installation data", critical: true },
  { pattern: /\b(?:scan|scans|audit|audits|finding|findings|report|reports)\b/i, signal: "audit, scan, finding, or report data", critical: true },
  { pattern: /\b(?:integration|integrations)\b/i, signal: "integration data", critical: true },
  { pattern: /\b(?:organization|organisation|team|member|members|membership|invitation|invite)\b/i, signal: "organization or membership data", critical: true },
  { pattern: /\b(?:notification|notifications)\b/i, signal: "private notification data" },
  { pattern: /\b(?:cookie|cookies|session)\b/i, signal: "session or cookie data", critical: true },
  { pattern: /\b(?:workflow|workflows|job|jobs|triggerScan|runScan|startAudit|createExport)\b/i, signal: "private workflow, scan, or job action", critical: true },
];

const PRIVATE_ACCESS_PATTERNS: Array<{
  pattern: RegExp;
  sink: string;
}> = [
  {
    pattern:
      /\b(?:prisma|db|database|sql|query)\b[\s\S]{0,160}\b(?:findMany|findFirst|findUnique|select|query|groupBy|aggregate)\s*\(/i,
    sink: "database read / private response",
  },
  {
    pattern:
      /\b(?:prisma|db|database)\b[\s\S]{0,180}\b(?:update|upsert|delete|deleteMany)\s*\(/i,
    sink: "database mutation / private action",
  },
  {
    pattern:
      /\b(?:getSettings|getProfile|getBilling|getInvoices|getProjects|getRepositories|getScans|getFindings|getReports|getIntegrations|getApiKeys|listUploads|listFiles)\s*\(/i,
    sink: "private service read / private response",
  },
  {
    pattern:
      /\b(?:updateProfile|updateSettings|updateProject|triggerScan|runScan|startAudit|exportReport|createExport|createNotification|sendNotification|createMessage|updateWorkflow|createRepositoryJob)\s*\(/i,
    sink: "private mutation or job trigger",
  },
  {
    pattern: /\bResponse\.json\s*\(|\bNextResponse\.json\s*\(|\bres\.json\s*\(/i,
    sink: "private response",
  },
  {
    pattern: /\b(?:stream|download|sendFile|createReadStream)\s*\(/i,
    sink: "private file download or stream",
  },
];

function inferPrivateSignalFromText(text: string): {
  signal: string;
  critical: boolean;
} | null {
  for (const candidate of PRIVATE_DATA_SIGNAL_PATTERNS) {
    if (candidate.pattern.test(text)) {
      return {
        signal: candidate.signal,
        critical: candidate.critical === true,
      };
    }
  }

  return null;
}

function inferPrivateAccess(
  file: ClassifiedFile,
  privateByPath: boolean,
): PrivateAccessSignal | null {
  const content = file.content;
  const pathText = inferSurfacePath(file);
  const pathSignal = inferPrivateSignalFromText(pathText);
  const contentSignal = inferPrivateSignalFromText(content);
  const signal = contentSignal ?? pathSignal;

  let best: PrivateAccessSignal | null = null;

  for (const accessPattern of PRIVATE_ACCESS_PATTERNS) {
    const match = accessPattern.pattern.exec(content);
    if (!match) continue;

    const matchedText = match[0] ?? "";
    const index = privateAccessOperationIndex(match.index, matchedText);

    if (
      /\bapiKey\b/i.test(matchedText) &&
      /\bif\s*\(\s*!\s*key\b[\s\S]{0,180}\b(?:return|throw|redirect)\b/i.test(
        content.slice(index, index + 500),
      )
    ) {
      continue;
    }

    const access: PrivateAccessSignal = {
      index,
      privateSignal:
        signal?.signal ??
        (privateByPath ? "private route path" : "private data/action"),
      sink: accessPattern.sink,
      critical: signal?.critical === true || /download|apiKey|token|billing|invoice|github|repository|scan|report|finding/i.test(content),
      evidence: [
        `surface path: ${pathText}`,
        `private signal: ${
          signal?.signal ??
          (privateByPath ? "private route path" : "private data/action")
        }`,
        `sink: ${accessPattern.sink}`,
      ],
    };

    if (!best || access.index < best.index) {
      best = access;
    }
  }

  if (!best && privateByPath && !isTinyWrapper(content)) {
    return {
      index: content.length,
      privateSignal:
        pathSignal?.signal ??
        (file.roles.includes(FileRole.PAGE)
          ? "private page route"
          : "private request route"),
      sink: file.roles.includes(FileRole.PAGE)
        ? "private page render"
        : "private route handler",
      critical: pathSignal?.critical === true,
      evidence: [
        `surface path: ${pathText}`,
        `private signal: ${pathSignal?.signal ?? "private route path"}`,
        "sink: private route execution",
      ],
    };
  }

  if (!privateByPath && !signal) {
    return null;
  }

  return best;
}

function inferPrivateRouteFromSecurityContext(
  file: ClassifiedFile,
  deepContext?: AuditV2DeepAnalysisContext,
): PrivateRouteContextDecision {
  if (!file.roles.includes(FileRole.API_ROUTE)) {
    return {
      isPrivate: false,
      confidence: "low",
      evidence: "",
    };
  }

  const context = buildSecurityContext(file, deepContext);

  if (context.auth.strength === "strong") {
    return {
      isPrivate: false,
      confidence: "low",
      evidence:
        "A strong authentication guard was detected before sensitive access.",
    };
  }

  const sensitiveDataCandidates: SensitiveDataKind[] = [
    "users",
    "billing",
    "invoices",
    "reports",
    "admin",
  ];

  const sensitiveDataKinds = sensitiveDataCandidates.filter((kind) =>
    hasSensitiveData(context, kind),
  );

  const readsData = hasSink(context, "database_read");
  const writesData = hasSink(context, "database_write");

  const exposesSensitiveData = sensitiveDataKinds.length > 0;
  const touchesSensitiveData = readsData || writesData;

  if (!exposesSensitiveData || !touchesSensitiveData) {
    return {
      isPrivate: false,
      confidence: "low",
      evidence: "",
    };
  }

  const confidence =
    sensitiveDataKinds.includes("billing") ||
    sensitiveDataKinds.includes("invoices") ||
    sensitiveDataKinds.includes("reports") ||
    sensitiveDataKinds.includes("admin")
      ? "high"
      : "medium";

  const sinkText = [
    readsData ? "database read" : "",
    writesData ? "database write" : "",
  ]
    .filter(Boolean)
    .join(", ");

  const authEvidence =
    context.auth.evidence.length > 0
      ? context.auth.evidence.join("; ")
      : "No strong server-side authentication guard was detected.";

  return {
    isPrivate: true,
    confidence,
    evidence: [
      `${file.path} appears to expose sensitive API data without a strong auth guard.`,
      `Sensitive data detected: ${sensitiveDataKinds.join(", ")}.`,
      `Sensitive operation detected: ${sinkText}.`,
      `Auth evidence: ${authEvidence}`,
      confidence === "medium"
        ? "Confidence is medium because this endpoint may be public in some apps, but the detected user-data access should be reviewed."
        : "Confidence is high because the endpoint exposes operational, billing, invoice, report, or admin-sensitive data.",
    ].join("\n"),
  };
}

function buildAuthHelperContextEvidence(
  file: ClassifiedFile,
  baseEvidence: string,
  deepContext?: AuditV2DeepAnalysisContext,
): string {
  const helpers = resolveCalledHelperContexts(file, deepContext);
  const authHelpers = helpers.filter((helper) => helper.kind === "auth");

  if (authHelpers.length === 0) {
    return baseEvidence;
  }

  const lines = [baseEvidence, "Resolved auth helper context:"];

  for (const helper of authHelpers) {
    lines.push(
      `- ${helper.helperName}: ${helper.strength} auth helper${helper.sourceFilePath ? ` from ${helper.sourceFilePath}` : ""}.`,
    );

    if (helper.evidence.length > 0) {
      lines.push(`  Evidence: ${helper.evidence.join(" | ")}`);
    }
  }

  return lines.join("\n");
}

function hasResolvedStrongAuthProtection(
  file: ClassifiedFile,
  deepContext?: AuditV2DeepAnalysisContext,
): boolean {
  return hasStrongResolvedAuthHelper(file, deepContext);
}

function hasResolvedFakeAuthHelper(
  file: ClassifiedFile,
  deepContext?: AuditV2DeepAnalysisContext,
): boolean {
  return hasFakeResolvedAuthHelper(file, deepContext);
}

export const privateRouteAuthV2Detector: AuditV2PatternDetector = {
  patternId: "P04-V2",

  detect(
    file: ClassifiedFile,
    projectFiles?: ClassifiedFile[],
    deepContext?: AuditV2DeepAnalysisContext,
  ): AuditV2DetectionResult[] {
    if (file.content.trim().length === 0) return [];
    if (isRootNonRuntimePath(file.path)) return [];

    // Webhooks are intentionally public entrypoints. Their security boundary is
    // provider signature verification, which is owned by P09-V2, not session auth.
    if (isWebhookRoute(file.path, file.content)) return [];

    if (isPublicOperationalRoute(file)) return [];
    if (hasMachineToMachineCronAuth(file, projectFiles)) return [];

    if (isKnownSafePublicOrDelegatedRoute(file, projectFiles)) return [];
    if (isClientOnlyDelegatedPage(file)) return [];
    if (!isRouteOrPage(file)) return [];
    if (!isNextRouteEntrypoint(file)) return [];

    const surface = inferSurfacePath(file);
    const privateByPath =
      isPrivatePath(file.path) ||
      PRIVATE_ROUTE_SEGMENTS.some(
        (segment) =>
          surface.toLowerCase().startsWith(segment) ||
          surface.toLowerCase().includes(segment),
      ) ||
      surface.toLowerCase() === "/app" ||
      surface.toLowerCase().startsWith("/app/");
    const contextDecision = inferPrivateRouteFromSecurityContext(
      file,
      deepContext,
    );
    const privateByContext = contextDecision.isPrivate;
    const privateAccess = inferPrivateAccess(file, privateByPath);

    if (!privateByPath && !privateByContext && !privateAccess) return [];
    if (!privateByPath && !privateByContext && isOptionalAuthPublicFallback(file)) {
      return [];
    }
    if (isCreateOnlyCrudBoundary(file)) return [];

    const resolvedFakeAuthHelper = hasResolvedFakeAuthHelper(file, deepContext);
    const importedAuthAssessment = importedAuthCallAssessment(
      file,
      projectFiles,
    );
    const resolvedWeakOrFakeImportedAuth =
      importedAuthAssessment.hasResolvedWeakOrFakeCall;
    const protectedAccessIndex = privateAccess?.index ?? file.content.length;
    // The private-signal index can land on a keyword inside a schema/type
    // declaration (e.g. `displayName` in a zod object) that appears before the
    // real data operation. Auth ordering must be judged against the actual data
    // sink (the DB read/write), so a guard placed before the sink is not
    // mistaken for coming "after" access.
    const dataSinkIndex = firstProtectedDataSinkIndex(file.content);
    const authBoundaryIndex =
      dataSinkIndex >= 0 ? dataSinkIndex : protectedAccessIndex;
    const inlineAuthProtection = assessInlineAuthProtection(
      file.content,
      Math.max(protectedAccessIndex, authBoundaryIndex),
    );
    const authCallIndex = firstAuthCallIndex(file.content);
    const authCallBeforePrivateAccess =
      authCallIndex >= 0 && authCallIndex < authBoundaryIndex;

    if (
      !resolvedFakeAuthHelper &&
      !resolvedWeakOrFakeImportedAuth &&
      inlineAuthProtection.status === PROTECTED_LABEL
    ) {
      return [];
    }

    if (
      !resolvedFakeAuthHelper &&
      !resolvedWeakOrFakeImportedAuth &&
      hasTrustedScopedIdentityAccess(file.content, protectedAccessIndex)
    ) {
      return [];
    }

    if (
      !resolvedWeakOrFakeImportedAuth &&
      authCallBeforePrivateAccess &&
      hasResolvedStrongAuthProtection(file, deepContext)
    ) {
      return [];
    }

    if (
      !resolvedWeakOrFakeImportedAuth &&
      authCallBeforePrivateAccess &&
      hasStrongAuthWrapperProtection(file, projectFiles)
    ) {
      return [];
    }

    if (
      !resolvedWeakOrFakeImportedAuth &&
      calledResolvedServiceHelperEnforcesAuth(
        file,
        projectFiles,
        protectedAccessIndex,
      )
    ) {
      return [];
    }

    if (hasMiddlewareDerivedIdentityAuth(file, projectFiles)) {
      return [];
    }

    const middlewareProtection = assessMiddlewareProtection(file, projectFiles);

    if (
      middlewareProtection.status === PROTECTED_LABEL ||
      layoutProtectsRoute(file, projectFiles) ||
      adminHostMiddlewareProtectsRoute(file, projectFiles)
    ) {
      return [];
    }

    if (hasExternalRouteAuthCoverage(file, projectFiles)) return [];

    const isPrivatePathFallback =
      privateAccess?.sink === "private route handler" ||
      privateAccess?.sink === "private page render";
    const isBarePrivateResponse =
      privateAccess?.sink === "private response" &&
      privateAccess.privateSignal === "private route path";

    const confidence =
      middlewareProtection.status === UNCERTAIN_TEXT ||
      inlineAuthProtection.status === UNCERTAIN_TEXT ||
      importedAuthAssessment.hasUnresolvedCall
        ? "low"
        : privateByContext
          ? contextDecision.confidence
          : privateAccess?.critical
            ? "high"
            : isPrivatePathFallback || isBarePrivateResponse
              ? "low"
              : privateAccess
                ? privateByPath
                  ? "high"
                  : "medium"
                : inferPrivateRouteConfidence(file);

    const surfaceType = inferSurfaceType(file);
    const privateSignal =
      privateAccess?.privateSignal ??
      (privateByContext ? "sensitive API data" : "private route path");
    const sink =
      privateAccess?.sink ??
      (privateByContext ? "private data access" : "private route execution");
    const missingControl = "server-side authentication check";
    const problem = `The ${surfaceType} ${surface} reaches ${privateSignal} without proving the request is authenticated before ${sink}.`;
    const recommendation =
      "Add a server-side authentication guard before reading or mutating private data, and return 401/redirect when no verified user session is present.";

    const routeEvidence = [
      "ruleId: SEC-AUTH-PRIVATE-ROUTE-001",
      `surface: ${surface}`,
      `surfaceType: ${surfaceType}`,
      `privateSignal: ${privateSignal}`,
      `sink: ${sink}`,
      `missingControl: ${missingControl}`,
      `problem: ${problem}`,
      "evidence:",
      ...(privateAccess?.evidence ?? [
        privateByContext
          ? contextDecision.evidence
          : `${file.path} looks like a private route but no auth guard was found`,
      ]).map((line) => `- ${line}`),
      "- no requireAuth(), verified session, protected middleware, auth wrapper, or authenticated procedure was proven before private access",
      `recommendation: ${recommendation}`,
    ].join("\n");

    const baseEvidence =
      middlewareProtection.status === UNCERTAIN_TEXT
        ? `${routeEvidence}\nProject auth context: ${middlewareProtection.evidence}`
        : inlineAuthProtection.status === UNCERTAIN_TEXT
          ? `${routeEvidence}\nAuth context: ${inlineAuthProtection.evidence}`
          : importedAuthAssessment.hasUnresolvedCall
            ? `${routeEvidence}\nAuth context: an imported auth helper was called, but its implementation was not available for verification.`
        : routeEvidence;

    const evidence =
      resolvedFakeAuthHelper || resolvedWeakOrFakeImportedAuth
        ? buildAuthHelperContextEvidence(
            file,
            `${baseEvidence}\nAuth helper risk: an auth-looking helper was resolved but it does not enforce authentication.`,
            deepContext,
          )
        : buildAuthHelperContextEvidence(file, baseEvidence, deepContext);

    return [
      {
        status: confidence === "low" ? "low_confidence" : "found",
        patternId: "P04-V2",
        severity:
          confidence === "low"
            ? "warning"
            : privateAccess?.critical
              ? "critical"
              : "high",
        line: 1,
        confidence,
        evidence,
      },
    ];
  },
};
