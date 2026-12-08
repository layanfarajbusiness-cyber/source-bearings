import { isLineProductionReachable } from "../flow/production-reachability";
import { FileRole, type ClassifiedFile } from "../types/file-role";
import type {
  AuditV2DetectionResult,
  AuditV2PatternDetector,
} from "./detector-contract";
import { findBestLine as findBestSignalLine } from "./shared/line-finder";

const PATTERN_ID = "P05-V2";
const RULE_ID = "SEC-AUTH-SERVER-ACTION-001";

const SAFE_FILE_PATH_RE =
  /(?:^|\/)(?:docs?|documentation|tests?|__tests__|fixtures?|examples?|mocks?|generated|__generated__|migrations?|seeds?)(?:\/|$)|(?:^|\/)README(?:\.[a-z0-9]+)?$|\.(?:test|spec|stories|d)\.[cm]?[jt]sx?$/i;

const ACTION_FILE_PATH_RE =
  /(?:^|\/)(?:app\/actions(?:\/|\.|$)|src\/app\/actions(?:\/|$)|src\/actions(?:\/|$)|server\/actions(?:\/|$)|[^/]*(?:actions|server-actions)\.[cm]?[jt]sx?|[^/]*\.actions\.[cm]?[jt]sx?)$/i;

const USE_SERVER_RE = /["']use server["']/;

const CLIENT_ONLY_AUTH_RE =
  /\b(?:useUser|useSession|localStorage|sessionStorage|hidden|disabled)\b/i;

const INVALID_CONTROL_RE =
  /\b(?:csrf|csrfToken|validateCsrf|rateLimit|ratelimit|z\.object|safeParse|parse|schema|inputSchema|revalidatePath|revalidateTag|updateTag|refresh)\b/i;

const AUTH_IMPORT_ONLY_RE =
  /import\s+\{[^}]*\b(?:requireAuth|auth|getServerSession|currentUser|getUser|requirePermission|requireRole|requireAdmin)\b[^}]*\}\s+from/;

