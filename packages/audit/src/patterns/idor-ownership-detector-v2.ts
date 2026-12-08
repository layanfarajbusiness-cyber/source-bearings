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
import { createAstProjectFromFiles, getSourceFile } from "../ast/ast-project";
import { FileRole, type ClassifiedFile } from "../types/file-role";
import type { AuditV2DeepAnalysisContext } from "../deep-analysis/deep-analysis-context";
import {
  buildSecurityContext,
  hasSensitiveData,
  hasSink,
} from "../security-context/security-context";
import {
  hasRiskyResolvedObjectLookupHelper,
  resolveCalledHelperContexts,
} from "../security-context/helper-context";
import type {
  AuditV2DetectionResult,
  AuditV2PatternDetector,
} from "./detector-contract";
const UNVERIFIED_TEXT = "unverified";
const VERIFIED_TEXT = "verified";
const THRESHOLD_140 = 140;
const THRESHOLD_240 = 240;
const THRESHOLD_260 = 260;
const THRESHOLD_700 = 700;
const THRESHOLD_1200 = 1200;
const THRESHOLD_1600 = 1600;

const IDOR_OWNERSHIP_DETECTOR_25_THRESHOLD = 25;
const OBJECT_LOOKUP = "object lookup";
const AST_OWNERSHIP_EVIDENCE = "AST/ownership evidence:";
const DIRECT_SERVICE_FUNCTION_OBJECT = "direct_service_function_object_lookup";
const ROUTE_TO_SERVICE_OBJECT = "route_to_service_object_lookup";
const HELPER_OBJECT_LOOKUP_WITHOUT = "helper_object_lookup_without_ownership_scope";
const P06_EXTERNAL_RULE_ID = "SEC-AUTH-IDOR-OWNERSHIP-001";

