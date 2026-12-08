import {
  Node,
  type CallExpression,
  type IfStatement,
  type Node as TsMorphNode,
  type Statement,
} from "ts-morph";
const AUTH_CHECK_ID = "auth_check";
const ROLE_CHECK_ID = "role_check";
const DOMINATED_TEXT = "dominated";

const UNRESOLVED_TEXT = "unresolved";

export type SecurityCheckKind =
  | "auth_check"
  | "role_check"
  | "validation_check"
  | "ownership_check"
  | "rate_limit_check"
  | "signature_check"
  | "unknown";

export type PathAnalysisStatus =
  | "dominated"
  | "partial"
  | "absent"
  | "unreachable"
  | "unresolved";

export type PathAnalysisLimit =
  | "max_ancestor_depth"
  | "max_prior_statements"
  | "loop_boundary"
  | "callback_boundary"
  | "try_catch_boundary";

export type GuardDominanceAnalysis = {
  status: PathAnalysisStatus;
  confidence: "high" | "medium" | "low";
  checkLine?: number;
  checkText?: string;
  evidence: string[];
  limits: PathAnalysisLimit[];
};

export type GuardDominanceOptions = {
  maxAncestorDepth?: number;
  maxPriorStatements?: number;
};

const DEFAULT_MAX_ANCESTOR_DEPTH = 24;
const DEFAULT_MAX_PRIOR_STATEMENTS = 80;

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
  /\b(?:user|session\.user|publicMetadata|privateMetadata|metadata)\.role\s*={2,3}\s*['"]admin['"]/,
  /\bsession\.user\.role\b/,
  /\bpublicMetadata\.role\b/,
  /\bprivateMetadata\.role\b/,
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

export function analyzeGuardDominance(
  operation: CallExpression,
  requiredCheckKind: SecurityCheckKind,
  options: GuardDominanceOptions = {},
): GuardDominanceAnalysis {
  const maxAncestorDepth = options.maxAncestorDepth ?? DEFAULT_MAX_ANCESTOR_DEPTH;
  const maxPriorStatements = options.maxPriorStatements ?? DEFAULT_MAX_PRIOR_STATEMENTS;
  const limits: PathAnalysisLimit[] = [];
  const evidence: string[] = [];

  const operationLine = operation.getStartLineNumber();
  const operationText = compact(operation.getText());
  evidence.push(`Sink line ${operationLine}: ${operationText}`);

  const operationStatement = findContainingStatement(operation);

  if (!operationStatement) {
    return {
      status: UNRESOLVED_TEXT,
      confidence: "low",
      evidence: [
        ...evidence,
        "Analysis unresolved: sink is not inside a statement the bounded path model can inspect.",
      ],
      limits,
    };
  }

  const ancestorIfGuard = findDominatingAncestorIf(
    operation,
    requiredCheckKind,
    maxAncestorDepth,
    limits,
  );

  if (ancestorIfGuard) {
    return {
      status: DOMINATED_TEXT,
      confidence: "high",
      checkLine: ancestorIfGuard.getStartLineNumber(),
      checkText: compact(ancestorIfGuard.getExpression().getText()),
      evidence: [
        ...evidence,
        `Guard line ${ancestorIfGuard.getStartLineNumber()}: ${compact(ancestorIfGuard.getExpression().getText())}`,
        "Reachability: sink is nested inside the guarded branch, so the guard dominates this reachable path.",
      ],
      limits,
    };
  }

  const boundaryLimits = inspectUnsupportedBoundaries(operation, maxAncestorDepth);
  limits.push(...boundaryLimits);

  const blockStatements = getSiblingStatements(operationStatement);

  if (!blockStatements) {
    return {
      status: UNRESOLVED_TEXT,
      confidence: "low",
      evidence: [
        ...evidence,
        "Analysis unresolved: sink statement is outside a block with ordered sibling statements.",
      ],
      limits,
    };
  }

  const operationIndex = blockStatements.findIndex((statement) => statement === operationStatement);

  if (operationIndex < 0) {
    return {
      status: UNRESOLVED_TEXT,
      confidence: "low",
      evidence: [
        ...evidence,
        "Analysis unresolved: sink statement order could not be established.",
      ],
      limits,
    };
  }

  const priorStatements = blockStatements.slice(0, operationIndex);

  if (priorStatements.length > maxPriorStatements) {
    limits.push("max_prior_statements");
  }

  const boundedPriorStatements = priorStatements.slice(
    Math.max(0, priorStatements.length - maxPriorStatements),
  );

  const unreachable = findPriorUnconditionalExit(boundedPriorStatements);

  if (unreachable) {
    return {
      status: "unreachable",
      confidence: "low",
      checkLine: unreachable.getStartLineNumber(),
      checkText: compact(unreachable.getText()),
      evidence: [
        ...evidence,
        `Unreachable after line ${unreachable.getStartLineNumber()}: ${compact(unreachable.getText())}`,
        "Reachability: a prior unconditional return/throw exits before the sink.",
      ],
      limits,
    };
  }

  const dominatingCheck = findDominatingPriorCheck(
    boundedPriorStatements,
    requiredCheckKind,
  );

  if (dominatingCheck) {
    return {
      status: limits.length > 0 ? UNRESOLVED_TEXT : DOMINATED_TEXT,
      confidence: limits.length > 0 ? "medium" : "high",
      checkLine: dominatingCheck.getStartLineNumber(),
      checkText: compact(dominatingCheck.getText()),
      evidence: [
        ...evidence,
        `Guard/control line ${dominatingCheck.getStartLineNumber()}: ${compact(dominatingCheck.getText())}`,
        limits.length > 0
          ? `Reachability: guard appears before the sink, but bounded analysis hit ${limits.join(", ")}.`
          : "Reachability: guard/control statement appears in the same block before the sink and is not branch-local.",
      ],
      limits,
    };
  }

  const partialCheck = findPartialBranchCheck(boundedPriorStatements, requiredCheckKind);

  if (partialCheck) {
    return {
      status: "partial",
      confidence: "medium",
      checkLine: partialCheck.getStartLineNumber(),
      checkText: compact(partialCheck.getText()),
      evidence: [
        ...evidence,
        `Partial guard line ${partialCheck.getStartLineNumber()}: ${compact(partialCheck.getText())}`,
        "Reachability: guard exists only inside a prior branch and does not dominate the later sink.",
      ],
      limits,
    };
  }

  return {
    status: limits.length > 0 ? UNRESOLVED_TEXT : "absent",
    confidence: limits.length > 0 ? "low" : "medium",
    evidence: [
      ...evidence,
      limits.length > 0
        ? `Analysis unresolved: no dominating guard found before limits were reached (${limits.join(", ")}).`
        : "Reachability: no dominating guard/control statement was found before the sink in the analyzed path.",
    ],
    limits,
  };
}

export function inferPathSecurityCheckKind(text: string): SecurityCheckKind | null {
  if (matchesAny(text, AUTH_CHECK_PATTERNS)) return AUTH_CHECK_ID;
  if (matchesAny(text, ROLE_CHECK_PATTERNS)) return ROLE_CHECK_ID;
  if (matchesAny(text, VALIDATION_CHECK_PATTERNS)) return "validation_check";
  if (matchesAny(text, OWNERSHIP_CHECK_PATTERNS)) return "ownership_check";
  if (matchesAny(text, RATE_LIMIT_CHECK_PATTERNS)) return "rate_limit_check";
  if (matchesAny(text, SIGNATURE_CHECK_PATTERNS)) return "signature_check";
  return null;
}

function findContainingStatement(node: TsMorphNode): Statement | null {
  return node.getFirstAncestor((ancestor): ancestor is Statement =>
    isStatementNode(ancestor),
  ) ?? null;
}

function isStatementNode(node: TsMorphNode): node is Statement {
  return (
    Node.isBlock(node) === false &&
    (Node.isBreakStatement(node) ||
      Node.isContinueStatement(node) ||
      Node.isDebuggerStatement(node) ||
      Node.isDoStatement(node) ||
      Node.isEmptyStatement(node) ||
      Node.isExpressionStatement(node) ||
      Node.isForInStatement(node) ||
      Node.isForOfStatement(node) ||
      Node.isForStatement(node) ||
      Node.isIfStatement(node) ||
      Node.isLabeledStatement(node) ||
      Node.isReturnStatement(node) ||
      Node.isSwitchStatement(node) ||
      Node.isThrowStatement(node) ||
      Node.isTryStatement(node) ||
      Node.isVariableStatement(node) ||
      Node.isWhileStatement(node))
  );
}

function getSiblingStatements(statement: Statement): Statement[] | null {
  const parent = statement.getParent();

  if (Node.isBlock(parent) || Node.isSourceFile(parent)) {
    return parent.getStatements();
  }

  if (Node.isCaseClause(parent) || Node.isDefaultClause(parent)) {
    return parent.getStatements();
  }

  return null;
}

function findDominatingAncestorIf(
  operation: CallExpression,
  requiredCheckKind: SecurityCheckKind,
  maxAncestorDepth: number,
  limits: PathAnalysisLimit[],
): IfStatement | null {
  let depth = 0;
  let current: TsMorphNode | undefined = operation;

  while (current && depth <= maxAncestorDepth) {
    const parent = current.getParent();
    if (!parent) break;

    if (Node.isIfStatement(parent)) {
      const kind = inferPathSecurityCheckKind(parent.getExpression().getText());

      if (securityKindsMatch(kind, requiredCheckKind)) {
        return parent;
      }
    }

    current = parent;
    depth += 1;
  }

  if (depth > maxAncestorDepth) {
    limits.push("max_ancestor_depth");
  }

  return null;
}

function inspectUnsupportedBoundaries(
  operation: CallExpression,
  maxAncestorDepth: number,
): PathAnalysisLimit[] {
  const limits: PathAnalysisLimit[] = [];
  let depth = 0;
  let current: TsMorphNode | undefined = operation;

  while (current && depth <= maxAncestorDepth) {
    const parent = current.getParent();
    if (!parent) break;

    if (Node.isForStatement(parent) || Node.isForInStatement(parent) || Node.isForOfStatement(parent) || Node.isWhileStatement(parent) || Node.isDoStatement(parent)) {
      pushUnique(limits, "loop_boundary");
    }

    if (Node.isTryStatement(parent) || Node.isCatchClause(parent)) {
      pushUnique(limits, "try_catch_boundary");
    }

    if (Node.isArrowFunction(parent) || Node.isFunctionExpression(parent)) {
      const maybeCall = parent.getParent();
      if (maybeCall && !Node.isVariableDeclaration(maybeCall)) {
        pushUnique(limits, "callback_boundary");
      }
    }

    current = parent;
    depth += 1;
  }

  return limits;
}

function findPriorUnconditionalExit(statements: Statement[]): Statement | null {
  for (const statement of statements) {
    if (Node.isReturnStatement(statement) || Node.isThrowStatement(statement)) {
      return statement;
    }
  }

  return null;
}

function findDominatingPriorCheck(
  statements: Statement[],
  requiredCheckKind: SecurityCheckKind,
): Statement | null {
  for (let index = statements.length - 1; index >= 0; index -= 1) {
    const statement = statements[index];

    if (!statement) continue;
    if (Node.isIfStatement(statement)) continue;

    const kind = inferPathSecurityCheckKind(statement.getText());

    if (securityKindsMatch(kind, requiredCheckKind)) {
      return statement;
    }
  }

  return null;
}

function findPartialBranchCheck(
  statements: Statement[],
  requiredCheckKind: SecurityCheckKind,
): Statement | null {
  for (let index = statements.length - 1; index >= 0; index -= 1) {
    const statement = statements[index];

    if (!statement) continue;
    if (!Node.isIfStatement(statement)) continue;

    const descendants = statement.getDescendants();

    if (descendants.some((node) => securityKindsMatch(inferPathSecurityCheckKind(node.getText()), requiredCheckKind))) {
      return statement;
    }
  }

  return null;
}

function securityKindsMatch(
  detected: SecurityCheckKind | null,
  required: SecurityCheckKind,
): boolean {
  if (detected === required) return true;
  return required === AUTH_CHECK_ID && detected === ROLE_CHECK_ID;
}

function matchesAny(text: string, patterns: RegExp[]): boolean {
  return patterns.some((pattern) => pattern.test(text));
}

function compact(text: string): string {
  const value = text.replace(/\s+/g, " ").trim();
  return value.length <= 180 ? value : `${value.slice(0, 177)}...`;
}

function pushUnique<T>(items: T[], item: T): void {
  if (!items.includes(item)) {
    items.push(item);
  }
}