const AUTH_CALL_RE =
  /\b(?:await\s+)?(?:requireAuth|requireUser|requireSession|assertAuthenticated|ensureAuthenticated|ensureAuth|getAuthenticatedUser|requirePermission|requireRole|requireAdmin|requireProjectAccess|requireOrgAccess|requireRepositoryAccess|requireScanAccess|requireObjectAccess|authorize|policy|can|ability)\s*\(/i;

const AUTH_CALL_GLOBAL_RE =
  /\b(?:await\s+)?(?:requireAuth|requireUser|requireSession|assertAuthenticated|ensureAuthenticated|ensureAuth|getAuthenticatedUser|requirePermission|requireRole|requireAdmin|requireProjectAccess|requireOrgAccess|requireRepositoryAccess|requireScanAccess|requireObjectAccess|authorize|policy|can|ability)\s*\(/gi;

const AUTH_PROVIDER_RE =
  /\b(?:auth|getAuth|getServerSession|getSession|currentUser|getUser)\s*\(/i;

const AUTH_PROVIDER_ASSIGN_RE =
  /\b(?:const|let|var)\s+(?:\{[^}]*\b(?:user|userId|session|accountId|orgId|organizationId)\b[^}]*\}|(?:session|user|currentUser|authUser|principal|identity))\s*=\s*(?:await\s+)?(?:auth|getAuth|getServerSession|getSession|currentUser|getUser)\s*\(/i;

const AUTH_FAILURE_CHECK_RE =
  /\bif\s*\(\s*!(?:[^)]*\b(?:session|user|userId|currentUser|authUser|principal|identity)\b[^)]*)\)\s*(?:\{[\s\S]{0,180}?\b(?:throw|return|redirect|notFound)\b|(?:throw|return|redirect|notFound)\b)/i;

const WRAPPER_CALL_RE =
  /\b(?:authActionClient|authUserActionClient|authPartnerActionClient)\s*(?:\.|\n\s*\.)|\b(?:protectedAction|authAction|withAuthAction)\s*\(/i;

const SAFE_ACTION_WITH_AUTH_MIDDLEWARE_RE =
  /\b(?:actionClient|safeAction|serverAction|createSafeAction)\b[\s\S]{0,600}\.(?:use|middleware)\s*\(\s*(?:requireAuth|authMiddleware|withAuth|requireUser|requirePermission|requireOrgAccess|requireProjectAccess)/i;

const SENSITIVE_OPERATION_PATTERNS: Array<{
  re: RegExp;
  label: string;
  severity: NonNullable<AuditV2DetectionResult["severity"]>;
}> = [
  {
    re: /\b(?:db|prisma|database|supabase)\.[\w.]+\.(?:create|update|upsert|delete|deleteMany|updateMany|insert|set|push|mutate)\s*\(/i,
    label: "private database mutation",
    severity: "high",
  },
  {
    re: /\b(?:project|projects|repository|repositories|repo|repos|workflow|workflows|scan|scans|finding|findings|report|reports|artifact|artifacts|organization|organizations|org|orgs|team|teams|membership|memberships|invitation|invitations|profile|profiles|account|accounts|settings)\.(?:create|update|upsert|delete|deleteMany|updateMany|mutate)\s*\(/i,
    label: "private resource mutation",
    severity: "high",
  },
  {
    re: /\b(?:await\s+|return\s+(?:await\s+)?|=\s*(?:await\s+)?)(?:create|update|delete|remove|rotate|revoke|invite|impersonate|refund|checkout|export|trigger|start|enqueue|queue|send|notify|process|store|sign|getSigned|createSigned|invalidate|revalidate|refresh)\w*(?:Project|Repository|Repo|Workflow|Scan|Finding|Report|Artifact|Organization|Org|Team|Member|Membership|Invitation|Profile|Account|Settings|Billing|Subscription|Invoice|Payment|Refund|ApiKey|APIKey|Integration|Secret|Token|Storage|File|Upload|Job|Email|Sms|SMS|Notification|Provider|Github|GitHub|Installation|Impersonation)\s*\(/,
    label: "privileged server action helper call",
    severity: "high",
  },
  {
    re: /\b(?:stripe|github|octokit|openai|resend|twilio|sendgrid|s3|storage|supabase\.storage)\.[\w.]+\s*\(/i,
    label: "provider call",
    severity: "high",
  },
  {
    re: /\b(?:await\s+|return\s+(?:await\s+)?|=\s*(?:await\s+)?)(?:queue|enqueue|createJob|createScanJob|triggerScan|startScan|runWorkflow|exportReport|generateReport)\s*\(/i,
    label: "job, scan, workflow, or export creation",
    severity: "critical",
  },
  {
    re: /\b(?:getSignedUrl|createSignedUrl|signUrl|signedUrl|downloadUrl|deleteFile|deleteArtifact|storeArtifact|processUploadedFile)\s*\(/i,
    label: "private file or signed URL action",
    severity: "critical",
  },
  {
    re: /\b(?:createApiKey|rotateApiKey|deleteApiKey|revokeApiKey|rotateSecret|createIntegration|deleteIntegration)\s*\(/i,
    label: "API key or integration secret mutation",
    severity: "critical",
  },
  {
    re: /\b(?:role|permission|admin|membership|member)\w*\.(?:create|update|upsert|delete|set|assign|mutate)\s*\(/i,
    label: "role, permission, or membership mutation",
    severity: "critical",
  },
  {
    re: /\b(?:revalidatePath|revalidateTag|updateTag|refresh)\s*\(/i,
    label: "private cache invalidation after action work",
    severity: "high",
  },
  {
    re: /\bredirect\s*\(/i,
    label: "post-mutation redirect action",
    severity: "high",
  },
  {
    re: /\breturn\s+(?:await\s+)?(?:db|prisma|database|supabase)\.[\w.]+\.(?:findUnique|findFirst|findMany|query|select)\s*\(/i,
    label: "private data return",
    severity: "high",
  },
  {
    re: /\breturn\s+(?:project|projects|user|profile|session|account|customer|billing|invoice|report|reports|findings|tokens|apiKey|dbRecord|record)\b/i,
    label: "private object return",
    severity: "high",
  },
  {
    re: /\breturn\s+\{[\s\S]{0,240}\b(?:user|profile|session|account|report|reports|findings|tokens|apiKey|apiKeys|dbRecord|record)\b[\s\S]{0,240}\}/i,
    label: "private object return",
    severity: "high",
  },
  {
    re: /\bimpersonateUser\s*\(/i,
    label: "admin or support impersonation action",
    severity: "critical",
  },
  {
    re: /\b(?:service|helper|dal|DAL|policyEngine|zsaClient|actionClient)\.\w*(?:update|mutate|create|delete|get|rebuild|check)\w*\s*\(/i,
    label: "unresolved service or action helper call",
    severity: "info",
  },
];

const TRUSTED_CLIENT_CLAIM_RE =
  /\b(?:formData|data|input|params|payload|args)\.(?:get\s*\(\s*["'](?:userId|orgId|organizationId|role|permission|admin|token)["']|(?:userId|orgId|organizationId|role|permission|admin|token)\b)|\b(?:userId|orgId|organizationId|role|permission|isAdmin|token)\s*[:=]\s*(?:formData|data|input|params|payload|args)/i;

const PUBLIC_ACTION_RE =
  /\b(?:signUp|signup|login|signIn|signin|requestPasswordReset|passwordReset|resetPassword|magicLink|sendOtp|sendOTP|verifyPassword|contact|newsletter|subscribe|validateForm|validateOnly)\b/i;

const SAFE_PUBLIC_DATA_RE =
  /\b(?:public\w*Catalog\w*|catalogItem|publicDto|publicDTO|safeDto|safeDTO|validationErrors|fieldErrors|published\s*:\s*true)\b/i;

const RESOLVED_SECURE_HELPER_RE =
  /\b(?:secure|authorized|authenticated|forUser|forCurrentUser|withAuthenticatedContext|requireAuthenticatedContext|scoped)\w*(?:Service|Dal|DAL|Helper|Mutation|Read|Update|Create|Delete)?\s*\(/i;

type OperationSignal = {
  index: number;
  line: number;
  label: string;
  severity: NonNullable<AuditV2DetectionResult["severity"]>;
};

type ActionSignal = {
  surface: string;
  index: number;
  line: number;
  signal: string;
};

function normalizePath(pathValue: string): string {
  return pathValue.replace(/\\/g, "/").replace(/^\.\/+/, "").replace(/^\/+/, "");
}

function lineForIndex(content: string, index: number): number {
  if (index < 0) return 1;

  return content.slice(0, index).split(/\r?\n/).length;
}

function lineForPattern(content: string, pattern: string | RegExp): number {
  if (typeof pattern === "string") {
    return findBestSignalLine(content, [pattern]);
  }

  const lines = content.split(/\r?\n/);
  const index = lines.findIndex((line) => pattern.test(line));

  return index >= 0 ? index + 1 : 1;
}

function isSafeFile(file: ClassifiedFile): boolean {
  const path = normalizePath(file.path || file.fileName);

  return SAFE_FILE_PATH_RE.test(path);
}

function hasActionFileSignal(file: ClassifiedFile): boolean {
  const path = normalizePath(file.path || file.fileName);

  if (/^(?:scripts?|bin)\//i.test(path)) {
    return file.roles.includes(FileRole.SERVER_ACTION) || USE_SERVER_RE.test(file.content);
  }

  return (
    file.roles.includes(FileRole.SERVER_ACTION) ||
    USE_SERVER_RE.test(file.content) ||
    ACTION_FILE_PATH_RE.test(path)
  );
}

function hasInlineUseServerAction(content: string): boolean {
  return /(?:async\s+function\s+\w+|const\s+\w+\s*=\s*async\s*\([^)]*\)\s*=>)[\s\S]{0,240}["']use server["']/.test(
    content,
  );
}

function exportedActionNames(content: string): string[] {
  const names = new Set<string>();

  for (const match of content.matchAll(
    /\bexport\s+async\s+function\s+([A-Za-z_$][\w$]*)\s*\(/g,
  )) {
    names.add(match[1]);
  }

  for (const match of content.matchAll(
    /\bexport\s+const\s+([A-Za-z_$][\w$]*)\s*=/g,
  )) {
    names.add(match[1]);
  }

  return [...names];
}

function isClientReachable(
  file: ClassifiedFile,
  projectFiles: ClassifiedFile[] = [],
): boolean {
  if (hasActionFileSignal(file)) return true;

  const actionNames = exportedActionNames(file.content);
  if (actionNames.length === 0) return false;

  const fileStem = normalizePath(file.path || file.fileName)
    .replace(/\.[^.]+$/, "")
    .split("/")
    .at(-1);

  return projectFiles.some((candidate) => {
    if (candidate === file) return false;
    if (!/["']use client["']/.test(candidate.content)) return false;

    return actionNames.some((name) => {
      const importsName =
        new RegExp(`\\bimport\\s+\\{[^}]*\\b${name}\\b[^}]*\\}\\s+from`).test(
          candidate.content,
        ) ||
        (fileStem
          ? new RegExp(
              `\\bimport\\s+\\{[^}]*\\b${name}\\b[^}]*\\}\\s+from\\s+["'][^"']*${fileStem}["']`,
            ).test(candidate.content)
          : false);

      const usesAction = new RegExp(
        `(?:action=\\{${name}\\}|formAction=\\{${name}\\}|useActionState\\s*\\(\\s*${name}\\b|startTransition\\s*\\([\\s\\S]{0,120}\\b${name}\\s*\\(|onClick=\\{[\\s\\S]{0,120}\\b${name}\\s*\\()`,
      ).test(candidate.content);

      return importsName && usesAction;
    });
  });
}

function findActionSignal(
  file: ClassifiedFile,
  projectFiles: ClassifiedFile[] = [],
): ActionSignal | null {
  const content = file.content;
  const path = normalizePath(file.path || file.fileName);
  const exported = exportedActionNames(content);

  if (USE_SERVER_RE.test(content)) {
    const actionName = exported[0] ?? "server action";
    return {
      surface: actionName,
      index: content.search(USE_SERVER_RE),
      line: lineForPattern(content, USE_SERVER_RE),
      signal: path.includes("actions")
        ? "file-level use server action file"
        : hasInlineUseServerAction(content)
          ? "inline use server function"
          : "use server directive",
    };
  }

  if (ACTION_FILE_PATH_RE.test(path) && exported.length > 0) {
    const name = exported[0];

    return {
      surface: name,
      index: content.search(new RegExp(`\\b${name}\\b`)),
      line: lineForPattern(content, new RegExp(`\\b${name}\\b`)),
      signal: "exported function from action-named file",
    };
  }

  if (isClientReachable(file, projectFiles) && exported.length > 0) {
    const name = exported[0];

    return {
      surface: name,
      index: content.search(new RegExp(`\\b${name}\\b`)),
      line: lineForPattern(content, new RegExp(`\\b${name}\\b`)),
      signal: "client-imported action usage",
    };
  }

  return null;
}

function isKnownSafePublicAction(content: string): boolean {
  const hasPrivateSensitiveTerm =
    /\b(?:project|repository|repo|scan|finding|report|artifact|organization|org|team|membership|billing|subscription|invoice|refund|apiKey|integration|admin|impersonation)\b/i.test(
      content,
    );

  if (/\b(?:newsletter\w*|subscriber\w*|subscribe\w*)\b/i.test(content) && !hasPrivateSensitiveTerm) {
    return true;
  }

  if (PUBLIC_ACTION_RE.test(content) && !hasPrivateSensitiveTerm) return true;

  if (
    /\b(?:contact|newsletter|subscribe)\b/i.test(content) &&
    /\b(?:sendEmail|resend\.emails\.send|mail|subscriber|newsletter)\b/i.test(
      content,
    ) &&
    !hasPrivateSensitiveTerm
  ) {
    return true;
  }

  return (
    /\b(?:safeParse|parse|z\.object)\b/i.test(content) &&
    /\breturn\s+\{[^}]*?(?:fieldErrors|validationErrors|errors)[^}]*?\}/i.test(
      content,
    ) &&
    !hasSensitiveOperation(content)
  );
}

function isLikelyServerOnlyTrustedHelper(content: string): boolean {
  return (
    /\bexport\s+(?:const\s+\w+\s*=\s*async|async\s+function\s+\w+)\s*\(\s*\{[\s\S]{0,700}\b(?:workspace|organization|org|project|repository|user|session|ctx|context)\b[\s\S]{0,700}\}\s*:/i.test(
      content,
    ) &&
    !/\b(?:FormData|formData|input|parsedInput|params|args)\b/.test(content)
  );
}

function hasSensitiveOperation(content: string): boolean {
  return SENSITIVE_OPERATION_PATTERNS.some(({ re }) => re.test(content));
}

function hasSensitiveStateChangeBeyondProviderCall(content: string): boolean {
  return (
    /\b(?:db|prisma|database|supabase)\.[\w.]+\.(?:create|update|upsert|delete|deleteMany|updateMany|insert|set|push|mutate)\s*\(/i.test(
      content,
    ) ||
    /\b(?:await\s+|return\s+(?:await\s+)?|=\s*(?:await\s+)?)(?:create|update|delete|remove|rotate|revoke|invite|impersonate|refund|checkout|export|trigger|start|enqueue|queue|send|notify|process|store|sign|getSigned|createSigned|invalidate|revalidate|refresh)\w*(?:Project|Repository|Repo|Workflow|Scan|Finding|Report|Artifact|Organization|Org|Team|Member|Membership|Invitation|Profile|Account|Settings|Billing|Subscription|Invoice|Payment|Refund|ApiKey|APIKey|Integration|Secret|Token|Storage|File|Upload|Job|Email|Sms|SMS|Notification|Provider|Github|GitHub|Installation|Impersonation)\s*\(/.test(
      content,
    ) ||
    /\b(?:role|permission|admin|membership|member)\w*\.(?:create|update|upsert|delete|set|assign|mutate)\s*\(/i.test(
      content,
    ) ||
    /\b(?:getSignedUrl|createSignedUrl|signUrl|signedUrl|downloadUrl|deleteFile|deleteArtifact|storeArtifact|processUploadedFile|createApiKey|rotateApiKey|deleteApiKey|revokeApiKey|rotateSecret|createIntegration|deleteIntegration|impersonateUser)\s*\(/i.test(
      content,
    )
  );
}

function isProviderOnlyReadOnlyLlmAction(content: string): boolean {
  return (
    /\b(?:openai|anthropic|llm|chat|responses|completions)\b/i.test(content) &&
    /\b(?:summarize|summary|review|classify|extract|notes?)\b/i.test(content) &&
    !hasSensitiveStateChangeBeyondProviderCall(content) &&
    !TRUSTED_CLIENT_CLAIM_RE.test(content)
  );
}

function findOperation(content: string): OperationSignal | null {
  let best: OperationSignal | null = null;

  for (const { re, label, severity } of SENSITIVE_OPERATION_PATTERNS) {
    const match = re.exec(content);
    if (!match || match.index < 0) continue;

    if (!best || match.index < best.index) {
      best = {
        index: match.index,
        line: lineForIndex(content, match.index),
        label,
        severity,
      };
    }
  }

  if (!best) return null;

  if (!isLineProductionReachable(content, best.line)) return null;

  return best;
}

function hasEnforcedAuthBefore(content: string, operationIndex: number): boolean {
  const before = content.slice(0, operationIndex);

  if (CLIENT_ONLY_AUTH_RE.test(before)) {
    // Client-only checks are deliberately ignored as protections.
  }

  if (
    /\btry\s*\{[\s\S]{0,220}?\b(?:await\s+)?requireAuth\s*\([\s\S]{0,120}?\}\s*catch\s*(?:\([^)]*\))?\s*\{(?![\s\S]{0,180}\b(?:return|throw|redirect|notFound)\b)[\s\S]{0,180}?\}/i.test(
      before,
    )
  ) {
    return false;
  }

  if (
    (WRAPPER_CALL_RE.test(before) || SAFE_ACTION_WITH_AUTH_MIDDLEWARE_RE.test(before)) &&
    !/(?:protectedAction|authAction|withAuthAction)[\s\S]{0,500}\bexport\s+async\s+function/i.test(
      before,
    )
  ) {
    return true;
  }

  if (RESOLVED_SECURE_HELPER_RE.test(before)) return true;

  const authCalls = [...before.matchAll(AUTH_CALL_GLOBAL_RE)];
  if (
    authCalls.some((match) => {
      const textBeforeCall = before.slice(Math.max(0, match.index - 24), match.index);
      const callText = match[0];

      if (
        /requireAuth\s*\(/i.test(callText) &&
        !/^\s*await\b/i.test(callText) &&
        !/await\s+$/.test(textBeforeCall)
      ) {
        return false;
      }

      return true;
    })
  ) {
    return true;
  }

  if (AUTH_PROVIDER_ASSIGN_RE.test(before) && AUTH_FAILURE_CHECK_RE.test(before)) {
    return true;
  }

  return false;
}

function hasIgnoredOrInvalidAuth(content: string, operationIndex: number): boolean {
  const before = content.slice(0, operationIndex);

  if (AUTH_IMPORT_ONLY_RE.test(content) && !AUTH_CALL_RE.test(before)) return true;
  if (/\b(?:auth|getServerSession|currentUser|getUser)\s*\(\s*\)\s*;/.test(before)) {
    return true;
  }
  if (
    /\b(?:const|let|var)\s+(?:session|user|currentUser|authUser)\s*=\s*(?:await\s+)?(?:auth|getServerSession|currentUser|getUser)\s*\(/i.test(
      before,
    ) &&
    !AUTH_FAILURE_CHECK_RE.test(before)
  ) {
    return true;
  }
  if (/\brequireAuth\s*\(\s*\)\s*;/.test(before) && !/\bawait\s+requireAuth\s*\(/.test(before)) {
    return true;
  }
  if (INVALID_CONTROL_RE.test(before) && !hasEnforcedAuthBefore(content, operationIndex)) {
    return true;
  }

  return false;
}

function hasLateAuth(content: string, operationIndex: number): boolean {
  const after = content.slice(operationIndex);

  return AUTH_CALL_RE.test(after) || AUTH_PROVIDER_ASSIGN_RE.test(after);
}

function hasUnresolvedWrapperOrHelper(content: string): boolean {
  return (
    /\b(?:protectedAction|authAction|withAuthAction|createSafeAction|safeAction|serverAction|zsa|zsaClient|actionClient)\b/i.test(
      content,
    ) ||
    /\b(?:service|helper|dal|DAL)\.\w+\s*\(/.test(content)
  );
}

function isResolvedSecureDal(content: string): boolean {
  return (
    RESOLVED_SECURE_HELPER_RE.test(content) ||
    /\b(?:update|create|delete|read|get)\w*(?:ForUser|ForCurrentUser|WithAuth|WithAuthorization|WithAccess|Scoped)\s*\(/.test(
      content,
    )
  );
}

function hasDirectClientScopedServiceMutation(content: string): boolean {
  return /\b(?:service|helper|dal|DAL)\.\w*(?:update|mutate|create|delete)\w*\s*\(\s*\{[\s\S]{0,220}\b(?:id|userId|orgId|organizationId|projectId|repoId|repositoryId|scanId|reportId|artifactId)\s*:\s*(?:formData\.get|input\.|params\.|args\.|payload\.)/i.test(
    content,
  );
}

function severityFor(content: string, operation: OperationSignal): NonNullable<AuditV2DetectionResult["severity"]> {
  if (
    TRUSTED_CLIENT_CLAIM_RE.test(content) ||
    /role|permission|admin|membership|billing|subscription|invoice|refund|apiKey|APIKey|secret|token|signed|impersonat|deleteProject|deleteRepository|triggerScan|exportReport|createJob/i.test(
      content,
    )
  ) {
    return "critical";
  }

  return operation.severity;
}

function confidenceFor(
  content: string,
  action: ActionSignal,
  operation: OperationSignal,
): AuditV2DetectionResult["confidence"] {
  if (
    operation.label.includes("unresolved") &&
    !isResolvedSecureDal(content) &&
    !hasDirectClientScopedServiceMutation(content)
  ) {
    return "low";
  }

  if (
    hasUnresolvedWrapperOrHelper(content) &&
    !isResolvedSecureDal(content) &&
    !/\bexport\s+async\s+function\b/.test(content)
  ) {
    return "low";
  }

  if (
    action.signal.includes("client") ||
    /export\s+(?:async\s+function|const)\s+\w+/.test(content) ||
    /FormData|formData|parsedInput|input|params/.test(content)
  ) {
    return "high";
  }

  return operation.label.includes("helper") ? "medium" : "high";
}

function surfaceTypeFor(action: ActionSignal): string {
  if (action.signal.includes("inline")) return "inline-server-action";
  if (action.signal.includes("client")) return "client-invoked-server-action";

  return "server-action";
}

function problemFor(operation: OperationSignal, confidence: AuditV2DetectionResult["confidence"]): string {
  if (confidence === "low") {
    return `The Server Action appears to perform ${operation.label}, but local analysis cannot prove the action wrapper or helper enforces authentication before the work.`;
  }

  return `The Server Action performs ${operation.label} without proving the caller is authenticated and authorized inside the action or a resolved secure wrapper before the work.`;
}

function formatEvidence(input: {
  file: ClassifiedFile;
  action: ActionSignal;
  operation: OperationSignal;
  severity: NonNullable<AuditV2DetectionResult["severity"]>;
  confidence: AuditV2DetectionResult["confidence"];
  problem: string;
  missingControl: string;
}): string {
  const evidence = [
    `${input.action.signal} exposes ${input.action.surface}`,
    `${input.operation.label} appears before an enforced action-level auth/authz guard`,
  ];

  return [
    `ruleId: ${RULE_ID}`,
    "title: Server Action performs sensitive work without action-level authorization",
    `surface: ${input.action.surface}`,
    `surfaceType: ${surfaceTypeFor(input.action)}`,
    `actionSignal: ${input.action.signal}`,
    `sensitiveOperation: ${input.operation.label}`,
    `missingControl: ${input.missingControl}`,
    `problem: ${input.problem}`,
    `evidence: ${evidence.join(" | ")}`,
    `severity: ${input.severity}`,
    `confidence: ${input.confidence}`,
    `file: ${normalizePath(input.file.path || input.file.fileName)}`,
    `line: ${input.operation.line}`,
    "recommendation: Authenticate and authorize inside the Server Action or a resolved secure action wrapper before reading or mutating private data. Derive identity from trusted cookies/session, not action parameters or hidden form fields.",
  ].join("; ");
}

function shouldSuppress(
  file: ClassifiedFile,
  action: ActionSignal,
  operation: OperationSignal,
): boolean {
  const content = file.content;

  if (isKnownSafePublicAction(content)) return true;
  if (operation.label === "provider call" && isProviderOnlyReadOnlyLlmAction(content)) {
    return true;
  }
  if (isLikelyServerOnlyTrustedHelper(content)) return true;
  if (isResolvedSecureDal(content) && hasEnforcedAuthBefore(content, operation.index)) {
    return true;
  }
  if (hasEnforcedAuthBefore(content, operation.index)) return true;

  if (
    SAFE_PUBLIC_DATA_RE.test(content) &&
    !/create|update|delete|upsert|billing|project|report|finding|token/i.test(
      operation.label,
    )
  ) {
    return true;
  }

  if (!action.surface || action.surface === "server action") return false;

  return false;
}

export const serverActionAuthV2Detector: AuditV2PatternDetector = {
  patternId: PATTERN_ID,

  detect(
    file: ClassifiedFile,
    projectFiles: ClassifiedFile[] = [file],
  ): AuditV2DetectionResult[] {
    if (file.content.trim().length === 0) return [];
    if (isSafeFile(file)) return [];
    if (!hasActionFileSignal(file) && !isClientReachable(file, projectFiles)) {
      return [];
    }

    const action = findActionSignal(file, projectFiles);
    if (!action) return [];

    const operation = findOperation(file.content);
    if (!operation) return [];

    if (shouldSuppress(file, action, operation)) return [];

    const invalidAuth = hasIgnoredOrInvalidAuth(file.content, operation.index);
    const lateAuth = hasLateAuth(file.content, operation.index);
    const confidence = confidenceFor(file.content, action, operation);
    const severity =
      confidence === "low" ? "info" : severityFor(file.content, operation);
    const missingControl =
      lateAuth || invalidAuth
        ? "enforced server-side authentication and authorization before operation"
        : "server-side authentication and authorization before operation";
    const problem = problemFor(operation, confidence);

    return [
      {
        status: "found",
        patternId: PATTERN_ID,
        severity,
        line: operation.line,
        confidence,
        evidence: formatEvidence({
          file,
          action,
          operation,
          severity,
          confidence,
          problem,
          missingControl,
        }),
      },
    ];
  },
};
