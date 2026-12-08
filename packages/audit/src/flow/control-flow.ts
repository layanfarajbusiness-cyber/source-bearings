import {
  Node,
  SyntaxKind,
  type CallExpression,
  type IfStatement,
  type Node as TsMorphNode,
  type SourceFile,
  type Statement,
} from "ts-morph";

import { classifyCallSemantics } from "./call-semantics";
const OWNERSHIP_CHECK_ID = "ownership_check";
const SIGNATURE_CHECK_ID = "signature_check";
const DATABASE_WRITE_ID = "database_write";
const PAYMENT_ACTION_ID = "payment_action";
const DATABASE_READ_ID = "database_read";
const EMAIL_SEND_ID = "email_send";
const SMS_SEND_ID = "sms_send";

const RATE_LIMIT_CHECK = "rate_limit_check";
const VALIDATION_CHECK = "validation_check";
const AUTH_CHECK_TEXT = "auth_check";
const ROLE_CHECK_TEXT = "role_check";
export type SecurityCheckKind =
  | "auth_check"
  | "role_check"
  | "validation_check"
  | "ownership_check"
  | "rate_limit_check"
  | "signature_check"
  | "unknown";

export type RiskyOperationKind =
  | "database_write"
  | "database_read"
  | "admin_operation"
  | "payment_action"
  | "email_send"
  | "sms_send"
  | "ai_call"
  | "file_upload"
  | "webhook_processing"
  | "unknown";

export type ControlFlowFinding = {
  riskyOperationKind: RiskyOperationKind;
  requiredCheckKind: SecurityCheckKind;
  hasRequiredCheckBefore: boolean;
  operationLine: number;
  checkLine?: number;
  confidence: "low" | "medium" | "high";
  reason: string;
  operationText: string;
  checkText?: string;
};

export type ControlFlowAnalysisResult = {
  filePath: string;
  findings: ControlFlowFinding[];
};

type RequiredCheckRule = {
  operationKind: RiskyOperationKind;
  requiredCheckKind: SecurityCheckKind;
};

const REQUIRED_CHECKS: RequiredCheckRule[] = [
  {
    operationKind: DATABASE_WRITE_ID,
    requiredCheckKind: VALIDATION_CHECK,
  },
  {
    operationKind: DATABASE_READ_ID,
    requiredCheckKind: OWNERSHIP_CHECK_ID,
  },
  {
    operationKind: "admin_operation",
    requiredCheckKind: ROLE_CHECK_TEXT,
  },
  {
    operationKind: PAYMENT_ACTION_ID,
    requiredCheckKind: AUTH_CHECK_TEXT,
  },
  {
    operationKind: EMAIL_SEND_ID,
    requiredCheckKind: RATE_LIMIT_CHECK,
  },
  {
    operationKind: SMS_SEND_ID,
    requiredCheckKind: RATE_LIMIT_CHECK,
  },
  {
    operationKind: "ai_call",
    requiredCheckKind: RATE_LIMIT_CHECK,
  },
  {
    operationKind: "file_upload",
    requiredCheckKind: VALIDATION_CHECK,
  },
  {
    operationKind: "webhook_processing",
    requiredCheckKind: SIGNATURE_CHECK_ID,
  },
];