const DB_LOOKUP_RE =
  /\.(findUnique|findFirst|update|updateMany|delete|deleteMany|findMany|update|updateMany|delete|deleteMany|upsert)\s*\(|\.eq\s*\(\s*["'`](id|memberId|documentId|projectId|recordId|resourceId)["'`]/gi;

const OWNERSHIP_SCOPE_RE =
  /\b(userId|user_id|ownerId|owner_id|tenantId|tenant_id|organizationId|organization_id|organisationId|organisation_id|orgId|org_id|workspaceId|workspace_id|projectId|project_id|accountId|account_id|createdBy|created_by|customerId|customer_id)\b/i;

const REQUEST_CONTROLLED_ID_RE =
  /(\b(params|body|req|request|input|args|parsed|ctx|context)\s*\.\s*(params\s*\.)?[a-zA-Z0-9_]*id\b)|(\.eq\s*\(\s*["'`](id|memberId|documentId|projectId|recordId|resourceId)["'`]\s*,\s*(params|body|req|request|input|args|parsed|ctx|context)\.)|(\b(id|memberId|documentId|projectId|recordId|resourceId)\s*:\s*(params|body|req|request|input|args|parsed|ctx|context)\.)/i;

const SAFE_SELF_LOOKUP_RE =
  /\b(id|userId)\s*:\s*(session\.user\.id|user\.id|currentUser\.id|authUser\.id)\b/i;

function isRelevantRole(file: ClassifiedFile): boolean {
  return (
    file.roles.includes(FileRole.API_ROUTE) ||
    file.roles.includes(FileRole.SERVER_ACTION) ||
    file.roles.includes(FileRole.SERVICE)
  );
}

function isExplicitlyGuardedE2ERoute(file: ClassifiedFile): boolean {
  const normalizedPath = file.path.replace(/\\/g, "/").toLowerCase();

  return (
    normalizedPath.includes("/api/e2e/") &&
    /\bassertE2EWorkspace\s*\(\s*workspace\s*\)/.test(file.content)
  );
}

function hasTrustedOwnershipScopeInSameLookupWindow(window: string): boolean {
  return (
    /\b(projectId|programId|workspaceId|tenantId|organizationId|orgId|accountId)\s*:\s*(workspace\.id|programId|ctx\.workspace\.id|context\.workspace\.id|organization\.id|org\.id|account\.id)\b/.test(
      window,
    ) ||
    /\.eq\s*\(\s*["'`](projectId|programId|workspaceId|tenantId|organizationId|orgId|accountId)["'`]\s*,\s*(workspace\.id|programId|ctx\.workspace\.id|context\.workspace\.id|organization\.id|org\.id|account\.id)\s*\)/.test(
      window,
    )
  );
}

function hasPostLookupOwnershipGuard(
  content: string,
  lookupIndex: number,
): boolean {
  const around = content.slice(
    Math.max(0, lookupIndex - THRESHOLD_260),
    Math.min(content.length, lookupIndex + THRESHOLD_1200),
  );

  const assignmentMatch =
    /\bconst\s+([A-Za-z0-9_$]+)\s*=\s*await\s+prisma\.[A-Za-z0-9_$]+\.(?:findUnique|findFirst)\s*\(/.exec(
      around,
    );
  if (!assignmentMatch || !assignmentMatch[1]) return false;

  const variableName = assignmentMatch[1];

  const guardPattern = new RegExp(
    String.raw`if\s*\(\s*!\s*${variableName}\s*\|\|\s*${variableName}\.(projectId|programId|workspaceId|tenantId|organizationId|orgId|accountId)\s*!==\s*(workspace\.id|programId|ctx\.workspace\.id|context\.workspace\.id|organization\.id|org\.id|account\.id)\s*\)`,
  );

  return (
    guardPattern.test(around) &&
    /\bthrow\s+new\s+(?:DubApiError|Error)\s*\(/.test(around)
  );
}

function hasPriorOwnedLookupForSameRequestId(
  content: string,
  line: number,
): boolean {
  const lines = content.split(/\r?\n/);

  const riskWindow = lines
    .slice(Math.max(0, line - IDOR_OWNERSHIP_DETECTOR_25_THRESHOLD), Math.min(lines.length, line + IDOR_OWNERSHIP_DETECTOR_25_THRESHOLD))
    .join("\n");

  const requestIdMatch =
    /\bid\s*:\s*(params\.[A-Za-z0-9_$]*id)\b/i.exec(riskWindow) ||
    /\.eq\s*\(\s*["'`]id["'`]\s*,\s*(params\.[A-Za-z0-9_$]*id)\b/i.exec(
      riskWindow,
    );

  const requestId = requestIdMatch?.[1];

  if (!requestId) {
    return false;
  }

  const before = lines.slice(0, Math.max(0, line - 1)).join("\n");
  const escapedRequestId = requestId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  const hasPriorOwnedLookup =
    /\bprisma\.[A-Za-z0-9_$]+\.(?:findFirst|findUnique)\s*\(/i.test(before) &&
    new RegExp(String.raw`\bid\s*:\s*${escapedRequestId}\b`, "i").test(
      before,
    ) &&
    /\b(projectId|programId|workspaceId|tenantId|organizationId|orgId|accountId)\s*:\s*(workspace\.id|programId|ctx\.workspace\.id|context\.workspace\.id|organization\.id|org\.id|account\.id)\b/i.test(
      before,
    );

  return hasPriorOwnedLookup;
}

function hasPriorOwnershipGuardHelperForSameRequestId(
  content: string,
  line: number,
): boolean {
  const lines = content.split(/\r?\n/);

  const riskWindow = lines
    .slice(Math.max(0, line - IDOR_OWNERSHIP_DETECTOR_25_THRESHOLD), Math.min(lines.length, line + IDOR_OWNERSHIP_DETECTOR_25_THRESHOLD))
    .join("\n");

  const requestIdMatch =
    /\bid\s*:\s*(params\.[A-Za-z0-9_$]*id)\b/i.exec(riskWindow) ||
    /\.eq\s*\(\s*["'`]id["'`]\s*,\s*(params\.[A-Za-z0-9_$]*id)\b/i.exec(
      riskWindow,
    );

  const requestId = requestIdMatch?.[1];

  if (!requestId) {
    return false;
  }

  const before = lines.slice(0, Math.max(0, line - 1)).join("\n");
  const escapedRequestId = requestId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  const guardMatch = new RegExp(
    String.raw`if\s*\(\s*!\s*\(?\s*await\s+([A-Za-z_$][\w$]*)\s*\(\s*${escapedRequestId}\s*\)\s*\)?\s*\)\s*\{[\s\S]{0,260}\b(?:return|throw)\b`,
    "i",
  ).exec(before);

  const helperName = guardMatch?.[1];

  if (!helperName) {
    return false;
  }

  const helperStartMatch = new RegExp(
    String.raw`async\s+function\s+${helperName}\s*\(\s*([A-Za-z_$][\w$]*)\s*:[^)]*\)\s*\{`,
    "i",
  ).exec(content);
  const parameterName = helperStartMatch?.[1];
  const helperBody =
    helperStartMatch?.index === undefined
      ? ""
      : content.slice(helperStartMatch.index, helperStartMatch.index + THRESHOLD_1600);

  if (!parameterName) {
    return false;
  }

  const escapedParameter = parameterName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  return (
    /\b(?:db|prisma)\.[A-Za-z0-9_$]+\.(?:count|findFirst|findUnique)\s*\(/i.test(
      helperBody,
    ) &&
    new RegExp(String.raw`\bid\s*:\s*${escapedParameter}\b`, "i").test(
      helperBody,
    ) &&
    /\b(userId|user_id|ownerId|owner_id|authorId|author_id|tenantId|tenant_id|organizationId|organization_id|orgId|org_id|workspaceId|workspace_id|projectId|project_id)\s*:\s*(session\??\.user\??\.id|user\.id|currentUser\.id|authUser\.id|workspace\.id|organization\.id|org\.id|account\.id)/i.test(
      helperBody,
    )
  );
}

function isNonDatabaseStorageOperation(window: string): boolean {
  return /\bstorage\.(delete|upload|getSignedUploadUrl)\s*\(/.test(window);
}

function lineNumberForIndex(content: string, index: number): number {
  return content.slice(0, index).split(/\r?\n/).length;
}

function getWindow(content: string, index: number): string {
  return content.slice(index, Math.min(content.length, index + THRESHOLD_700));
}

const OWNERSHIP_FIELD_RE =
  /\b(userId|user_id|ownerId|owner_id|tenantId|tenant_id|organizationId|organization_id|organisationId|organisation_id|orgId|org_id|workspaceId|workspace_id|projectId|project_id|accountId|account_id|createdBy|created_by|customerId|customer_id)\b/i;

const LOOKUP_ID_FIELD_RE = /\b(id|memberId|documentId|recordId|resourceId)\b/i;

function hasAdditionalOwnershipPredicate(window: string): boolean {
  // programId is commonly derived from a previously resolved server-side
  // program context and used as Prisma object-literal shorthand.
  //
  // Do not generalize this to projectId or other ID names because those are
  // frequently populated directly from request params.
  if (/\bprogramId\s*,/.test(window)) {
    return true;
  }

  if (
    /(?:\{|,)\s*(?:userId|user_id|ownerId|owner_id|tenantId|tenant_id|organizationId|organization_id|orgId|org_id|workspaceId|workspace_id|accountId|account_id|createdBy|created_by)\s*(?:,|\})/i.test(
      window,
    )
  ) {
    return true;
  }

  const objectFieldMatches = [
    ...window.matchAll(/\b([A-Za-z0-9_$]+)\s*:\s*([A-Za-z0-9_$.]+)/g),
  ];

  for (const match of objectFieldMatches) {
    const field = match[1] ?? "";
    const value = match[2] ?? "";

    if (!OWNERSHIP_FIELD_RE.test(field)) continue;

    // Do not treat the primary lookup id itself as ownership scope.
    // Example: where: { id: projectId } is still an unscoped lookup.
    if (LOOKUP_ID_FIELD_RE.test(field)) continue;

    // If the ownership field itself comes from request params/body, it is not trusted.
    if (
      /^(params|body|req|request|parsed|ctx\.params|context\.params)\b/i.test(
        value,
      )
    ) {
      continue;
    }

    return true;
  }

  const eqMatches = [
    ...window.matchAll(
      /\.eq\s*\(\s*["'`]([^"'`]+)["'`]\s*,\s*([A-Za-z0-9_$.]+)/g,
    ),
  ];

  for (const match of eqMatches) {
    const field = match[1] ?? "";
    const value = match[2] ?? "";

    if (!OWNERSHIP_FIELD_RE.test(field)) continue;
    if (LOOKUP_ID_FIELD_RE.test(field)) continue;

    if (
      /^(params|body|req|request|parsed|ctx\.params|context\.params)\b/i.test(
        value,
      )
    ) {
      continue;
    }

    return true;
  }

  return false;
}

function hasOwnershipScope(window: string): boolean {
  const trustedOwnershipValue =
    /\b(userId|user_id|ownerId|owner_id|tenantId|tenant_id|organizationId|organization_id|organisationId|organisation_id|orgId|org_id|workspaceId|workspace_id|projectId|project_id|accountId|account_id|createdBy|created_by|customerId|customer_id)\s*:\s*(session\.user\.id|user\.id|currentUser\.id|authUser\.id|workspace\.id|ctx\.workspace\.id|context\.workspace\.id|organization\.id|org\.id|account\.id)\b/i.test(
      window,
    ) ||
    /\.eq\s*\(\s*["'`](userId|user_id|ownerId|owner_id|tenantId|tenant_id|organizationId|organization_id|organisationId|organisation_id|orgId|org_id|workspaceId|workspace_id|projectId|project_id|accountId|account_id|createdBy|created_by|customerId|customer_id)["'`]\s*,\s*(session\.user\.id|user\.id|currentUser\.id|authUser\.id|workspace\.id|ctx\.workspace\.id|context\.workspace\.id|organization\.id|org\.id|account\.id)\s*\)/i.test(
      window,
    );

  if (trustedOwnershipValue) return true;

  const requestControlledOwnershipValue =
    /\b(userId|user_id|ownerId|owner_id|tenantId|tenant_id|organizationId|organization_id|organisationId|organisation_id|orgId|org_id|workspaceId|workspace_id|projectId|project_id|accountId|account_id|createdBy|created_by|customerId|customer_id)\s*:\s*(params|body|req|request|parsed|ctx\.params|context\.params)\b/i.test(
      window,
    ) ||
    /\.eq\s*\(\s*["'`](userId|user_id|ownerId|owner_id|tenantId|tenant_id|organizationId|organization_id|organisationId|organisation_id|orgId|org_id|workspaceId|workspace_id|projectId|project_id|accountId|account_id|createdBy|created_by|customerId|customer_id)["'`]\s*,\s*(params|body|req|request|parsed|ctx\.params|context\.params)\b/i.test(
      window,
    );

  if (requestControlledOwnershipValue) return false;

  return hasAdditionalOwnershipPredicate(window);
}

function hasRequestControlledId(window: string): boolean {
  return REQUEST_CONTROLLED_ID_RE.test(window);
}

function escapeP06Regex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasRequestControlledIdInLookupContext(
  content: string,
  lookupIndex: number,
): boolean {
  const before = content.slice(Math.max(0, lookupIndex - THRESHOLD_1600), lookupIndex);

  const lookupWindow = content.slice(
    lookupIndex,
    Math.min(content.length, lookupIndex + THRESHOLD_700),
  );

  if (hasRequestControlledId(lookupWindow)) {
    return true;
  }

  // Local alias:
  // const recordId = params.id;
  // db.record.findUnique({ where: { id: recordId } });
  for (const match of before.matchAll(
    /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:params|ctx\.params|context\.params|body|req\.body|requestBody|input|args|parsed)\.(?:id|[A-Za-z_$][\w$]*id)\b/gi,
  )) {
    const alias = match[1];

    if (
      alias &&
      new RegExp(String.raw`\b${escapeP06Regex(alias)}\b`).test(lookupWindow)
    ) {
      return true;
    }
  }

  // Destructured request ID:
  // const { documentId } = params;
  // const { documentId: id } = params;
  for (const match of before.matchAll(
    /\b(?:const|let|var)\s*\{([^}]+)\}\s*=\s*(?:params|ctx\.params|context\.params|body|req\.body|requestBody|input|args|parsed)\b/gi,
  )) {
    const entries = match[1] ?? "";

    for (const entry of entries.split(",")) {
      const normalized = entry.trim();

      const aliased = normalized.match(
        /^((?:id|[A-Za-z_$][\w$]*id))\s*:\s*([A-Za-z_$][\w$]*)$/i,
      );

      const direct = normalized.match(/^((?:id|[A-Za-z_$][\w$]*id))$/i);

      const localName = aliased?.[2] ?? direct?.[1];

      if (
        localName &&
        new RegExp(String.raw`\b${escapeP06Regex(localName)}\b`).test(
          lookupWindow,
        )
      ) {
        return true;
      }
    }
  }

  // URL or form aliases:
  // const recordId = searchParams.get("recordId");
  // const recordId = formData.get("recordId");
  for (const match of before.matchAll(
    /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:searchParams|formData)\.get\s*\(\s*["'`][A-Za-z0-9_$-]*id["'`]\s*\)/gi,
  )) {
    const alias = match[1];

    if (
      alias &&
      new RegExp(String.raw`\b${escapeP06Regex(alias)}\b`).test(lookupWindow)
    ) {
      return true;
    }
  }

  return false;
}

function isSafeSelfLookup(window: string): boolean {
  return SAFE_SELF_LOOKUP_RE.test(window);
}

function buildOwnershipContextEvidence(
  file: ClassifiedFile,
  baseEvidence: string,
  deepContext?: AuditV2DeepAnalysisContext,
): string {
  const context = buildSecurityContext(file, deepContext);
  const lines: string[] = [baseEvidence];

  if (context.ownership.usesRequestControlledId) {
    lines.push("Ownership context: request-controlled object ID was detected.");
  }

  if (context.ownership.hasOwnershipScope) {
    lines.push(
      `Ownership scope detected: ${context.ownership.ownershipKinds.join(", ")}.`,
    );
  } else {
    lines.push("Ownership scope detected: none before the object access.");
  }

  if (context.ownership.riskyObjectAccess) {
    lines.push(
      `Ownership risk lines: ${context.ownership.riskLines.join(", ")}.`,
    );
  }

  const sensitiveKinds = context.dataSensitivity.kinds;

  if (sensitiveKinds.length > 0) {
    lines.push(`Sensitive data detected: ${sensitiveKinds.join(", ")}.`);
  } else {
    lines.push("Sensitive data detected: none explicit from path/content.");
  }

  const sinks: string[] = [];
  if (hasSink(context, "object_lookup")) sinks.push(OBJECT_LOOKUP);
  if (hasSink(context, "database_read")) sinks.push("database read");
  if (hasSink(context, "database_write")) sinks.push("database write");

  if (sinks.length > 0) {
    lines.push(`Sensitive operation detected: ${sinks.join(", ")}.`);
  }

  if (
    hasSensitiveData(context, "billing") ||
    hasSensitiveData(context, "invoices") ||
    hasSensitiveData(context, "projects") ||
    hasSensitiveData(context, "tenant")
  ) {
    lines.push(
      "Impact: this may expose or modify another user's, tenant's, or organization's record.",
    );
  }

  return lines.join("\\n");
}

function hasRequestControlledIdPassedToHelper(content: string): boolean {
  return /\b(get[A-Za-z0-9_$]*ById|find[A-Za-z0-9_$]*ById|load[A-Za-z0-9_$]*ById|fetch[A-Za-z0-9_$]*ById)\s*\(\s*(params|body|req|request|input|args|parsed|ctx|context)(?:\.params)?\.[A-Za-z0-9_$]*id\b/i.test(
    content,
  );
}

function findObjectLookupHelperRiskLine(content: string): number {
  const lines = content.split(/\r?\n/);

  const index = lines.findIndex((line) =>
    /\b(get[A-Za-z0-9_$]*ById|find[A-Za-z0-9_$]*ById|load[A-Za-z0-9_$]*ById|fetch[A-Za-z0-9_$]*ById)\s*\(/i.test(
      line,
    ),
  );

  return index >= 0 ? index + 1 : 1;
}

function buildObjectLookupHelperContextEvidence(
  file: ClassifiedFile,
  deepContext?: AuditV2DeepAnalysisContext,
): string {
  const helpers = resolveCalledHelperContexts(file, deepContext).filter(
    (helper) => helper.kind === "object_lookup",
  );

  const riskyHelpers = helpers.filter((helper) => helper.strength === "risky");

  const helperLines = riskyHelpers.map((helper) => {
    const source = helper.sourceFilePath ? ` (${helper.sourceFilePath})` : "";
    const evidence =
      helper.evidence.length > 0
        ? ` Helper evidence: ${helper.evidence.join(" | ")}`
        : "";

    return `Helper: ${helper.helperName}${source}.${evidence}`;
  });

  return [
    "AST/helper-context ownership evidence:",
    "Route passes a request-controlled object ID into an imported object lookup helper.",
    "Object lookup helper context: risky imported object lookup helper was resolved.",
    ...helperLines,
    "Reason: Authentication alone does not prove ownership of the requested record. The helper lookup must also be scoped by user, owner, tenant, organization, account, or workspace.",
    "Risk type: helper_object_lookup_without_ownership_scope",
  ].join("\n");
}

function getP06FunctionLikeName(node: Node): string | null {
  if (Node.isFunctionDeclaration(node) || Node.isMethodDeclaration(node)) {
    return node.getName() ?? null;
  }

  if (Node.isFunctionExpression(node) || Node.isArrowFunction(node)) {
    const parent = node.getParent();

    if (parent && Node.isVariableDeclaration(parent)) {
      return parent.getName();
    }
  }

  return null;
}

function getP06FunctionLikeParameters(node: Node): string[] {
  if (
    Node.isFunctionDeclaration(node) ||
    Node.isFunctionExpression(node) ||
    Node.isArrowFunction(node) ||
    Node.isMethodDeclaration(node)
  ) {
    return node.getParameters().map((parameter) => parameter.getName());
  }

  return [];
}

function callArgumentIsRequestControlled(
  call: CallExpression,
  argumentIndex: number,
): boolean {
  const argument = call.getArguments()[argumentIndex];

  if (!argument) {
    return false;
  }

  const text = argument.getText();

  return (
    /\b(?:params|ctx\.params|context\.params)\.[A-Za-z0-9_$]*id\b/i.test(
      text,
    ) ||
    /\b(?:body|req\.body|requestBody|input|args|parsed)\.[A-Za-z0-9_$]*id\b/i.test(
      text,
    ) ||
    /\bsearchParams\.get\s*\(\s*["'`][A-Za-z0-9_$-]*id["'`]\s*\)/i.test(text) ||
    /\bformData\.get\s*\(\s*["'`][A-Za-z0-9_$-]*id["'`]\s*\)/i.test(text) ||
    callUsesRequestControlledIdentifierAlias(call)
  );
}

function objectAccessUsesParameter(
  call: CallExpression,
  parameterName: string,
): boolean {
  const escaped = parameterName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  const text = call.getText();

  return (
    new RegExp(
      String.raw`\b(?:id|[A-Za-z0-9_$]*Id|[A-Za-z0-9_$]*_id)\s*:\s*${escaped}\b`,
      "i",
    ).test(text) ||
    new RegExp(
      String.raw`\.eq\s*\(\s*["'\`](?:id|[A-Za-z0-9_$]*Id|[A-Za-z0-9_$]*_id)["'\`]\s*,\s*${escaped}\b`,
      "i",
    ).test(text)
  );
}

function findSameFileObjectLookupHelperFlow(
  file: ClassifiedFile,
  deepContext?: AuditV2DeepAnalysisContext,
): {
  helperName: string;
  helperLine: number;
  callLine: number;
  parameterName: string;
  objectAccessText: string;
} | null {
  const sourceFile = getP06SourceFile(file, deepContext);

  if (!sourceFile) {
    return null;
  }

  const functionLikes = sourceFile
    .getDescendants()
    .filter(
      (node) =>
        Node.isFunctionDeclaration(node) ||
        Node.isFunctionExpression(node) ||
        Node.isArrowFunction(node) ||
        Node.isMethodDeclaration(node),
    );

  for (const functionLike of functionLikes) {
    const helperName = getP06FunctionLikeName(functionLike);

    if (!helperName) {
      continue;
    }

    const parameters = getP06FunctionLikeParameters(functionLike);

    if (parameters.length === 0) {
      continue;
    }

    const objectAccessCalls = functionLike
      .getDescendantsOfKind(SyntaxKind.CallExpression)
      .filter(isP06ObjectAccessCall);

    if (objectAccessCalls.length === 0) {
      continue;
    }

    const callerCalls = sourceFile
      .getDescendantsOfKind(SyntaxKind.CallExpression)
      .filter(
        (call) =>
          call.getExpression().getText() === helperName &&
          !functionLike.containsRange(call.getStart(), call.getEnd()),
      );

    for (const callerCall of callerCalls) {
      for (
        let argumentIndex = 0;
        argumentIndex < parameters.length;
        argumentIndex += 1
      ) {
        if (!callArgumentIsRequestControlled(callerCall, argumentIndex)) {
          continue;
        }

        const parameterName = parameters[argumentIndex];

        if (!parameterName) {
          continue;
        }

        const riskyObjectAccess = objectAccessCalls.find(
          (objectAccessCall) =>
            objectAccessUsesParameter(objectAccessCall, parameterName) &&
            !callContainsTrustedOwnershipScope(objectAccessCall),
        );

        if (!riskyObjectAccess) {
          continue;
        }

        return {
          helperName,
          helperLine: riskyObjectAccess.getStartLineNumber(),
          callLine: callerCall.getStartLineNumber(),
          parameterName,
          objectAccessText: riskyObjectAccess.getText(),
        };
      }
    }
  }

  return null;
}

function escapeP06FlowRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function extractP06FunctionBody(
  content: string,
  functionName: string,
): {
  parameters: string[];
  body: string;
  declarationStart: number;
  bodyEnd: number;
} | null {
  const escapedName = escapeP06FlowRegex(functionName);

  const declarationPatterns = [
    new RegExp(
      String.raw`\b(?:async\s+)?function\s+${escapedName}\s*\(([\s\S]*?)\)\s*\{`,
    ),
    new RegExp(
      String.raw`\b(?:const|let|var)\s+${escapedName}\s*=\s*(?:async\s*)?$begin:math:text$\(\[\\s\\S\]\*\?\)$end:math:text$\s*=>\s*\{`,
    ),
  ];

  for (const pattern of declarationPatterns) {
    const match = pattern.exec(content);

    if (!match || typeof match.index !== "number") {
      continue;
    }

    const openBraceIndex = content.indexOf(
      "{",
      match.index + match[0].length - 1,
    );

    if (openBraceIndex < 0) {
      continue;
    }

    let depth = 0;

    for (let index = openBraceIndex; index < content.length; index += 1) {
      const char = content[index];

      if (char === "{") {
        depth += 1;
      } else if (char === "}") {
        depth -= 1;

        if (depth === 0) {
          const parameters = (match[1] ?? "")
            .split(",")
            .map((parameter) =>
              parameter.trim().replace(/\?.*$/, "").replace(/:.*/, "").trim(),
            )
            .filter(Boolean);

          return {
            parameters,
            body: content.slice(openBraceIndex + 1, index),
            declarationStart: match.index,
            bodyEnd: index + 1,
          };
        }
      }
    }
  }

  return null;
}

function collectTrustedSameFileOwnershipAliases(content: string): Set<string> {
  const aliases = new Set<string>();

  for (const match of content.matchAll(
    /\b(?:const|let|var)\s*\{([^}]+)\}\s*=\s*(?:auth|getAuth|requireAuth|getServerSession|getSession|currentUser)\s*\([^)]*\)/gi,
  )) {
    const entries = match[1] ?? "";

    for (const entry of entries.split(",")) {
      const normalized = entry.trim();

      const aliased = normalized.match(
        /^([A-Za-z_$][\w$]*)\s*:\s*([A-Za-z_$][\w$]*)$/,
      );

      const sourceName = aliased?.[1] ?? normalized;
      const localName = aliased?.[2] ?? normalized;

      if (
        /^(?:userId|user_id|ownerId|owner_id|tenantId|tenant_id|organizationId|organization_id|orgId|org_id|workspaceId|workspace_id|accountId|account_id|projectId|project_id|programId|program_id|createdBy|created_by|customerId|customer_id)$/i.test(
          sourceName,
        )
      ) {
        aliases.add(localName);
      }
    }
  }

  for (const match of content.matchAll(
    /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:session\.user|user|currentUser|authUser|workspace|ctx\.workspace|context\.workspace|organization|org|account|tenant|serverContext)\.[A-Za-z0-9_$]+\b/gi,
  )) {
    if (match[1]) {
      aliases.add(match[1]);
    }
  }

  return aliases;
}

function isTrustedSameFileOwnershipArgument(
  argumentText: string,
  trustedAliases: Set<string>,
): boolean {
  const normalized = argumentText.trim();

  return (
    trustedAliases.has(normalized) ||
    /^(?:session\.user|user|currentUser|authUser|workspace|ctx\.workspace|context\.workspace|organization|org|account|tenant|serverContext)\.[A-Za-z0-9_$]+$/i.test(
      normalized,
    )
  );
}

function helperParameterScopesOwnership(
  helperBody: string,
  parameterName: string,
): boolean {
  const escapedParameter = escapeP06FlowRegex(parameterName);

  const ownershipField = String.raw`(?:userId|user_id|ownerId|owner_id|tenantId|tenant_id|organizationId|organization_id|orgId|org_id|workspaceId|workspace_id|accountId|account_id|projectId|project_id|programId|program_id|createdBy|created_by|customerId|customer_id)`;

  const explicitProperty = new RegExp(
    String.raw`\b${ownershipField}\s*:\s*${escapedParameter}\b`,
    "i",
  );

  const shorthandProperty = new RegExp(
    String.raw`(?:\{|,)\s*${escapedParameter}\s*(?:,|\})`,
    "i",
  );

  const supabaseFilter = new RegExp(
    String.raw`\.eq\s*\(\s*["'\x60]${ownershipField}["'\x60]\s*,\s*${escapedParameter}\b`,
    "i",
  );

  return (
    explicitProperty.test(helperBody) ||
    shorthandProperty.test(helperBody) ||
    supabaseFilter.test(helperBody)
  );
}

function hasTrustedSameFileOwnershipFlow(
  file: ClassifiedFile,
  flow: {
    helperName: string;
    parameterName: string;
    objectAccessText: string;
  },
): boolean {
  const helper = extractP06FunctionBody(file.content, flow.helperName);

  if (!helper) {
    return false;
  }

  const trustedAliases = collectTrustedSameFileOwnershipAliases(file.content);

  if (trustedAliases.size === 0) {
    return false;
  }

  const escapedHelperName = escapeP06FlowRegex(flow.helperName);

  const callPattern = new RegExp(
    String.raw`\b${escapedHelperName}\s*\(([\s\S]*?)\)`,
    "g",
  );

  for (const match of file.content.matchAll(callPattern)) {
    const callStart = match.index ?? 0;

    if (callStart >= helper.declarationStart && callStart <= helper.bodyEnd) {
      continue;
    }

    const argumentsList = (match[1] ?? "")
      .split(",")
      .map((argument) => argument.trim());

    for (
      let argumentIndex = 0;
      argumentIndex < argumentsList.length;
      argumentIndex += 1
    ) {
      const argumentText = argumentsList[argumentIndex];

      if (!isTrustedSameFileOwnershipArgument(argumentText, trustedAliases)) {
        continue;
      }

      const helperParameter = helper.parameters[argumentIndex];

      if (!helperParameter) {
        continue;
      }

      if (helperParameterScopesOwnership(helper.body, helperParameter)) {
        return true;
      }
    }
  }

  return false;
}

function detectSameFileObjectLookupHelperFlow(
  file: ClassifiedFile,
  deepContext?: AuditV2DeepAnalysisContext,
): AuditV2DetectionResult[] {
  if (!file.roles.includes(FileRole.API_ROUTE)) {
    return [];
  }

  const flow = findSameFileObjectLookupHelperFlow(file, deepContext);

  if (!flow) {
    return [];
  }
  if (flow && hasTrustedSameFileOwnershipFlow(file, flow)) {
    return [];
  }

  return [
    {
      status: "found",
      patternId: "P06-V2",
      line: flow.callLine,
      confidence: "high",
      evidence: [
        "AST/same-file helper ownership evidence:",
        `Route passes a request-controlled object ID into local helper ${flow.helperName}.`,
        `Helper parameter receiving request ID: ${flow.parameterName}.`,
        `Helper object-access line: ${flow.helperLine}.`,
        `Object access: ${flow.objectAccessText
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, THRESHOLD_240)}`,
        "Reason: The request-controlled identifier reaches a database object lookup without a trusted user, owner, tenant, organization, account, or workspace scope.",
        "Risk type: same_file_helper_object_lookup_without_ownership_scope",
      ].join("\n"),
    },
  ];
}

function detectObjectLookupHelperContext(
  file: ClassifiedFile,
  deepContext?: AuditV2DeepAnalysisContext,
): AuditV2DetectionResult[] {
  if (!deepContext) return [];
  if (!file.roles.includes(FileRole.API_ROUTE)) return [];
  if (!hasRequestControlledIdPassedToHelper(file.content)) return [];
  if (!hasRiskyResolvedObjectLookupHelper(file, deepContext)) return [];

  return [
    {
      status: "found",
      patternId: "P06-V2",
      line: findObjectLookupHelperRiskLine(file.content),
      confidence: "medium",
      evidence: buildObjectLookupHelperContextEvidence(file, deepContext),
    },
  ];
}

function detectDirectLookup(
  file: ClassifiedFile,
  deepContext?: AuditV2DeepAnalysisContext,
): AuditV2DetectionResult[] {
  const findings: AuditV2DetectionResult[] = [];

  for (const match of file.content.matchAll(DB_LOOKUP_RE)) {
    const index = match.index ?? 0;
    const window = getWindow(file.content, index);

    if (isNonDatabaseStorageOperation(window)) continue;
    if (hasPriorOwnedLookupForSameRequestId(file.content, index)) continue;
    const expandedWindow = file.content.slice(
      Math.max(0, index - THRESHOLD_140),
      Math.min(file.content.length, index + THRESHOLD_700),
    );

    if (isSafeSelfLookup(window)) continue;
    if (isNonDatabaseStorageOperation(expandedWindow)) continue;
    if (!hasRequestControlledIdInLookupContext(file.content, index)) {
      continue;
    }
    if (hasOwnershipScope(window)) continue;
    if (hasTrustedOwnershipScopeInSameLookupWindow(window)) continue;
    if (hasPriorOwnedLookupForSameRequestId(file.content, index)) continue;
    if (hasPostLookupOwnershipGuard(file.content, index)) continue;

    findings.push({
      status: "found",
      patternId: "P06-V2",
      line: lineNumberForIndex(file.content, index),
      confidence: "high",
      evidence: buildOwnershipContextEvidence(
        file,
        [
          AST_OWNERSHIP_EVIDENCE,
          `Risk line ${lineNumberForIndex(file.content, index)}: ${window.replace(/\s+/g, " ").trim().slice(0, THRESHOLD_240)}`,
          "Reason: Database object lookup uses a request-controlled object ID without a visible user, owner, tenant, organization, account, or workspace condition.",
          "Risk type: direct_object_lookup",
        ].join("\n"),
        deepContext,
      ),
    });
  }

  return findings;
}

function routePassesRequestIdToService(file: ClassifiedFile): boolean {
  return (
    file.roles.includes(FileRole.API_ROUTE) &&
    /\b(params|body|req|request|input|args|parsed|ctx|context)\s*!?\s*\.\s*(params\s*!?\s*\.\s*)?[a-zA-Z0-9_]*id\b/i.test(
      file.content,
    )
  );
}

function normalizeImportPath(path: string): string {
  return path.replace(/\\/g, "/").replace(/\.(ts|tsx|js|jsx)$/, "");
}

function routeImportsServiceFile(
  routeFile: ClassifiedFile,
  serviceFile: ClassifiedFile,
): boolean {
  const servicePath = normalizeImportPath(serviceFile.path);
  const serviceBase = servicePath.split("/").pop();

  if (!serviceBase) return false;

  const importSources = [
    ...routeFile.content.matchAll(/import\s+[\s\S]*?from\s+["']([^"']+)["']/g),
  ]
    .map((match) => match[1])
    .filter(Boolean);

  return importSources.some((source) => {
    const normalizedSource = normalizeImportPath(String(source));

    return (
      normalizedSource.endsWith(`/services/${serviceBase}`) ||
      normalizedSource.endsWith(`/service/${serviceBase}`) ||
      normalizedSource.endsWith(`/lib/services/${serviceBase}`) ||
      normalizedSource.endsWith(`/lib/service/${serviceBase}`) ||
      normalizedSource.endsWith(serviceBase)
    );
  });
}

function getExportedFunctionNames(content: string): string[] {
  const names = new Set<string>();

  for (const match of content.matchAll(
    /export\s+(?:async\s+)?function\s+([A-Za-z0-9_$]+)\s*\(/g,
  )) {
    if (match[1]) names.add(match[1]);
  }

  for (const match of content.matchAll(
    /export\s+const\s+([A-Za-z0-9_$]+)\s*=\s*(?:async\s*)?\(/g,
  )) {
    if (match[1]) names.add(match[1]);
  }

  return [...names];
}

function routeCallsServiceFunction(
  routeFile: ClassifiedFile,
  serviceFile: ClassifiedFile,
): boolean {
  return getExportedFunctionNames(serviceFile.content).some((name) =>
    new RegExp(`\\b${name}\\s*\\(`).test(routeFile.content),
  );
}

function getCalledExportedServiceFunctionNames(
  routeFile: ClassifiedFile,
  serviceFile: ClassifiedFile,
): string[] {
  return getExportedFunctionNames(serviceFile.content).filter((name) =>
    new RegExp(`\\b${name}\\s*\\(`).test(routeFile.content),
  );
}

function routeActuallyUsesService(
  routeFile: ClassifiedFile,
  serviceFile: ClassifiedFile,
): boolean {
  return (
    routeImportsServiceFile(routeFile, serviceFile) &&
    routeCallsServiceFunction(routeFile, serviceFile)
  );
}

function getExportedFunctionText(
  content: string,
  functionName: string,
): string | null {
  const patterns = [
    new RegExp(
      `export\\s+(?:async\\s+)?function\\s+${functionName}\\s*\\([^)]*\\)\\s*\\{`,
    ),
    new RegExp(
      `export\\s+const\\s+${functionName}\\s*=\\s*(?:async\\s*)?\\$begin:math:text$\[\^\)\]\*\\\$end:math:text$\\s*=>\\s*\\{`,
    ),
  ];

  for (const pattern of patterns) {
    const match = pattern.exec(content);
    if (!match || typeof match.index !== "number") continue;

    const start = match.index;
    const openBraceIndex = content.indexOf("{", start);
    if (openBraceIndex < 0) continue;

    let depth = 0;

    for (let index = openBraceIndex; index < content.length; index += 1) {
      const char = content[index];

      if (char === "{") depth += 1;

      if (char === "}") {
        depth -= 1;

        if (depth === 0) {
          return content.slice(start, index + 1);
        }
      }
    }

    return content.slice(start);
  }

  return null;
}

function lookupTextHasUnscopedIdLookup(content: string): boolean {
  for (const match of content.matchAll(DB_LOOKUP_RE)) {
    const index = match.index ?? 0;
    const window = getWindow(content, index);

    if (hasOwnershipScope(window)) continue;

    if (
      /\b(id|memberId|documentId|projectId|recordId|resourceId)\s*[,)]/i.test(
        window,
      ) ||
      /\bwhere\s*:\s*\{\s*(id|memberId|documentId|projectId|recordId|resourceId)\b/i.test(
        window,
      ) ||
      /\.eq\s*\(\s*["'`](id|memberId|documentId|projectId|recordId|resourceId)["'`]\s*,\s*[a-zA-Z0-9_$]*(id|memberId|documentId|projectId|recordId|resourceId)\b/i.test(
        window,
      )
    ) {
      return true;
    }
  }

  return false;
}

function serviceHasUnscopedIdLookup(serviceFile: ClassifiedFile): boolean {
  if (!/\/lib\/services?\//i.test(serviceFile.path)) return false;

  return lookupTextHasUnscopedIdLookup(serviceFile.content);
}

function lookupFunctionHasOwnershipScope(content: string): boolean {
  // Only fields that independently identify the authenticated actor or
  // ownership boundary count here. Object identifiers such as projectId,
  // programId, documentId, and customerId may be the attacker-controlled
  // target itself and must not suppress an IDOR finding.
  const ownershipFieldName =
    "(?:userId|user_id|ownerId|owner_id|tenantId|tenant_id|" +
    "organizationId|organization_id|orgId|org_id|" +
    "workspaceId|workspace_id|accountId|account_id|" +
    "createdBy|created_by)";

  const explicitOwnershipProperty = new RegExp(
    String.raw`\b${ownershipFieldName}\s*:`,
    "i",
  );

  const shorthandOwnershipProperty = new RegExp(
    String.raw`(?:\{|,)\s*${ownershipFieldName}\s*(?:,|\})`,
    "i",
  );

  const supabaseOwnershipFilter = new RegExp(
    String.raw`\.eq\s*\(\s*["'\x60]${ownershipFieldName}["'\x60]\s*,`,
    "i",
  );

  return (
    explicitOwnershipProperty.test(content) ||
    shorthandOwnershipProperty.test(content) ||
    supabaseOwnershipFilter.test(content)
  );
}

function serviceHasUnscopedIdLookupForRouteCall(
  routeFile: ClassifiedFile,
  serviceFile: ClassifiedFile,
): boolean {
  if (!/\/lib\/services?\//i.test(serviceFile.path)) return false;

  const calledNames = getCalledExportedServiceFunctionNames(
    routeFile,
    serviceFile,
  );

  if (calledNames.length === 0) return false;

  return calledNames.some((name) => {
    const functionText = getExportedFunctionText(serviceFile.content, name);

    if (!functionText) {
      return false;
    }

    // Scope must be evaluated only inside the called export. Both explicit
    // properties (`userId: value`) and shorthand properties (`userId`) are
    // valid ownership constraints when they appear in the lookup object.
    if (lookupFunctionHasOwnershipScope(functionText)) {
      return false;
    }

    return lookupTextHasUnscopedIdLookup(functionText);
  });
}

function buildDirectServiceFunctionOwnershipEvidence(
  file: ClassifiedFile,
  functionName: string,
  functionText: string,
  deepContext?: AuditV2DeepAnalysisContext,
): string {
  const context = buildSecurityContext(file, deepContext);
  const riskLine = lineNumberForIndex(
    file.content,
    file.content.indexOf(functionText),
  );

  const sensitiveKinds = context.dataSensitivity.kinds;
  const sinks =
    context.sinks.kinds.length > 0
      ? context.sinks.kinds.join(", ")
      : OBJECT_LOOKUP;

  return [
    AST_OWNERSHIP_EVIDENCE,
    `Service function ${functionName} performs an object lookup using an ID without visible ownership scope.`,
    `Risk line ${riskLine > 0 ? riskLine : 1}: ${functionText.replace(/\s+/g, " ").trim().slice(0, THRESHOLD_240)}`,
    "Reason: Service-layer object access must include user, owner, tenant, organization, account, or workspace scope inside the lookup itself.",
    `Sensitive data detected: ${sensitiveKinds.length > 0 ? sensitiveKinds.join(", ") : "none detected"}.`,
    `Sensitive operation detected: ${sinks}.`,
    "Risk type: direct_service_function_object_lookup",
  ].join("\n");
}

function detectDirectServiceFunctionLookups(
  file: ClassifiedFile,
  deepContext?: AuditV2DeepAnalysisContext,
): AuditV2DetectionResult[] {
  if (!file.roles.includes(FileRole.SERVICE)) return [];
  if (!/\/lib\/services?\//i.test(file.path)) return [];

  const findings: AuditV2DetectionResult[] = [];

  for (const functionName of getExportedFunctionNames(file.content)) {
    const functionText = getExportedFunctionText(file.content, functionName);

    if (!functionText) continue;
    if (!lookupTextHasUnscopedIdLookup(functionText)) continue;

    const functionStartIndex = file.content.indexOf(functionText);
    const line =
      functionStartIndex >= 0
        ? lineNumberForIndex(file.content, functionStartIndex)
        : 1;

    findings.push({
      status: "found",
      patternId: "P06-V2",
      line,
      confidence: "high",
      evidence: buildDirectServiceFunctionOwnershipEvidence(
        file,
        functionName,
        functionText,
        deepContext,
      ),
    });
  }

  return findings;
}

function buildRouteToServiceOwnershipEvidence(
  file: ClassifiedFile,
  riskyService: ClassifiedFile,
  deepContext?: AuditV2DeepAnalysisContext,
): string {
  const routeContext = buildSecurityContext(file, deepContext);
  const serviceContext = buildSecurityContext(riskyService, deepContext);

  const sensitiveKinds = [
    ...new Set([
      ...routeContext.dataSensitivity.kinds,
      ...serviceContext.dataSensitivity.kinds,
    ]),
  ].sort();

  const serviceSinks =
    serviceContext.sinks.kinds.length > 0
      ? serviceContext.sinks.kinds.join(", ")
      : OBJECT_LOOKUP;

  const ownershipKinds =
    serviceContext.ownership.ownershipKinds.length > 0
      ? serviceContext.ownership.ownershipKinds.join(", ")
      : "none detected";

  const riskLines =
    serviceContext.ownership.riskLines.length > 0
      ? serviceContext.ownership.riskLines.join(", ")
      : "not available";

  return [
    AST_OWNERSHIP_EVIDENCE,
    "Route passes a request-controlled object ID into a service layer while the service lookup lacks visible ownership scope.",
    `Route file: ${file.path}`,
    `Service file: ${riskyService.path}`,
    `Sensitive data detected: ${sensitiveKinds.length > 0 ? sensitiveKinds.join(", ") : "none detected"}.`,
    `Service sink detected: ${serviceSinks}.`,
    `Ownership scope detected in service: ${ownershipKinds}.`,
    `Service risk line(s): ${riskLines}.`,
    "Reason: Authentication alone does not prove ownership of the requested record. The lookup must also be scoped by user, owner, tenant, organization, account, or workspace.",
    `Risk type: route_to_service_object_lookup (${riskyService.path})`,
  ].join("\n");
}

function detectRouteToUnscopedService(
  file: ClassifiedFile,
  projectFiles: readonly ClassifiedFile[] | undefined,
  deepContext?: AuditV2DeepAnalysisContext,
): AuditV2DetectionResult[] {
  if (!projectFiles) return [];
  if (!routePassesRequestIdToService(file)) return [];

  const riskyService = projectFiles.find(
    (candidate) =>
      routeActuallyUsesService(file, candidate) &&
      serviceHasUnscopedIdLookupForRouteCall(file, candidate),
  );

  if (!riskyService) return [];

  return [
    {
      status: "found",
      patternId: "P06-V2",
      line: 1,
      confidence: "medium",
      evidence: buildRouteToServiceOwnershipEvidence(
        file,
        riskyService,
        deepContext,
      ),
    },
  ];
}

function normalizeP06RootCauseKey(finding: AuditV2DetectionResult): string {
  const evidence = finding.evidence ?? "";

  const serviceMatch =
    evidence.match(/Service file:\s*([^\n]+)/) ??
    evidence.match(/Helper:\s*[^\s]+\s*\(([^)]+)\)/) ??
    evidence.match(/route_to_service_object_lookup\s*\(([^)]+)\)/);

  const servicePath = serviceMatch?.[1]?.trim();

  if (
    servicePath &&
    (evidence.includes(ROUTE_TO_SERVICE_OBJECT) ||
      evidence.includes(HELPER_OBJECT_LOOKUP_WITHOUT))
  ) {
    return `${finding.patternId}:route-service:${servicePath}`;
  }

  return `${finding.patternId}:line:${finding.line}:${finding.confidence}:${evidence.replace(/\s+/g, " ").trim()}`;
}

function preferP06Finding(
  current: AuditV2DetectionResult,
  candidate: AuditV2DetectionResult,
): AuditV2DetectionResult {
  const currentEvidence = current.evidence ?? "";
  const candidateEvidence = candidate.evidence ?? "";

  const candidateHasHelperContext =
    candidateEvidence.includes("AST/helper-context ownership evidence") ||
    candidateEvidence.includes("Object lookup helper context");

  const currentHasHelperContext =
    currentEvidence.includes("AST/helper-context ownership evidence") ||
    currentEvidence.includes("Object lookup helper context");

  if (candidateHasHelperContext && !currentHasHelperContext) {
    return candidate;
  }

  if (candidateEvidence.length > currentEvidence.length) {
    return candidate;
  }

  return current;
}

function dedupe(findings: AuditV2DetectionResult[]): AuditV2DetectionResult[] {
  const byRootCause = new Map<string, AuditV2DetectionResult>();

  for (const finding of findings) {
    const key = normalizeP06RootCauseKey(finding);
    const current = byRootCause.get(key);

    byRootCause.set(
      key,
      current ? preferP06Finding(current, finding) : finding,
    );
  }

  return [...byRootCause.values()];
}

function hasTrustedOwnershipScopeInSameRiskText(riskText: string): boolean {
  if (
    /\b(userId|user_id|ownerId|owner_id|tenantId|tenant_id|organizationId|organization_id|organisationId|organisation_id|orgId|org_id|workspaceId|workspace_id|projectId|project_id|accountId|account_id|programId)\s*:\s*(params|body|req|request|parsed|ctx\.params|context\.params)\b/i.test(
      riskText,
    )
  ) {
    return false;
  }

  return (
    /\b(userId|user_id|ownerId|owner_id|tenantId|tenant_id|organizationId|organization_id|organisationId|organisation_id|orgId|org_id|workspaceId|workspace_id|projectId|project_id|accountId|account_id|programId)\s*:\s*(session\.user\.id|user\.id|currentUser\.id|authUser\.id|workspace\.id|ctx\.workspace\.id|context\.workspace\.id|organization\.id|org\.id|account\.id|programId)\b/i.test(
      riskText,
    ) || /\bprogramId\s*,/i.test(riskText)
  );
}

function shouldSuppressTrustedScopedFinding(
  file: ClassifiedFile,
  finding: AuditV2DetectionResult,
): boolean {
  if (finding.patternId !== "P06-V2") return false;

  const evidence = finding.evidence ?? "";
  const riskLineMatch =
    /Risk line \d+:\s*([\s\S]*?)(?:\nReason:|\nRisk type:|$)/.exec(evidence);
  const riskText = riskLineMatch?.[1] ?? evidence;

  if (hasTrustedOwnershipScopeInSameRiskText(riskText)) {
    return true;
  }

  return hasPriorOwnedLookupForSameRequestId(file.content, finding.line);
}

function hasTrustedOwnershipScopeInEvidenceText(evidence: string): boolean {
  if (
    /\b(userId|user_id|ownerId|owner_id|tenantId|tenant_id|organizationId|organization_id|organisationId|organisation_id|orgId|org_id|workspaceId|workspace_id|projectId|project_id|accountId|account_id|programId)\s*:\s*(params|body|req|request|parsed|ctx\.params|context\.params)\b/i.test(
      evidence,
    )
  ) {
    return false;
  }

  return (
    /\b(userId|user_id|ownerId|owner_id|tenantId|tenant_id|organizationId|organization_id|organisationId|organisation_id|orgId|org_id|workspaceId|workspace_id|projectId|project_id|accountId|account_id|programId)\s*:\s*(session\.user\.id|user\.id|currentUser\.id|authUser\.id|workspace\.id|ctx\.workspace\.id|context\.workspace\.id|organization\.id|org\.id|account\.id|programId)\b/i.test(
      evidence,
    ) || /\bprogramId\s*,/i.test(evidence)
  );
}

type P06ProvisionalCandidate = {
  candidate: AuditDetectionCandidate;
  finding: AuditV2DetectionResult;
  sourceType: AuditCandidateSourceType;
  runtimeContextVerified: boolean;
  sourceIdentityVerified: boolean;
  callIdentityVerified: boolean;
  fileRoleVerified: boolean;
  reachabilityVerified: boolean | null;
  supportingEvidence: string[];
  contradictoryEvidence: string[];
};

const P06_OBJECT_ACCESS_METHODS = new Set([
  "findUnique",
  "findFirst",
  "findMany",
  "select",
  "single",
  "maybeSingle",
  "update",
  "updateMany",
  "delete",
  "deleteMany",
]);

function inferP06CandidateSourceType(
  evidence: string,
): AuditCandidateSourceType {
  if (
    evidence.includes("helper-context ownership evidence") ||
    evidence.includes(HELPER_OBJECT_LOOKUP_WITHOUT) ||
    evidence.includes("same-file helper ownership evidence") ||
    evidence.includes(
      "same_file_helper_object_lookup_without_ownership_scope",
    ) ||
    evidence.includes("Helper:")
  ) {
    return "dataflow";
  }

  if (
    evidence.includes(ROUTE_TO_SERVICE_OBJECT) ||
    (evidence.includes("Route file:") && evidence.includes("Service file:"))
  ) {
    return "import_graph";
  }

  if (
    evidence.includes("AST/ownership evidence") ||
    evidence.includes(DIRECT_SERVICE_FUNCTION_OBJECT) ||
    evidence.includes("direct_object_lookup")
  ) {
    return "ast";
  }

  return "text_fallback";
}

function getP06SourceFile(
  file: ClassifiedFile,
  deepContext?: AuditV2DeepAnalysisContext,
): SourceFile | null {
  const resolved = deepContext?.getSourceFileForPath(file.path);

  if (resolved) {
    return resolved;
  }

  const project = createAstProjectFromFiles([file], {
    rootDir: "/virtual/p06-verification",
  });

  return getSourceFile(project, file.path);
}

function getP06CallMethodName(call: CallExpression): string | null {
  const expression = call.getExpression();

  if (Node.isPropertyAccessExpression(expression)) {
    return expression.getName();
  }

  if (Node.isElementAccessExpression(expression)) {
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

function isP06ObjectAccessCall(call: CallExpression): boolean {
  const method = getP06CallMethodName(call);

  if (method && P06_OBJECT_ACCESS_METHODS.has(method)) {
    return true;
  }

  const expressionText = call.getExpression().getText();

  return (
    /\.eq$/.test(expressionText) || /(?:^|\.)findById$/.test(expressionText)
  );
}

const P06_OWNERSHIP_FIELD_PATTERN = String.raw`(?:userId|user_id|ownerId|owner_id|tenantId|tenant_id|organizationId|organization_id|organisationId|organisation_id|orgId|org_id|workspaceId|workspace_id|accountId|account_id|projectId|project_id|programId|program_id|createdBy|created_by|customerId|customer_id)`;

const P06_TRUSTED_OWNERSHIP_VALUE_PATTERN = String.raw`(?:session\.user\.[A-Za-z0-9_$]+|user\.[A-Za-z0-9_$]+|currentUser\.[A-Za-z0-9_$]+|authUser\.[A-Za-z0-9_$]+|workspace\.[A-Za-z0-9_$]+|ctx\.workspace\.[A-Za-z0-9_$]+|context\.workspace\.[A-Za-z0-9_$]+|organization\.[A-Za-z0-9_$]+|org\.[A-Za-z0-9_$]+|account\.[A-Za-z0-9_$]+|tenant\.[A-Za-z0-9_$]+|serverContext\.[A-Za-z0-9_$]+)`;

function collectTrustedOwnershipAliasesBeforeP06Call(
  call: CallExpression,
): Set<string> {
  const aliases = new Set<string>();
  const sourceFile = call.getSourceFile();
  const callStart = call.getStart();

  for (const declaration of sourceFile.getDescendantsOfKind(
    SyntaxKind.VariableDeclaration,
  )) {
    if (declaration.getStart() >= callStart) {
      continue;
    }

    const nameNode = declaration.getNameNode();
    const initializer = declaration.getInitializer();

    if (!initializer) {
      continue;
    }

    const initializerText = initializer.getText().replace(/\s+/g, "");

    if (Node.isIdentifier(nameNode)) {
      if (
        /^(?:session\.user|user|currentUser|authUser|workspace|ctx\.workspace|context\.workspace|organization|org|account|tenant|serverContext)\.[A-Za-z0-9_$]+$/i.test(
          initializerText,
        )
      ) {
        aliases.add(nameNode.getText());
      }

      continue;
    }

    if (!Node.isObjectBindingPattern(nameNode)) {
      continue;
    }

    const trustedAuthInitializer =
      /^(?:auth|getAuth|requireAuth|getServerSession|getSession|currentUser)\s*\(.*\)$/i.test(
        initializerText,
      );

    if (!trustedAuthInitializer) {
      continue;
    }

    for (const element of nameNode.getElements()) {
      const sourceName =
        element.getPropertyNameNode()?.getText() ??
        element.getNameNode().getText();

      const localName = element.getNameNode().getText();

      if (
        /^(?:userId|user_id|ownerId|owner_id|tenantId|tenant_id|organizationId|organization_id|organisationId|organisation_id|orgId|org_id|workspaceId|workspace_id|accountId|account_id|projectId|project_id|programId|program_id|createdBy|created_by|customerId|customer_id)$/i.test(
          sourceName,
        )
      ) {
        aliases.add(localName);
      }
    }
  }

  return aliases;
}

function callContainsTrustedOwnershipAlias(call: CallExpression): boolean {
  const aliases = collectTrustedOwnershipAliasesBeforeP06Call(call);

  const text = call.getText();

  for (const alias of aliases) {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    const objectProperty = new RegExp(
      String.raw`\b${P06_OWNERSHIP_FIELD_PATTERN}\s*:\s*${escaped}\b`,
      "i",
    );

    const shorthandProperty = new RegExp(
      String.raw`\b${escaped}\s*(?:,|\})`,
      "i",
    );

    const supabaseFilter = new RegExp(
      String.raw`\.eq\s*\(\s*["'\`]${P06_OWNERSHIP_FIELD_PATTERN}["'\`]\s*,\s*${escaped}\b`,
      "i",
    );

    if (
      objectProperty.test(text) ||
      shorthandProperty.test(text) ||
      supabaseFilter.test(text)
    ) {
      return true;
    }
  }

  return false;
}

function callContainsTrustedOwnershipScope(call: CallExpression): boolean {
  const text = call.getText();

  const objectProperty = new RegExp(
    String.raw`\b${P06_OWNERSHIP_FIELD_PATTERN}\s*:\s*${P06_TRUSTED_OWNERSHIP_VALUE_PATTERN}\b`,
    "i",
  );

  const supabaseFilter = new RegExp(
    String.raw`\.eq\s*\(\s*["'\`]${P06_OWNERSHIP_FIELD_PATTERN}["'\`]\s*,\s*${P06_TRUSTED_OWNERSHIP_VALUE_PATTERN}\b`,
    "i",
  );

  return (
    objectProperty.test(text) ||
    supabaseFilter.test(text) ||
    callContainsTrustedOwnershipAlias(call)
  );
}

function collectRequestControlledIdentifierAliasesBeforeCall(
  call: CallExpression,
): Set<string> {
  const aliases = new Set<string>();
  const sourceFile = call.getSourceFile();
  const callStart = call.getStart();

  for (const declaration of sourceFile.getDescendantsOfKind(
    SyntaxKind.VariableDeclaration,
  )) {
    if (declaration.getStart() >= callStart) {
      continue;
    }

    const nameNode = declaration.getNameNode();
    const initializer = declaration.getInitializer();

    if (!initializer) {
      continue;
    }

    const initializerText = initializer.getText().replace(/\s+/g, "");

    if (Node.isIdentifier(nameNode)) {
      if (
        /^(?:params|ctx\.params|context\.params|body|req\.body|requestBody|input|args|parsed)\.[A-Za-z0-9_$]*id$/i.test(
          initializerText,
        ) ||
        /^searchParams\.get\(["'`][A-Za-z0-9_$-]*id["'`]\)$/i.test(
          initializerText,
        ) ||
        /^formData\.get\(["'`][A-Za-z0-9_$-]*id["'`]\)$/i.test(initializerText)
      ) {
        aliases.add(nameNode.getText());
      }

      continue;
    }

    if (!Node.isObjectBindingPattern(nameNode)) {
      continue;
    }

    const requestObject =
      /^(?:params|ctx\.params|context\.params|body|req\.body|requestBody|input|args|parsed)$/i.test(
        initializerText,
      );

    if (!requestObject) {
      continue;
    }

    for (const element of nameNode.getElements()) {
      const sourceName =
        element.getPropertyNameNode()?.getText() ??
        element.getNameNode().getText();

      const localName = element.getNameNode().getText();

      if (/[A-Za-z0-9_$]*id$/i.test(sourceName)) {
        aliases.add(localName);
      }
    }
  }

  return aliases;
}

function callUsesRequestControlledIdentifierAlias(
  call: CallExpression,
): boolean {
  const aliases = collectRequestControlledIdentifierAliasesBeforeCall(call);

  const text = call.getText();

  return [...aliases].some((alias) => {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    return new RegExp(String.raw`\b${escaped}\b`).test(text);
  });
}

function callUsesRequestControlledIdentifier(call: CallExpression): boolean {
  const text = call.getText();

  return (
    /\b(?:params|ctx\.params|context\.params)\.[A-Za-z0-9_$]*id\b/i.test(
      text,
    ) ||
    /\b(?:body|req\.body|requestBody|input|args|parsed)\.[A-Za-z0-9_$]*id\b/i.test(
      text,
    ) ||
    /\bsearchParams\.get\s*\(\s*["'`][A-Za-z0-9_$-]*id["'`]\s*\)/i.test(text) ||
    /\bformData\.get\s*\(\s*["'`][A-Za-z0-9_$-]*id["'`]\s*\)/i.test(text) ||
    callUsesRequestControlledIdentifierAlias(call)
  );
}

function callContainsLine(call: CallExpression, line: number): boolean {
  return call.getStartLineNumber() <= line && call.getEndLineNumber() >= line;
}

function findFunctionLikeStartingAtLine(
  sourceFile: SourceFile,
  line: number,
): Node | null {
  return (
    sourceFile.getDescendants().find((node) => {
      if (node.getStartLineNumber() !== line) {
        return false;
      }

      return (
        Node.isFunctionDeclaration(node) ||
        Node.isFunctionExpression(node) ||
        Node.isArrowFunction(node) ||
        Node.isMethodDeclaration(node)
      );
    }) ?? null
  );
}

function findObjectAccessCallInsideFunction(
  sourceFile: SourceFile,
  line: number,
): CallExpression | null {
  const functionLike = findFunctionLikeStartingAtLine(sourceFile, line);

  if (!functionLike) {
    return null;
  }

  const objectAccessCalls = functionLike
    .getDescendantsOfKind(SyntaxKind.CallExpression)
    .filter(isP06ObjectAccessCall);

  return (
    objectAccessCalls.find(callUsesRequestControlledIdentifier) ??
    objectAccessCalls[0] ??
    null
  );
}

function findDirectP06CallAtLine(
  sourceFile: SourceFile,
  line: number,
  evidence: string,
): CallExpression | null {
  const calls = sourceFile
    .getDescendantsOfKind(SyntaxKind.CallExpression)
    .filter(isP06ObjectAccessCall);

  // Exact starting-line evidence.
  const exactCall = calls.find((call) => call.getStartLineNumber() === line);

  if (exactCall) {
    return exactCall;
  }

  // Fluent calls such as:
  //
  // supabase
  //   .from(...)
  //   .select(...)
  //   .eq("id", params.id)
  //
  // can have an AST call whose full range contains the
  // reported .eq() line but whose start is several lines earlier.
  const spanningRequestCall = calls.find(
    (call) =>
      callContainsLine(call, line) && callUsesRequestControlledIdentifier(call),
  );

  if (spanningRequestCall) {
    return spanningRequestCall;
  }

  // Direct service findings point to the exported function
  // declaration. Confirm the real lookup inside that function.
  if (evidence.includes(DIRECT_SERVICE_FUNCTION_OBJECT)) {
    const functionCall = findObjectAccessCallInsideFunction(sourceFile, line);

    if (functionCall) {
      return functionCall;
    }
  }

  // Small tolerance for evidence generated from a nearby AST node.
  return (
    calls.find(
      (call) =>
        Math.abs(call.getStartLineNumber() - line) <= 3 &&
        (callUsesRequestControlledIdentifier(call) ||
          evidence.includes(DIRECT_SERVICE_FUNCTION_OBJECT)),
    ) ?? null
  );
}

function isResolvedRouteServiceCandidate(evidence: string): boolean {
  return (
    evidence.includes(ROUTE_TO_SERVICE_OBJECT) &&
    /Route file:\s*[^\n]+/.test(evidence) &&
    /Service file:\s*[^\n]+/.test(evidence) &&
    /Route passes a request-controlled object ID/i.test(evidence)
  );
}

function isResolvedHelperCandidate(evidence: string): boolean {
  return (
    evidence.includes(
      "same_file_helper_object_lookup_without_ownership_scope",
    ) ||
    evidence.includes(HELPER_OBJECT_LOOKUP_WITHOUT) ||
    (/helper-context ownership evidence/i.test(evidence) &&
      /Helper:/i.test(evidence))
  );
}

function isTrustedServerIdentityExpression(text: string): boolean {
  const normalized = text.replace(/\s+/g, "");

  return /^(?:session\.user\.id|user\.id|currentUser\.id|authUser\.id|workspace\.id|ctx\.workspace\.id|context\.workspace\.id|organization\.id|org\.id|account\.id|tenant\.id|serverContext\.[A-Za-z0-9_$]+)$/i.test(
    normalized,
  );
}

function variableComesFromTrustedServerIdentity(
  sourceFile: SourceFile,
  variableName: string,
  beforePosition: number,
): boolean {
  for (const declaration of sourceFile.getDescendantsOfKind(
    SyntaxKind.VariableDeclaration,
  )) {
    if (declaration.getStart() >= beforePosition) {
      continue;
    }

    const nameNode = declaration.getNameNode();
    const initializer = declaration.getInitializer();

    if (
      !initializer ||
      !Node.isIdentifier(nameNode) ||
      nameNode.getText() !== variableName
    ) {
      continue;
    }

    if (isTrustedServerIdentityExpression(initializer.getText())) {
      return true;
    }

    const initializerText = initializer.getText();

    if (
      /\b(?:findUnique|findFirst)\s*\(/i.test(initializerText) &&
      /\bwhere\s*:\s*\{[\s\S]*?\bid\s*:\s*(?:session\.user\.id|user\.id|currentUser\.id|authUser\.id)\b/i.test(
        initializerText,
      )
    ) {
      return true;
    }
  }

  return false;
}

function hasVerifiedAdminAuthorizationBeforeCall(
  call: CallExpression,
): boolean {
  const sourceFile = call.getSourceFile();
  const callStart = call.getStart();

  for (const ifStatement of sourceFile.getDescendantsOfKind(
    SyntaxKind.IfStatement,
  )) {
    if (ifStatement.getStart() >= callStart) {
      continue;
    }

    const condition = ifStatement.getExpression();
    const conditionText = condition.getText();

    const directTrustedRoleGuard =
      /\b(?:session\??\.user\??\.role|serverContext\??\.user\??\.role)\s*!==?\s*["'`]admin["'`]/i.test(
        conditionText,
      ) ||
      /["'`]admin["'`]\s*!==?\s*\b(?:session\??\.user\??\.role|serverContext\??\.user\??\.role)\b/i.test(
        conditionText,
      );

    const roleMatch =
      /\b([A-Za-z_$][A-Za-z0-9_$]*)\s*(?:\?\.|\.)role\s*!==?\s*["'`]admin["'`]/i.exec(
        conditionText,
      ) ??
      /["'`]admin["'`]\s*!==?\s*\b([A-Za-z_$][A-Za-z0-9_$]*)\s*(?:\?\.|\.)role\b/i.exec(
        conditionText,
      );

    const trustedVariableRoleGuard =
      roleMatch?.[1] !== undefined &&
      variableComesFromTrustedServerIdentity(
        sourceFile,
        roleMatch[1],
        ifStatement.getStart(),
      );

    if (!directTrustedRoleGuard && !trustedVariableRoleGuard) {
      continue;
    }

    const thenText = ifStatement.getThenStatement().getText();

    if (/\breturn\b/.test(thenText) || /\bthrow\b/.test(thenText)) {
      return true;
    }
  }

  return false;
}

function hasVerifiedObjectGuardBeforeP06Call(call: CallExpression): boolean {
  const before = call.getSourceFile().getFullText().slice(0, call.getStart());
  const callText = call.getText();

  for (const match of before.matchAll(
    /\b(requireOwnership|requireProjectAccess|requireOrgAccess|requireRepositoryAccess|requireScanAccess|requireFindingAccess|requireMembership|requireTenantAccess|assertCanAccessResource|authorizeObject|authorizeResource|authorizeProject|authorizeRepository|verifyOwnership|verifyOwner|assertOwnership|assertCanAccess[A-Za-z0-9_$]*|canAccess[A-Za-z0-9_$]*)\s*\(([^)]*)\)/gi,
  )) {
    const guardName = match[1] ?? "";
    const argumentsText = match[2] ?? "";
    const guardedIdMatch = new RegExp(
      String.raw`\b(?:${P06_PACK007_SOURCE_OBJECT})\s*(?:\?\.)?\.\s*${P06_PACK007_REQUEST_ID_NAME}\b`,
      "i",
    ).exec(argumentsText);

    const guardedId = guardedIdMatch?.[0];

    if (!guardedId) {
      continue;
    }

    const escapedGuardedId = escapeP06Regex(guardedId);
    const exactTargetGuard = new RegExp(
      String.raw`\b(?:id|[A-Za-z0-9_$]*(?:Id|ID|_id))\s*:\s*${escapedGuardedId}\b`,
      "i",
    ).test(callText);

    if (
      /Ownership|ProjectAccess|OrgAccess|RepositoryAccess|ScanAccess|FindingAccess|Membership|TenantAccess|authorizeObject|authorizeResource|CanAccess|Owner/i.test(
        guardName,
      ) &&
      exactTargetGuard
    ) {
      return true;
    }

    const scopedParentGuard = new RegExp(
      String.raw`\b(?:projectId|project_id|orgId|org_id|organizationId|organization_id|tenantId|tenant_id|repositoryId|repository_id|scanId|scan_id|findingId|finding_id|memberId|member_id|workspaceId|workspace_id)\s*:\s*${escapedGuardedId}\b`,
      "i",
    ).test(callText);

    if (scopedParentGuard) {
      return true;
    }
  }

  return false;
}

function callContainsPublicOrShareScope(call: CallExpression): boolean {
  const text = call.getText();

  return (
    /\b(?:isPublic|published|publicAccess)\s*:\s*true\b/i.test(text) ||
    /\b(?:shareToken|publicToken|accessToken)\s*:/i.test(text)
  );
}

function callContainsRawSqlTrustedPredicate(call: CallExpression): boolean {
  const text = call.getText();

  return /\b(?:user_id|userId|owner_id|ownerId|tenant_id|tenantId|organization_id|organizationId|org_id|orgId|workspace_id|workspaceId|account_id|accountId)\s*=\s*\$\{?\s*(?:session\.user\.id|user\.id|currentUser\.id|authUser\.id|workspace\.id|organization\.id|org\.id|tenant\.id|account\.id)/i.test(
    text,
  );
}

function callContainsTrustedStorageKey(call: CallExpression): boolean {
  const text = call.getText();

  return /\b(?:key|fileKey|path)\s*:\s*(?:`[^`]*\$\{\s*(?:session\.user\.id|user\.id|currentUser\.id|authUser\.id|workspace\.id|organization\.id|org\.id|tenant\.id|account\.id)\s*\}|(?:session\.user\.id|user\.id|currentUser\.id|authUser\.id|workspace\.id|organization\.id|org\.id|tenant\.id|account\.id)\s*\+)/i.test(
    text,
  );
}

function hasProcedureOrAdminObjectGuardBeforeP06Call(
  call: CallExpression,
): boolean {
  const before = call.getSourceFile().getFullText().slice(0, call.getStart());

  return /\b(?:ownedProcedure|ownerProcedure|projectProcedure|organizationProcedure|orgProcedure|tenantProcedure|repositoryProcedure|scanProcedure|findingProcedure|resourceProcedure|adminProcedure|protectedAdminProcedure|withObjectAuthorization|withProjectAccess|withOrgAccess|withTenantAccess|requireAdmin|requireSystem)\b/i.test(
    before,
  );
}

function buildP06ProvisionalCandidate(
  file: ClassifiedFile,
  finding: AuditV2DetectionResult,
  deepContext?: AuditV2DeepAnalysisContext,
): P06ProvisionalCandidate {
  const evidence = finding.evidence ?? "";
  const sourceType = inferP06CandidateSourceType(evidence);

  const sourceFile = getP06SourceFile(file, deepContext);

  const directCall =
    sourceFile && sourceType === "ast"
      ? findDirectP06CallAtLine(sourceFile, finding.line, evidence)
      : null;

  const resolvedRouteService =
    sourceType === "import_graph" && isResolvedRouteServiceCandidate(evidence);

  const resolvedHelper =
    sourceType === "dataflow" && isResolvedHelperCandidate(evidence);

  const contradictoryEvidence: string[] = [];

  const hasVerifiedTrustedOwnershipScope =
    sourceType === "ast"
      ? directCall !== null && callContainsTrustedOwnershipScope(directCall)
      : hasTrustedOwnershipScopeInEvidenceText(evidence);

  const hasVerifiedAdminAuthorization =
    sourceType === "ast" &&
    directCall !== null &&
    hasVerifiedAdminAuthorizationBeforeCall(directCall);

  if (hasVerifiedTrustedOwnershipScope) {
    contradictoryEvidence.push(
      "The executable lookup contains ownership scope derived from a trusted server-side identity or context.",
    );
  }

  if (
    directCall !== null &&
    (callContainsPublicOrShareScope(directCall) ||
      callContainsRawSqlTrustedPredicate(directCall) ||
      callContainsTrustedStorageKey(directCall) ||
      hasProcedureOrAdminObjectGuardBeforeP06Call(directCall))
  ) {
    contradictoryEvidence.push(
      "The executable object access includes a public/share condition, trusted raw SQL predicate, storage key derived from trusted server-side scope, or covering object procedure guard.",
    );
  }

  if (hasVerifiedAdminAuthorization) {
    contradictoryEvidence.push(
      "A verified server-derived administrator role guard rejects non-admin callers before this target operation.",
    );
  }

  if (directCall !== null && hasVerifiedObjectGuardBeforeP06Call(directCall)) {
    contradictoryEvidence.push(
      "A verified object-level guard or parent-child authorization relationship runs before the protected object access.",
    );
  }

  if (hasPriorOwnedLookupForSameRequestId(file.content, finding.line)) {
    contradictoryEvidence.push(
      "A prior ownership-scoped lookup gates the same request-controlled identifier before this operation.",
    );
  }

  if (hasPriorOwnershipGuardHelperForSameRequestId(file.content, finding.line)) {
    contradictoryEvidence.push(
      "A prior local helper verifies ownership for the same request-controlled identifier before this operation.",
    );
  }

  if (isExplicitlyGuardedE2ERoute(file)) {
    contradictoryEvidence.push(
      "The route is explicitly restricted by the E2E workspace guard.",
    );
  }

  if (sourceType === "ast" && !directCall) {
    contradictoryEvidence.push(
      "No executable AST object-access call exists at the reported risk location; the signal may come from a string, regex, comment, or metadata.",
    );
  }

  const sourceIdentityVerified = directCall
    ? callUsesRequestControlledIdentifier(directCall) ||
      evidence.includes(DIRECT_SERVICE_FUNCTION_OBJECT)
    : resolvedRouteService || resolvedHelper;

  const callIdentityVerified = directCall
    ? isP06ObjectAccessCall(directCall)
    : resolvedRouteService || resolvedHelper;

  const reachabilityVerified = directCall
    ? true
    : resolvedRouteService || resolvedHelper
      ? true
      : null;

  return {
    candidate: {
      patternId: "P06-V2",
      filePath: file.path,
      line: finding.line,
      signal:
        "Potential request-controlled object access without trusted ownership scope",
      sourceType,
      metadata: {
        confidence: finding.confidence,
      },
    },
    finding,
    sourceType,
    runtimeContextVerified:
      directCall !== null || resolvedRouteService || resolvedHelper,
    sourceIdentityVerified,
    callIdentityVerified,
    fileRoleVerified: isRelevantRole(file),
    reachabilityVerified,
    supportingEvidence: [
      directCall
        ? `Executable AST object-access call: ${directCall
            .getText()
            .replace(/\s+/g, " ")
            .slice(0, THRESHOLD_240)}`
        : resolvedRouteService
          ? "Resolved route call reaches the identified unscoped service operation."
          : resolvedHelper
            ? "Resolved helper context links the request-controlled identifier to an unscoped object lookup."
            : "No verified executable P06 evidence.",
    ],
    contradictoryEvidence,
  };
}

function confirmP06Candidate(provisional: P06ProvisionalCandidate): boolean {
  const reachabilityState =
    provisional.reachabilityVerified === null
      ? UNVERIFIED_TEXT
      : provisional.reachabilityVerified
        ? VERIFIED_TEXT
        : "contradicted";

  const decision = decideAuditCandidate(
    provisional.candidate,
    {
      checks: [
        createCandidateCheck(
          "runtime_context",
          provisional.runtimeContextVerified ? VERIFIED_TEXT : UNVERIFIED_TEXT,
          provisional.runtimeContextVerified
            ? "Executable AST or resolved cross-file runtime context was established."
            : "Executable runtime context could not be established.",
        ),
        createCandidateCheck(
          "source_type",
          provisional.sourceIdentityVerified ? VERIFIED_TEXT : UNVERIFIED_TEXT,
          provisional.sourceIdentityVerified
            ? "The object identifier is request-controlled or is passed through a resolved helper/service boundary."
            : "The identifier source could not be verified.",
        ),
        createCandidateCheck(
          "call_identity",
          provisional.callIdentityVerified ? VERIFIED_TEXT : UNVERIFIED_TEXT,
          provisional.callIdentityVerified
            ? "A real object lookup or mutation operation was identified."
            : "The matched text was not proven to be an executable object-access call.",
        ),
        createCandidateCheck(
          "file_role",
          provisional.fileRoleVerified ? VERIFIED_TEXT : "contradicted",
          provisional.fileRoleVerified
            ? "The file role is applicable to P06."
            : "The file role is not applicable to P06.",
        ),
        createCandidateCheck(
          "reachability",
          reachabilityState,
          provisional.reachabilityVerified
            ? "The lookup is directly executable or reachable through a resolved helper/service call."
            : "Runtime reachability could not be proven.",
        ),
      ],
      supportingEvidence: provisional.supportingEvidence,
      contradictoryEvidence: provisional.contradictoryEvidence,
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

type P06Pack007Operation = {
  line: number;
  index: number;
  lineText: string;
  sourceWindow: string;
  surfaceType: string;
  objectType: string;
  objectIdSource: string;
  sink: string;
  missingControl: string;
  problem: string;
  recommendation: string;
  confidence: AuditV2DetectionResult["confidence"];
  severity: NonNullable<AuditV2DetectionResult["severity"]>;
};

type P06Pack007SinkPattern = {
  regex: RegExp;
  sink: string;
};

const P06_PACK007_SAFE_PATH_RE =
  /(^|\/)(docs?|documentation|readme|tests?|__tests__|testdata|fixtures?|mocks?|examples?|generated|__generated__|migrations?|seeds?|storybook|stories)(\/|$)|(?:^|\/)(?:schema\.prisma|prisma\/schema\.prisma)$/i;

const P06_PACK007_NON_OBJECT_ROUTE_RE =
  /(^|\/)(?:health|healthz|status|ping|metrics|robots\.txt|sitemap\.xml|favicon\.ico|static|assets|public)(?:\/|\.|$)/i;

const P06_PACK007_REQUEST_ID_NAME =
  "(?:id|[A-Za-z0-9_$]*(?:Id|ID|_id)|slug|key|fileKey|filePath|path|repoFullName|repositoryFullName)";

const P06_PACK007_SOURCE_OBJECT =
  "(?:params|ctx\\.params|context\\.params|body|req\\.body|requestBody|input|args|parsed|payload|data|form|query)";

const P06_PACK007_REQUEST_ID_RE = new RegExp(
  String.raw`\b${P06_PACK007_SOURCE_OBJECT}\s*(?:\?\.)?\.\s*${P06_PACK007_REQUEST_ID_NAME}\b|\b(?:searchParams|request\.nextUrl\.searchParams|url\.searchParams|formData|cookies\(\)|headers)\.get\s*\(\s*["'\x60][A-Za-z0-9_$.-]*(?:id|slug|key|path|repo|repository|installation|tenant|org|file)[A-Za-z0-9_$.-]*["'\x60]\s*\)|\b(?:jwtDecode|decodeJwt|decode)\s*\([^)]*\)\s*(?:\?\.)?\.\s*${P06_PACK007_REQUEST_ID_NAME}\b`,
  "i",
);

const P06_PACK007_SINK_PATTERNS: P06Pack007SinkPattern[] = [
  {
    regex:
      /\b(?:prisma|db|client|ctx\.db|context\.db)\.[A-Za-z0-9_$]+\.(?:findUnique|findFirst|findMany|update|updateMany|delete|deleteMany|upsert)\s*\(/gi,
    sink: "database object read or mutation",
  },
  {
    regex:
      /\b[A-Za-z0-9_$]+\.(?:findById|findOne|find|findByIdAndUpdate|findByIdAndDelete|updateOne|deleteOne|findByPk|destroy|findOneBy)\s*\(/gi,
    sink: "ORM object read or mutation",
  },
  {
    regex: /\.(?:eq|match)\s*\(\s*["'\x60](?:id|[A-Za-z0-9_$]*Id|[A-Za-z0-9_$]*_id)["'\x60]\s*,/gi,
    sink: "database object filter",
  },
  {
    regex:
      /\beq\s*\(\s*[A-Za-z_$][\w$]*\.(?:id|[A-Za-z0-9_$]*Id|[A-Za-z0-9_$]*_id)\s*,/gi,
    sink: "database object filter",
  },
  {
    regex: /\.match\s*\(\s*\{/gi,
    sink: "database object filter",
  },
  {
    regex:
      /\b(?:prisma\.)?(?:\$queryRaw|\$executeRaw|queryRaw|executeRaw)\s*(?:Unsafe)?\s*(?:\(|`)|\b(?:db|client|connection|pool)\.(?:query|execute)\s*\(/gi,
    sink: "raw SQL object access",
  },
  {
    regex:
      /\b(?:storage|bucket|s3|r2|blob|files)\.(?:download|getObject|getSignedUrl|createSignedUrl|getSignedDownloadUrl|delete|remove|read|stream)\s*\(/gi,
    sink: "object storage read or signed URL",
  },
  {
    regex: /\b(?:readFile|createReadStream|sendFile)\s*\(/gi,
    sink: "file download or read",
  },
  {
    regex:
      /\b(?:queue|jobs|worker|scanService|exportService|repoService|repositoryService)\.(?:add|enqueue|create|start|run|scan|export|schedule)\s*\(/gi,
    sink: "job, scan, export, or repository action",
  },
  {
    regex:
      /\b(?:stripe|payment|billing|github|octokit|installationClient|repositoryClient)\.(?:[A-Za-z0-9_$.]+\.)?(?:retrieve|update|del|delete|create|request|listForRepo|createInstallationAccessToken)\s*\(/gi,
    sink: "provider object action",
  },
];

function normalizeP06FilePath(file: ClassifiedFile): string {
  return file.path.replace(/\\/g, "/").toLowerCase();
}

function isP06Pack007SafeFile(file: ClassifiedFile): boolean {
  const normalizedPath = normalizeP06FilePath(file);

  return (
    P06_PACK007_SAFE_PATH_RE.test(normalizedPath) ||
    /@generated|generated by|do not edit|auto-generated/i.test(file.content)
  );
}

function isP06Pack007NonObjectRoute(file: ClassifiedFile): boolean {
  return P06_PACK007_NON_OBJECT_ROUTE_RE.test(normalizeP06FilePath(file));
}

function hasP06Pack007RequestSurface(file: ClassifiedFile): boolean {
  if (isRelevantRole(file)) {
    return true;
  }

  return /\b(?:app|router)\.(?:get|post|put|patch|delete)\s*\(|\bfastify\.(?:get|post|put|patch|delete)\s*\(|\b(?:publicProcedure|protectedProcedure|router)\.(?:query|mutation)\s*\(|\b(?:Query|Mutation)\s*:\s*\{/i.test(
    file.content,
  );
}

function lineTextForP06Line(content: string, line: number): string {
  return content.split(/\r?\n/)[Math.max(0, line - 1)]?.trim() ?? "";
}

function lineForP06Index(content: string, index: number): number {
  return Math.max(1, lineNumberForIndex(content, index));
}

function collectP06Pack007RequestAliases(
  content: string,
  beforeIndex: number,
): Set<string> {
  const aliases = new Set<string>();
  const before = content.slice(0, beforeIndex);

  for (const match of before.matchAll(
    new RegExp(
      String.raw`\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:${P06_PACK007_SOURCE_OBJECT})\s*(?:\?\.)?\.\s*${P06_PACK007_REQUEST_ID_NAME}\b`,
      "gi",
    ),
  )) {
    if (match[1]) aliases.add(match[1]);
  }

  for (const match of before.matchAll(
    /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:searchParams|request\.nextUrl\.searchParams|url\.searchParams|formData|cookies\(\)|headers)\.get\s*\(\s*["'\x60][A-Za-z0-9_$.-]*(?:id|slug|key|path|repo|repository|installation|tenant|org|file)[A-Za-z0-9_$.-]*["'\x60]\s*\)(?:\?\.value)?/gi,
  )) {
    if (match[1]) aliases.add(match[1]);
  }

  for (const match of before.matchAll(
    new RegExp(
      String.raw`\b(?:const|let|var)\s*\{([^}]+)\}\s*=\s*(?:await\s+)?(?:${P06_PACK007_SOURCE_OBJECT})\b`,
      "gi",
    ),
  )) {
    const entries = match[1] ?? "";

    for (const entry of entries.split(",")) {
      const normalized = entry.trim();
      const aliased = normalized.match(
        /^([A-Za-z_$][\w$]*(?:Id|ID|_id)|id|slug|key|filePath|repoFullName|repositoryFullName)\s*:\s*([A-Za-z_$][\w$]*)$/i,
      );
      const direct = normalized.match(
        /^([A-Za-z_$][\w$]*(?:Id|ID|_id)|id|slug|key|filePath|repoFullName|repositoryFullName)$/i,
      );
      const alias = aliased?.[2] ?? direct?.[1];

      if (alias) aliases.add(alias);
    }
  }

  return aliases;
}

function hasP06Pack007RequestControlledId(
  text: string,
  aliases: Set<string>,
): boolean {
  if (P06_PACK007_REQUEST_ID_RE.test(text)) {
    return true;
  }

  for (const alias of aliases) {
    const escaped = escapeP06Regex(alias);

    if (new RegExp(String.raw`\b${escaped}\b`).test(text)) {
      return true;
    }
  }

  return false;
}

function inferP06Pack007SurfaceType(file: ClassifiedFile): string {
  if (/\b(?:publicProcedure|protectedProcedure|router)\.(?:query|mutation)\s*\(/i.test(file.content)) {
    return "tRPC procedure";
  }

  if (/\b(?:Query|Mutation)\s*:\s*\{/i.test(file.content)) {
    return "GraphQL resolver";
  }

  if (/\bfastify\.(?:get|post|put|patch|delete)\s*\(/i.test(file.content)) {
    return "Fastify route";
  }

  if (/\b(?:app|router)\.(?:get|post|put|patch|delete)\s*\(/i.test(file.content)) {
    return "Express route";
  }

  if (file.roles.includes(FileRole.SERVER_ACTION)) {
    return "server action";
  }

  if (file.roles.includes(FileRole.API_ROUTE)) {
    return "API route";
  }

  if (file.roles.includes(FileRole.SERVICE)) {
    return "service method";
  }

  return "request surface";
}

function inferP06Pack007ObjectType(text: string, file: ClassifiedFile): string {
  const combined = `${file.path}\n${text}`;
  const candidates: Array<[RegExp, string]> = [
    [/\b(?:apiKey|keyId|restrictedToken|token)\b/i, "API key or token"],
    [/\b(?:invoice|billing|payment|subscription|refund)\b/i, "billing object"],
    [/\b(?:repository|repo|installation|github)\b/i, "repository or installation"],
    [/\b(?:scan|finding|report|export)\b/i, "scan or report"],
    [/\b(?:file|document|attachment|storage|bucket|s3|r2)\b/i, "file or document"],
    [/\b(?:project|workspace|program)\b/i, "project or workspace"],
    [/\b(?:tenant|organization|organisation|org)\b/i, "tenant or organization"],
    [/\b(?:member|membership|invite|invitation)\b/i, "membership or invitation"],
    [/\b(?:user|account|profile)\b/i, "user record"],
  ];

  return candidates.find(([pattern]) => pattern.test(combined))?.[1] ?? "object";
}

function inferP06Pack007ObjectIdSource(
  text: string,
  aliases: Set<string>,
): string {
  const direct = text.match(
    /\b(params|ctx\.params|context\.params|body|req\.body|requestBody|input|args|parsed|payload|data|form|query)\s*(?:\?\.)?\.\s*([A-Za-z0-9_$]+)/i,
  );

  if (direct?.[1] && direct[2]) {
    return `${direct[1]}.${direct[2]}`;
  }

  const getter = text.match(
    /\b(searchParams|request\.nextUrl\.searchParams|url\.searchParams|formData|cookies\(\)|headers)\.get\s*\(\s*["'\x60]([^"'\x60]+)["'\x60]\s*\)/i,
  );

  if (getter?.[1] && getter[2]) {
    return `${getter[1]}.get("${getter[2]}")`;
  }

  const alias = [...aliases].find((candidate) =>
    new RegExp(String.raw`\b${escapeP06Regex(candidate)}\b`).test(text),
  );

  return alias ? `request-derived alias ${alias}` : "request-controlled object identifier";
}

function inferP06Pack007Severity(
  objectType: string,
  sink: string,
): NonNullable<AuditV2DetectionResult["severity"]> {
  if (
    /billing|api key|token|repository|installation|scan|report|storage|file|signed URL|provider|job|export/i.test(
      `${objectType} ${sink}`,
    )
  ) {
    return "critical";
  }

  if (/mutation|delete|update|upsert|provider/i.test(sink)) {
    return "high";
  }

  return "high";
}

function hasP06Pack007TrustedScope(text: string): boolean {
  const requestControlledScope =
    /\b(userId|user_id|ownerId|owner_id|tenantId|tenant_id|organizationId|organization_id|orgId|org_id|workspaceId|workspace_id|projectId|project_id|accountId|account_id|repositoryId|installationId)\s*:\s*(params|ctx\.params|context\.params|body|req\.body|requestBody|input|args|parsed|payload|data|form|query)\b/i.test(
      text,
    ) ||
    /\.eq\s*\(\s*["'\x60](userId|user_id|ownerId|owner_id|tenantId|tenant_id|organizationId|organization_id|orgId|org_id|workspaceId|workspace_id|projectId|project_id|accountId|account_id)["'\x60]\s*,\s*(params|ctx\.params|context\.params|body|req\.body|requestBody|input|args|parsed|payload|data|form|query)\b/i.test(
      text,
    );

  if (requestControlledScope) {
    return false;
  }

  return (
    /\b(userId|user_id|ownerId|owner_id|tenantId|tenant_id|organizationId|organization_id|orgId|org_id|workspaceId|workspace_id|projectId|project_id|accountId|account_id|repositoryId|installationId)\s*:\s*(session\.user\.id|user\.id|currentUser\.id|authUser\.id|workspace\.id|ctx\.workspace\.id|context\.workspace\.id|organization\.id|org\.id|tenant\.id|account\.id|authorized[A-Za-z0-9_$]*\.id|membership\.[A-Za-z0-9_$]+)\b/i.test(
      text,
    ) ||
    /\.eq\s*\(\s*["'\x60](userId|user_id|ownerId|owner_id|tenantId|tenant_id|organizationId|organization_id|orgId|org_id|workspaceId|workspace_id|projectId|project_id|accountId|account_id)["'\x60]\s*,\s*(session\.user\.id|user\.id|currentUser\.id|authUser\.id|workspace\.id|ctx\.workspace\.id|context\.workspace\.id|organization\.id|org\.id|tenant\.id|account\.id|authorized[A-Za-z0-9_$]*\.id|membership\.[A-Za-z0-9_$]+)\s*\)/i.test(
      text,
    )
  );
}

function hasP06Pack007ValidGuardBefore(before: string): boolean {
  if (
    /\b(?:requireOwnership|requireProjectAccess|requireOrgAccess|requireRepositoryAccess|requireScanAccess|requireFindingAccess|requireMembership|requireTenantAccess|assertCanAccessResource|authorizeObject|authorizeResource|authorizeProject|authorizeRepository|verifyOwnership|verifyOwner|assertOwnership|assertCanAccess[A-Za-z0-9_$]*|canAccess[A-Za-z0-9_$]*|policy\.[A-Za-z0-9_$.]*(?:authorize|can|check))\s*\(/i.test(
      before,
    )
  ) {
    return true;
  }

  if (
    /\b(?:requireAdmin|requireSystem|requireRole|requirePermission|assertAdmin|adminProcedure|protectedAdminProcedure|withAdminAuth|withSystemAuth)\s*\(/i.test(
      before,
    )
  ) {
    return true;
  }

  if (
    /\b(?:ownedProcedure|ownerProcedure|projectProcedure|organizationProcedure|orgProcedure|tenantProcedure|repositoryProcedure|scanProcedure|findingProcedure|resourceProcedure|withObjectAuthorization|withProjectAccess|withOrgAccess|withTenantAccess)\b/i.test(
      before,
    )
  ) {
    return true;
  }

  if (
    /\bverify(?:Share|Public|Access)Token\s*\(/i.test(before) ||
    /\b(?:isPublic|published|publicAccess)\s*:\s*true\b/i.test(before)
  ) {
    return true;
  }

  if (
    /\bverifyWebhook(?:Signature)?\s*\([\s\S]{0,700}\b(?:idempotenc|dedupe|alreadyProcessed|eventId)\b/i.test(
      before,
    )
  ) {
    return true;
  }

  return false;
}

function hasP06Pack007AdminRoleGuardBefore(before: string): boolean {
  return /\bif\s*\([\s\S]{0,220}(?:session\??\.user\??\.role|serverContext\??\.user\??\.role|currentUser\??\.role|user\??\.role)\s*!==?\s*["'\x60]admin["'\x60][\s\S]{0,260}\b(?:return|throw)\b/i.test(
    before,
  );
}

function hasP06Pack007PostLookupGuardBeforeExposure(
  content: string,
  operation: P06Pack007Operation,
): boolean {
  const after = content
    .split(/\r?\n/)
    .slice(operation.line - 1, operation.line + 24)
    .join("\n");

  const guardMatch = after.match(
    /\bif\s*\([\s\S]{0,260}\b[A-Za-z_$][\w$]*\.(?:userId|user_id|ownerId|owner_id|tenantId|tenant_id|organizationId|organization_id|orgId|org_id|workspaceId|workspace_id|projectId|project_id|accountId|account_id)\s*!==?\s*(?:session\.user\.id|user\.id|currentUser\.id|authUser\.id|workspace\.id|organization\.id|org\.id|tenant\.id|account\.id|authorized[A-Za-z0-9_$]*\.id)[\s\S]{0,240}\b(?:return|throw)\b/i,
  );

  if (!guardMatch || typeof guardMatch.index !== "number") {
    return false;
  }

  const exposureIndex = after.search(
    /\b(?:Response\.json|return\s+[A-Za-z_$][\w$]*|\.update\s*\(|\.delete\s*\(|\.createSignedUrl\s*\(|\.download\s*\()/i,
  );

  return exposureIndex < 0 || guardMatch.index < exposureIndex;
}

function hasP06Pack007MiddlewareCoverage(
  file: ClassifiedFile,
  projectFiles?: readonly ClassifiedFile[],
): boolean {
  if (!projectFiles) {
    return false;
  }

  const normalizedRoute = normalizeP06FilePath(file);
  const routeSegments = normalizedRoute
    .split("/")
    .filter((segment) => !["src", "app", "api", "route.ts"].includes(segment))
    .map((segment) => segment.replace(/\[[^\]]+\]/g, ""))
    .filter(Boolean);

  return projectFiles.some((candidate) => {
    const path = normalizeP06FilePath(candidate);

    if (!path.endsWith("middleware.ts") && !path.endsWith("middleware.js")) {
      return false;
    }

    if (
      !/\b(?:requireOwnership|requireProjectAccess|requireOrgAccess|requireTenantAccess|authorizeObject|assertCanAccessResource|requireMembership)\s*\(/i.test(
        candidate.content,
      )
    ) {
      return false;
    }

    const matcherText = candidate.content;

    return routeSegments.some(
      (segment) => segment.length > 2 && matcherText.includes(segment),
    );
  });
}

function hasP06Pack007ValidProtection(
  file: ClassifiedFile,
  operation: P06Pack007Operation,
  projectFiles?: readonly ClassifiedFile[],
): boolean {
  const before = file.content.slice(0, operation.index);
  const operationContext = file.content.slice(
    Math.max(0, operation.index - THRESHOLD_260),
    Math.min(file.content.length, operation.index + THRESHOLD_700),
  );

  if (hasP06Pack007TrustedScope(operationContext)) {
    return true;
  }

  if (hasOwnershipScope(operationContext)) {
    return true;
  }

  if (
    /\b(?:isPublic|published|publicAccess)\s*:\s*true\b/i.test(
      operationContext,
    ) ||
    /\b(?:key|fileKey|path)\s*:\s*(?:`[^`]*\$\{\s*(?:session\.user\.id|user\.id|currentUser\.id|authUser\.id|workspace\.id|organization\.id|org\.id|tenant\.id|account\.id)\s*\}|(?:session\.user\.id|user\.id|currentUser\.id|authUser\.id|workspace\.id|organization\.id|org\.id|tenant\.id|account\.id)\s*\+)/i.test(
      operationContext,
    ) ||
    /\b(?:user_id|userId|owner_id|ownerId|tenant_id|tenantId|organization_id|organizationId|org_id|orgId|workspace_id|workspaceId|account_id|accountId)\s*=\s*\$\{?\s*(?:session\.user\.id|user\.id|currentUser\.id|authUser\.id|workspace\.id|organization\.id|org\.id|tenant\.id|account\.id)/i.test(
      operationContext,
    )
  ) {
    return true;
  }

  if (
    hasPostLookupOwnershipGuard(file.content, operation.index) ||
    hasPriorOwnedLookupForSameRequestId(file.content, operation.line) ||
    hasPriorOwnershipGuardHelperForSameRequestId(file.content, operation.line)
  ) {
    return true;
  }

  if (
    /\b(?:membership|member|permission|policy|access)\b/i.test(
      operationContext,
    ) &&
    /\b(?:userId|user_id)\s*:\s*(?:session\.user\.id|user\.id|currentUser\.id|authUser\.id)\b/i.test(
      operationContext,
    )
  ) {
    return true;
  }

  if (hasP06Pack007ValidGuardBefore(before)) {
    return true;
  }

  if (hasP06Pack007AdminRoleGuardBefore(before)) {
    return true;
  }

  if (hasP06Pack007PostLookupGuardBeforeExposure(file.content, operation)) {
    return true;
  }

  if (hasP06Pack007MiddlewareCoverage(file, projectFiles)) {
    return true;
  }

  return false;
}

function isP06Pack007AuthorizationLookupOnly(text: string): boolean {
  return (
    /\b(?:membership|member|permission|policy|role|access)\b/i.test(text) &&
    /\b(?:userId|user_id)\s*:\s*(?:session\.user\.id|user\.id|currentUser\.id|authUser\.id)\b/i.test(
      text,
    ) &&
    !/\b(?:Response\.json|return\s+[A-Za-z_$][\w$]*|\.update\s*\(|\.delete\s*\(|\.create\s*\(|\.upsert\s*\()/i.test(
      text,
    )
  );
}

function getP06Pack007OperationSnippet(content: string, index: number): string {
  const semicolonIndex = content.indexOf(";", index);
  const closeCallIndex = content.indexOf("\n      });", index);
  const endCandidates = [semicolonIndex, closeCallIndex]
    .filter((candidate) => candidate >= index)
    .sort((a, b) => a - b);
  const endIndex = endCandidates[0] ?? index + THRESHOLD_700;

  return content.slice(index, Math.min(content.length, endIndex + 1));
}

function isP06Pack007NonExecutableLine(lineText: string): boolean {
  const trimmed = lineText.trim();

  return (
    trimmed.startsWith("//") ||
    trimmed.startsWith("*") ||
    trimmed.startsWith("/*") ||
    trimmed.startsWith("\"") ||
    trimmed.startsWith("'") ||
    trimmed.startsWith("`") ||
    /^\/[^/]/.test(trimmed)
  );
}

function findP06Pack007Operation(
  file: ClassifiedFile,
): P06Pack007Operation | null {
  const content = file.content;

  for (const sinkPattern of P06_PACK007_SINK_PATTERNS) {
    sinkPattern.regex.lastIndex = 0;

    for (const match of content.matchAll(sinkPattern.regex)) {
      const index = match.index ?? 0;
      const line = lineForP06Index(content, index);
      const lineText = lineTextForP06Line(content, line);

      if (isP06Pack007NonExecutableLine(lineText)) {
        continue;
      }

      const sourceWindow = content.slice(
        Math.max(0, index - THRESHOLD_700),
        Math.min(content.length, index + THRESHOLD_1200),
      );
      const operationSnippet = getP06Pack007OperationSnippet(content, index);
      const aliases = collectP06Pack007RequestAliases(content, index);

      if (/\bstripe\.checkout\.sessions\.create\s*\(/i.test(operationSnippet)) {
        continue;
      }

      if (!hasP06Pack007RequestControlledId(operationSnippet, aliases)) {
        continue;
      }

      if (isP06Pack007AuthorizationLookupOnly(operationSnippet)) {
        continue;
      }

      const objectType = inferP06Pack007ObjectType(sourceWindow, file);
      const objectIdSource = inferP06Pack007ObjectIdSource(
        operationSnippet,
        aliases,
      );
      const severity = inferP06Pack007Severity(objectType, sinkPattern.sink);

      return {
        line,
        index,
        lineText,
        sourceWindow,
        surfaceType: inferP06Pack007SurfaceType(file),
        objectType,
        objectIdSource,
        sink: sinkPattern.sink,
        missingControl:
          "object-level authorization, ownership scope, trusted tenant/org scope, public/share token verification, or admin/system authorization before the sink",
        problem:
          "A request-controlled object identifier reaches a protected object read, mutation, download, signed URL, export, job, or provider action without a proven object-level authorization check before the sink.",
        recommendation:
          "Resolve the object through a trusted server-side ownership or membership scope, call a proven requireOwnership/requireProjectAccess/authorizeObject-style guard before the sink, or load the object and reject before returning or mutating it.",
        confidence: /service method/i.test(inferP06Pack007SurfaceType(file))
          ? "medium"
          : "high",
        severity,
      };
    }
  }

  return null;
}

function findP06Pack007ManualOperation(
  file: ClassifiedFile,
): P06Pack007Operation | null {
  const content = file.content;
  const unresolvedHelperRe =
    /\b(?:get|load|fetch|download|export|share|sign|start|delete|update|run|enqueue|create)[A-Za-z0-9_$]*(?:Project|Document|File|Repository|Repo|Installation|Scan|Finding|Report|Invoice|Payment|Object|Resource|Artifact|Workspace|Member|Invite)[A-Za-z0-9_$]*\s*\(([\s\S]{0,260})\)/gi;

  for (const match of content.matchAll(unresolvedHelperRe)) {
    const index = match.index ?? 0;
    const sourceWindow = content.slice(
      Math.max(0, index - THRESHOLD_260),
      Math.min(content.length, index + THRESHOLD_700),
    );
    const aliases = collectP06Pack007RequestAliases(content, index);

    if (!hasP06Pack007RequestControlledId(sourceWindow, aliases)) {
      continue;
    }

    const line = lineForP06Index(content, index);
    const objectType = inferP06Pack007ObjectType(sourceWindow, file);

    return {
      line,
      index,
      lineText: lineTextForP06Line(content, line),
      sourceWindow,
      surfaceType: inferP06Pack007SurfaceType(file),
      objectType,
      objectIdSource: inferP06Pack007ObjectIdSource(sourceWindow, aliases),
      sink: "unresolved object service or helper call",
      missingControl:
        "locally proven object-level authorization before the unresolved helper",
      problem:
        "A request-controlled object identifier is passed into an unresolved object access helper or service, and local analysis cannot prove the helper enforces ownership before protected work.",
      recommendation:
        "Verify that the helper scopes the object by trusted server-side ownership or membership data before it reads, mutates, downloads, signs, exports, shares, or enqueues work for the object.",
      confidence: "low",
      severity: "info",
    };
  }

  return null;
}

function routeCallsResolvedSafeObjectService(
  file: ClassifiedFile,
  projectFiles?: readonly ClassifiedFile[],
): boolean {
  if (!projectFiles) {
    return false;
  }

  return projectFiles.some(
    (candidate) =>
      routeActuallyUsesService(file, candidate) &&
      !serviceHasUnscopedIdLookupForRouteCall(file, candidate),
  );
}

function buildP06Pack007Evidence(
  file: ClassifiedFile,
  operation: P06Pack007Operation,
): string {
  return [
    `ruleId: ${P06_EXTERNAL_RULE_ID}`,
    `surface: ${file.path}`,
    `surfaceType: ${operation.surfaceType}`,
    `objectType: ${operation.objectType}`,
    `objectIdSource: ${operation.objectIdSource}`,
    `sink: ${operation.sink}`,
    `missingControl: ${operation.missingControl}`,
    `problem: ${operation.problem}`,
    `evidence: line ${operation.line}: ${operation.lineText || operation.sourceWindow.replace(/\s+/g, " ").trim().slice(0, THRESHOLD_240)}`,
    `severity: ${operation.severity}`,
    `confidence: ${operation.confidence}`,
    `recommendation: ${operation.recommendation}`,
  ].join("\n");
}

function buildP06Pack007Finding(
  file: ClassifiedFile,
  operation: P06Pack007Operation,
): AuditV2DetectionResult {
  const status: AuditV2DetectionResult["status"] =
    operation.confidence === "low" ? "low_confidence" : "found";

  return {
    status,
    patternId: "P06-V2",
    severity: operation.severity,
    line: operation.line,
    confidence: operation.confidence,
    evidence: buildP06Pack007Evidence(file, operation),
  };
}

function detectP06Pack007ObjectAccess(
  file: ClassifiedFile,
  projectFiles?: readonly ClassifiedFile[],
): AuditV2DetectionResult[] {
  if (!hasP06Pack007RequestSurface(file)) return [];
  if (isP06Pack007NonObjectRoute(file)) return [];

  const operation = findP06Pack007Operation(file);

  if (!operation) {
    const manualOperation = findP06Pack007ManualOperation(file);

    if (
      manualOperation &&
      !routeCallsResolvedSafeObjectService(file, projectFiles) &&
      !hasP06Pack007ValidProtection(file, manualOperation, projectFiles)
    ) {
      return [buildP06Pack007Finding(file, manualOperation)];
    }

    return [];
  }

  if (hasP06Pack007ValidProtection(file, operation, projectFiles)) {
    return [];
  }

  return [buildP06Pack007Finding(file, operation)];
}

function inferP06Pack007SeverityFromEvidence(
  finding: AuditV2DetectionResult,
): NonNullable<AuditV2DetectionResult["severity"]> {
  const evidence = finding.evidence ?? "";

  if (
    /billing|invoice|payment|api key|token|repository|installation|scan|report|file|storage|signed|delete|mutation/i.test(
      evidence,
    )
  ) {
    return "critical";
  }

  return "high";
}

function withP06Pack007ContractEvidence(
  file: ClassifiedFile,
  findings: AuditV2DetectionResult[],
): AuditV2DetectionResult[] {
  return findings.map((finding) => {
    const evidence = finding.evidence ?? "";

    if (evidence.includes(P06_EXTERNAL_RULE_ID)) {
      return finding;
    }

    const riskLine =
      lineTextForP06Line(file.content, finding.line) ||
      evidence.replace(/\s+/g, " ").trim().slice(0, THRESHOLD_240);

    const syntheticOperation: P06Pack007Operation = {
      line: finding.line,
      index: 0,
      lineText: riskLine,
      sourceWindow: evidence,
      surfaceType: inferP06Pack007SurfaceType(file),
      objectType: inferP06Pack007ObjectType(evidence, file),
      objectIdSource: inferP06Pack007ObjectIdSource(
        evidence,
        collectP06Pack007RequestAliases(file.content, file.content.length),
      ),
      sink: /service|helper/i.test(evidence)
        ? "reachable object service/helper access"
        : "database object read or mutation",
      missingControl:
        "object-level authorization or trusted ownership scope before the sink",
      problem:
        "A request-controlled object identifier reaches protected object access without a proven object-level authorization check before the sink.",
      recommendation:
        "Scope the lookup to the authenticated user, owner, tenant, organization, account, workspace, or call a proven object authorization helper before accessing the object.",
      confidence: finding.confidence,
      severity: finding.severity ?? inferP06Pack007SeverityFromEvidence(finding),
    };

    return {
      ...finding,
      severity: syntheticOperation.severity,
      evidence: `${evidence}\n${buildP06Pack007Evidence(file, syntheticOperation)}`,
    };
  });
}

function applyP06CandidateVerification(
  file: ClassifiedFile,
  findings: AuditV2DetectionResult[],
  deepContext?: AuditV2DeepAnalysisContext,
): AuditV2DetectionResult[] {
  return findings.filter((finding) =>
    confirmP06Candidate(
      buildP06ProvisionalCandidate(file, finding, deepContext),
    ),
  );
}

export const idorOwnershipV2Detector: AuditV2PatternDetector = {
  patternId: "P06-V2",

  detect(
    file: ClassifiedFile,
    projectFiles?: readonly ClassifiedFile[],
    deepContext?: AuditV2DeepAnalysisContext,
  ): AuditV2DetectionResult[] {
    if (file.content.trim().length === 0) return [];
    if (isP06Pack007SafeFile(file)) return [];
    if (!isRelevantRole(file)) return [];
    if (isExplicitlyGuardedE2ERoute(file)) return [];

    const verifiedFindings = applyP06CandidateVerification(
      file,
      dedupe([
        ...detectDirectLookup(file, deepContext),
        ...detectSameFileObjectLookupHelperFlow(file, deepContext),
        ...detectDirectServiceFunctionLookups(file, deepContext),
        ...detectRouteToUnscopedService(file, projectFiles, deepContext),
        ...detectObjectLookupHelperContext(file, deepContext),
      ]),
      deepContext,
    );

    if (verifiedFindings.length > 0) {
      return withP06Pack007ContractEvidence(file, verifiedFindings);
    }

    return detectP06Pack007ObjectAccess(file, projectFiles);
  },
};