const AUTH_CHECK_PATTERNS = [
  /\bauth\s*\(/,
  /\bgetAuth\s*\(/,
  /\bcurrentUser\s*\(/,
  /\bgetServerSession\s*\(/,
  /\brequireAuth\s*\(/,
  /\bverifyToken\s*\(/,
  /\bsession\.user\b/,
];

const ROLE_CHECK_PATTERNS = [
  /\bisAdmin\b/,
  /\bhasRole\s*\(/,
  /\bcheckRole\s*\(/,
  /\buser\.role\s*!?={1,2}\s*['"]admin['"]/,
  /\bsession\.user\.role\b/,
  /\bpublicMetadata\.role\b/,
  /\bprivateMetadata\.role\b/,
  /\bmetadata\.role\s*!?={1,2}\s*['"]admin['"]/,
];

const VALIDATION_CHECK_PATTERNS = [
  /\.parse\s*\(/,
  /\.safeParse\s*\(/,
  /\bvalidate\s*\(/,
  /\bvalidateInput\s*\(/,
  /\bvalidateRequest\s*\(/,
  /\bz\.object\s*\(/,
  /\byup\.object\s*\(/,
  /\bJoi\.object\s*\(/,
  /\bfile\.type\b/,
  /\bfile\.size\b/,
  /\ballowedTypes\b/,
  /\bmaxFileSize\b/,
  /\bMAX_FILE_SIZE\b/,
];

const OWNERSHIP_CHECK_PATTERNS = [
  /\buserId\b/,
  /\bownerId\b/,
  /\bowner_id\b/,
  /\buser_id\b/,
  /\btenantId\b/,
  /\btenant_id\b/,
  /\borganizationId\b/,
  /\borgId\b/,
  /\.eq\s*\(\s*['"](user_id|owner_id|tenant_id|organization_id|userId|ownerId|tenantId|organizationId)['"]/,
  /where\s*:\s*\{[^}]*\b(userId|ownerId|tenantId|organizationId|user_id|owner_id|tenant_id|organization_id)\b/s,
];

const RATE_LIMIT_CHECK_PATTERNS = [
  /\brateLimit\s*\(/,
  /\brateLimiter\s*\(/,
  /\brateLimiter\.check\s*\(/,
  /\bcheckRateLimit\s*\(/,
  /\bcheckIpRateLimit\s*\(/,
  /\bcheckUserRateLimit\s*\(/,
  /\bguardAiQuota\s*\(/,
  /\benforceUsageBudget\s*\(/,
  /\breserveGenerationCredit\s*\(/,
  /\bcheckUsageLimit\s*\(/,
  /\bwithQuotaGuard\s*\(/,
  /\buseRateLimit\s*\(/,
  /\blimitRequests\s*\(/,
  /\bthrottle\s*\(/,
  /\blimit\.check\s*\(/,
  /\bcheckQuota\s*\(/,
  /\bconsumeQuota\s*\(/,
  /\bredis\.incr\s*\(/,
  /\bRatelimit\b/,
  /\bslidingWindow\s*\(/,
  /\bfixedWindow\s*\(/,
];

const SIGNATURE_CHECK_PATTERNS = [
  /\bconstructEvent\s*\(/,
  /\bverifyWebhookSignature\s*\(/,
  /\bvalidateWebhookSignature\s*\(/,
  /\bwebhook\.verify\s*\(/,
  /\bstripe-signature\b/,
  /\bwebhook-signature\b/,
  /\bsignature\b.*\bverify\b/i,
];

export function analyzeControlFlow(
  sourceFile: SourceFile,
  input: { filePath: string },
): ControlFlowAnalysisResult {
  const findings: ControlFlowFinding[] = [];

  const functions = getFunctionLikeBlocks(sourceFile);

  for (const functionBlock of functions) {
    const operations = functionBlock.calls
      .map((call) => ({
        call,
        kind: inferRiskyOperationKind(call),
      }))
      .filter(
        (item): item is { call: CallExpression; kind: RiskyOperationKind } =>
          item.kind !== null,
      );

    for (const operation of operations) {
      const requiredCheckKind = getRequiredCheckForOperation(operation.kind);

      if (!requiredCheckKind) {
        continue;
      }

      const check = findRequiredCheckBefore(
        functionBlock.bodyTextBefore(operation.call),
        requiredCheckKind,
      );

      findings.push({
        riskyOperationKind: operation.kind,
        requiredCheckKind,
        hasRequiredCheckBefore: Boolean(check),
        operationLine: operation.call.getStartLineNumber(),
        checkLine: check?.line,
        confidence: check ? "high" : "medium",
        reason: check
          ? `${requiredCheckKind} appears before ${operation.kind}.`
          : `${operation.kind} appears without a visible ${requiredCheckKind} before it in the same function scope.`,
        operationText: operation.call.getText(),
        checkText: check?.text,
      });
    }
  }

  return {
    filePath: input.filePath,
    findings,
  };
}

export function hasSecurityCheckBefore(
  sourceFile: SourceFile,
  input: {
    operationLine: number;
    checkKind: SecurityCheckKind;
  },
): boolean {
  const textBeforeLine = sourceFile
    .getFullText()
    .split(/\r?\n/)
    .slice(0, Math.max(0, input.operationLine - 1))
    .join("\n");

  return Boolean(findRequiredCheckBefore(textBeforeLine, input.checkKind));
}

export function inferSecurityCheckKind(text: string): SecurityCheckKind | null {
  if (matchesAny(text, AUTH_CHECK_PATTERNS)) {
    return AUTH_CHECK_TEXT;
  }

  if (matchesAny(text, ROLE_CHECK_PATTERNS)) {
    return ROLE_CHECK_TEXT;
  }

  if (matchesAny(text, VALIDATION_CHECK_PATTERNS)) {
    return VALIDATION_CHECK;
  }

  if (matchesAny(text, OWNERSHIP_CHECK_PATTERNS)) {
    return OWNERSHIP_CHECK_ID;
  }

  if (matchesAny(text, RATE_LIMIT_CHECK_PATTERNS)) {
    return RATE_LIMIT_CHECK;
  }

  if (matchesAny(text, SIGNATURE_CHECK_PATTERNS)) {
    return SIGNATURE_CHECK_ID;
  }

  return null;
}

export function inferRiskyOperationKind(
  callExpression: CallExpression,
): RiskyOperationKind | null {
  const classification = classifyCallSemantics(callExpression);
  switch (classification.kind) {
    case "raw_sql":
      return DATABASE_WRITE_ID;
    case "ai_call":
      return "ai_call";
    case "payment_call":
      return PAYMENT_ACTION_ID;
    case "email_call":
      return EMAIL_SEND_ID;
    case "sms_call":
      return SMS_SEND_ID;
    case DATABASE_WRITE_ID:
      return DATABASE_WRITE_ID;
    case DATABASE_READ_ID:
    case "database_query":
      return DATABASE_READ_ID;
    default:
      return null;
  }
}

export function getRequiredCheckForOperation(
  operationKind: RiskyOperationKind,
): SecurityCheckKind | null {
  return (
    REQUIRED_CHECKS.find((rule) => rule.operationKind === operationKind)
      ?.requiredCheckKind ?? null
  );
}

function findRequiredCheckBefore(
  textBeforeOperation: string,
  checkKind: SecurityCheckKind,
): { line: number; text: string } | null {
  const lines = textBeforeOperation.split(/\r?\n/);

  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index];
    const detectedKind = inferSecurityCheckKind(line);

    if (detectedKind === checkKind) {
      return {
        line: index + 1,
        text: line.trim(),
      };
    }

    // Role checks imply auth intent in many real codebases, but auth does not imply role.
    if (checkKind === AUTH_CHECK_TEXT && detectedKind === ROLE_CHECK_TEXT) {
      return {
        line: index + 1,
        text: line.trim(),
      };
    }
  }

  return null;
}

function getFunctionLikeBlocks(sourceFile: SourceFile): Array<{
  node: TsMorphNode;
  calls: CallExpression[];
  bodyTextBefore: (node: TsMorphNode) => string;
}> {
  const blocks: Array<{
    node: TsMorphNode;
    calls: CallExpression[];
    bodyTextBefore: (node: TsMorphNode) => string;
  }> = [];

  const functionDeclarations = sourceFile.getFunctions();

  for (const fn of functionDeclarations) {
    const body = fn.getBody();

    if (!body) {
      continue;
    }

    blocks.push({
      node: fn,
      calls: body.getDescendantsOfKind(SyntaxKind.CallExpression),
      bodyTextBefore: (node) => getTextBetween(body, node),
    });
  }

  const arrowFunctions = sourceFile.getDescendantsOfKind(
    SyntaxKind.ArrowFunction,
  );

  for (const fn of arrowFunctions) {
    const body = fn.getBody();

    blocks.push({
      node: fn,
      calls: body.getDescendantsOfKind(SyntaxKind.CallExpression),
      bodyTextBefore: (node) => getTextBetween(body, node),
    });
  }

  // Fallback for top-level files and object-style configs.
  blocks.push({
    node: sourceFile,
    calls: sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression),
    bodyTextBefore: (node) => getTextBetween(sourceFile, node),
  });

  return blocks;
}

function getTextBetween(container: TsMorphNode, node: TsMorphNode): string {
  const containerStart = container.getStart();
  const nodeStart = node.getStart();
  const fullText = container.getSourceFile().getFullText();

  return fullText.slice(containerStart, nodeStart);
}

function matchesAny(text: string, patterns: RegExp[]): boolean {
  return patterns.some((pattern) => pattern.test(text));
}
