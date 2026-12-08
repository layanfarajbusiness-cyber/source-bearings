import {
  Node,
  SyntaxKind,
  type CallExpression,
  type ObjectLiteralExpression,
  type PropertyAssignment,
  type SourceFile,
} from "ts-morph";

export type OwnershipScopeKind =
  | "user_id"
  | "owner_id"
  | "tenant_id"
  | "organization_id"
  | "account_id"
  | "workspace_id"
  | "unknown";

export type OwnershipRiskKind =
  | "request_id_without_owner_scope"
  | "tenant_scope_missing"
  | "organization_scope_missing"
  | "direct_object_lookup"
  | "unknown";

export type OwnershipSignal = {
  kind: OwnershipScopeKind;
  line: number;
  text: string;
  confidence: "low" | "medium" | "high";
};

export type ObjectAccessSignal = {
  line: number;
  text: string;
  callName: string;
  usesRequestControlledId: boolean;
  hasOwnershipScope: boolean;
  ownershipKinds: OwnershipScopeKind[];
  confidence: "low" | "medium" | "high";
};

export type OwnershipRisk = {
  kind: OwnershipRiskKind;
  line: number;
  text: string;
  severity: "warning" | "high" | "critical";
  confidence: "low" | "medium" | "high";
  reason: string;
};

export type OwnershipModelAnalysisResult = {
  filePath: string;
  ownershipSignals: OwnershipSignal[];
  objectAccessSignals: ObjectAccessSignal[];
  risks: OwnershipRisk[];
  hasOwnershipSignal: boolean;
  hasHighConfidenceRisk: boolean;
};

const OWNERSHIP_FIELD_PATTERNS: Array<{
  kind: OwnershipScopeKind;
  patterns: RegExp[];
}> = [
  {
    kind: "user_id",
    patterns: [
      /\buserId\b/,
      /\buser_id\b/,
      /\bcreatedBy\b/,
      /\bauthorId\b/,
      /\bprofileId\b/,
    ],
  },
  {
    kind: "owner_id",
    patterns: [/\bownerId\b/, /\bowner_id\b/],
  },
  {
    kind: "tenant_id",
    patterns: [/\btenantId\b/, /\btenant_id\b/],
  },
  {
    kind: "organization_id",
    patterns: [
      /\borganizationId\b/,
      /\borganization_id\b/,
      /\borgId\b/,
      /\borg_id\b/,
    ],
  },
  {
    kind: "account_id",
    patterns: [/\baccountId\b/, /\baccount_id\b/],
  },
  {
    kind: "workspace_id",
    patterns: [/\bworkspaceId\b/, /\bworkspace_id\b/],
  },
];

const REQUEST_ID_PATTERNS = [
  /\bparams\.id\b/,
  /\bparams\.[a-zA-Z0-9_]*Id\b/,
  /\bsearchParams\.get\s*\(\s*['"][a-zA-Z0-9_]*id['"]\s*\)/i,
  /\bbody\.id\b/,
  /\bbody\.[a-zA-Z0-9_]*Id\b/,
  /\breq\.query\.id\b/,
  /\breq\.body\.id\b/,
  /\bformData\.get\s*\(\s*['"][a-zA-Z0-9_]*id['"]\s*\)/i,
];

const DIRECT_LOOKUP_CALL_PATTERNS = [
  /\.findUnique\s*\(/,
  /\.findFirst\s*\(/,
  /\.findMany\s*\(/,
  /\.select\s*\(/,
  /\.update\s*\(/,
  /\.delete\s*\(/,
  /\.deleteMany\s*\(/,
  /\.updateMany\s*\(/,
  /\.single\s*\(/,
  /\.maybeSingle\s*\(/,
];

const WRITE_CALL_PATTERNS = [
  /\.update\s*\(/,
  /\.delete\s*\(/,
  /\.deleteMany\s*\(/,
  /\.updateMany\s*\(/,
];

const SUPABASE_FILTER_PATTERNS = [
  /\.eq\s*\(\s*['"](user_id|owner_id|tenant_id|organization_id|userId|ownerId|tenantId|organizationId|workspaceId|workspace_id|accountId|account_id)['"]/,
  /\.match\s*\(\s*\{[^}]*\b(user_id|owner_id|tenant_id|organization_id|userId|ownerId|tenantId|organizationId|workspaceId|workspace_id|accountId|account_id)\b/s,
];

export function analyzeOwnershipModel(
  sourceFile: SourceFile,
  input: { filePath: string },
): OwnershipModelAnalysisResult {
  const ownershipSignals = collectOwnershipSignals(sourceFile);
  const objectAccessSignals = collectObjectAccessSignals(sourceFile);
  const risks = inferOwnershipRisks(objectAccessSignals);

  return {
    filePath: input.filePath,
    ownershipSignals,
    objectAccessSignals,
    risks,
    hasOwnershipSignal: ownershipSignals.length > 0,
    hasHighConfidenceRisk: risks.some((risk) => risk.confidence === "high"),
  };
}

export function collectOwnershipSignals(
  sourceFile: SourceFile,
): OwnershipSignal[] {
  const signals: OwnershipSignal[] = [];

  for (const call of sourceFile.getDescendantsOfKind(
    SyntaxKind.CallExpression,
  )) {
    const text = call.getText();
    const kinds = inferOwnershipKinds(text);

    for (const kind of kinds) {
      signals.push({
        kind,
        line: call.getStartLineNumber(),
        text,
        confidence: "high",
      });
    }
  }

  for (const objectLiteral of sourceFile.getDescendantsOfKind(
    SyntaxKind.ObjectLiteralExpression,
  )) {
    const kinds = inferOwnershipKinds(objectLiteral.getText());

    for (const kind of kinds) {
      signals.push({
        kind,
        line: objectLiteral.getStartLineNumber(),
        text: objectLiteral.getText(),
        confidence: "medium",
      });
    }
  }

  return dedupeOwnershipSignals(signals).sort((a, b) => a.line - b.line);
}

const TRUSTED_OWNERSHIP_VALUE_RE =
  /\b(?:session\.user|user|currentUser|authUser|workspace|ctx\.workspace|context\.workspace|organization|org|account|tenant|serverContext)\.[A-Za-z0-9_$]+\b/i;

const REQUEST_OBJECT_VALUE_RE =
  /\b(?:params|ctx\.params|context\.params|body|req\.body|requestBody|input|parsed)\.[A-Za-z0-9_$]*id\b/i;

const REQUEST_GETTER_VALUE_RE =
  /\b(?:searchParams|formData)\.get\s*\(\s*["'`][A-Za-z0-9_$-]*id["'`]\s*\)/i;

const OWNERSHIP_FIELD_NAME_RE =
  /\b(?:userId|user_id|ownerId|owner_id|tenantId|tenant_id|organizationId|organization_id|orgId|org_id|workspaceId|workspace_id|accountId|account_id|projectId|project_id|programId|program_id|createdBy|created_by|customerId|customer_id)\b/i;

function collectRequestIdAliasesBeforeCall(call: CallExpression): Set<string> {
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
        /^(?:params|ctx\.params|context\.params|body|req\.body|requestBody|input|parsed)\.[A-Za-z0-9_$]*id$/i.test(
          initializerText,
        ) ||
        /^(?:searchParams|formData)\.get\(["'`][A-Za-z0-9_$-]*id["'`]\)$/i.test(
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

    if (
      !/^(?:params|ctx\.params|context\.params|body|req\.body|requestBody|input|parsed)$/i.test(
        initializerText,
      )
    ) {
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

function callUsesRequestControlledId(
  call: CallExpression,
  effectiveText: string,
): boolean {
  if (
    REQUEST_OBJECT_VALUE_RE.test(effectiveText) ||
    REQUEST_GETTER_VALUE_RE.test(effectiveText)
  ) {
    return true;
  }

  const aliases = collectRequestIdAliasesBeforeCall(call);

  return [...aliases].some((alias) => {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    return new RegExp(String.raw`\b${escaped}\b`).test(effectiveText);
  });
}

function collectTrustedOwnershipAliasesBeforeCall(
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
        /^(?:userId|user_id|ownerId|owner_id|tenantId|tenant_id|organizationId|organization_id|orgId|org_id|workspaceId|workspace_id|accountId|account_id|projectId|project_id|programId|program_id|createdBy|created_by|customerId|customer_id)$/i.test(
          sourceName,
        )
      ) {
        aliases.add(localName);
      }
    }
  }
  return aliases;
}
function accessTextUsesTrustedOwnershipAlias(
  call: CallExpression,
  text: string,
): boolean {
  const aliases = collectTrustedOwnershipAliasesBeforeCall(call);
  for (const alias of aliases) {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const objectProperty = new RegExp(
      String.raw`${OWNERSHIP_FIELD_NAME_RE.source}\s*:\s*${escaped}\b`,
      "i",
    );
    const shorthandProperty = new RegExp(
      String.raw`(?:\{|,)\s*${escaped}\s*(?:,|\})`,
      "i",
    );
    const supabaseFilter = new RegExp(
      String.raw`\.eq\s*\(\s*["'\`]${OWNERSHIP_FIELD_NAME_RE.source}["'\`]\s*,\s*${escaped}\b`,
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
function hasTrustedOwnershipScopeInAccessText(
  call: CallExpression,
  text: string,
): boolean {
  const objectPropertyRe = new RegExp(
    String.raw`${OWNERSHIP_FIELD_NAME_RE.source}\s*:\s*${TRUSTED_OWNERSHIP_VALUE_RE.source}`,
    "i",
  );

  const supabaseFilterRe = new RegExp(
    String.raw`\.eq\s*\(\s*["'\`]${OWNERSHIP_FIELD_NAME_RE.source}["'\`]\s*,\s*${TRUSTED_OWNERSHIP_VALUE_RE.source}`,
    "i",
  );

  return (
    objectPropertyRe.test(text) ||
    supabaseFilterRe.test(text) ||
    accessTextUsesTrustedOwnershipAlias(call, text)
  );
}

export function collectObjectAccessSignals(
  sourceFile: SourceFile,
): ObjectAccessSignal[] {
  const signals: ObjectAccessSignal[] = [];

  for (const call of sourceFile.getDescendantsOfKind(
    SyntaxKind.CallExpression,
  )) {
    const callText = call.getText();
    const callName = call.getExpression().getText();

    if (!isObjectAccessCall(call)) {
      continue;
    }

    const surroundingChainText = getSurroundingCallChainText(call);
    const effectiveText = `${callText}\n${surroundingChainText}`;
    const ownershipKinds = inferOwnershipKinds(effectiveText);
    const usesRequestControlledId = callUsesRequestControlledId(
      call,
      effectiveText,
    );

    const hasOwnershipScope = hasTrustedOwnershipScopeInAccessText(
      call,
      effectiveText,
    );

    signals.push({
      line: call.getStartLineNumber(),
      text: effectiveText.trim(),
      callName,
      usesRequestControlledId,
      hasOwnershipScope,
      ownershipKinds,
      confidence: getObjectAccessConfidence({
        usesRequestControlledId,
        hasOwnershipScope,
        text: effectiveText,
      }),
    });
  }

  return dedupeObjectAccessSignals(signals).sort((a, b) => a.line - b.line);
}

export function hasOwnershipScopeBeforeLine(
  sourceFile: SourceFile,
  line: number,
): boolean {
  return collectOwnershipSignals(sourceFile).some(
    (signal) => signal.line < line && signal.confidence !== "low",
  );
}

export function hasOwnershipScopeInText(text: string): boolean {
  return inferOwnershipKinds(text).length > 0;
}

export function usesRequestControlledIdValue(text: string): boolean {
  return REQUEST_ID_PATTERNS.some((pattern) => pattern.test(text));
}

export function inferOwnershipKinds(text: string): OwnershipScopeKind[] {
  const kinds: OwnershipScopeKind[] = [];

  for (const group of OWNERSHIP_FIELD_PATTERNS) {
    if (group.patterns.some((pattern) => pattern.test(text))) {
      kinds.push(group.kind);
    }
  }

  return [...new Set(kinds)];
}

export function inferOwnershipRisks(
  objectAccessSignals: ObjectAccessSignal[],
): OwnershipRisk[] {
  const risks: OwnershipRisk[] = [];

  for (const signal of objectAccessSignals) {
    if (!signal.usesRequestControlledId) {
      continue;
    }

    if (signal.hasOwnershipScope) {
      continue;
    }

    risks.push({
      kind: getRiskKind(signal),
      line: signal.line,
      text: signal.text,
      severity: isWriteAccess(signal) ? "critical" : "high",
      confidence: signal.confidence,
      reason:
        "This object access uses an ID controlled by the request, but no visible user, owner, tenant, organization, account, or workspace scope is applied. This can allow IDOR-style access to another user's record.",
    });
  }

  return dedupeRisks(risks).sort((a, b) => a.line - b.line);
}

export function isObjectAccessCall(call: CallExpression): boolean {
  const callText = call.getText();
  const callName = call.getExpression().getText();

  if (DIRECT_LOOKUP_CALL_PATTERNS.some((pattern) => pattern.test(callName))) {
    return true;
  }

  return DIRECT_LOOKUP_CALL_PATTERNS.some((pattern) => pattern.test(callText));
}

export function isWriteAccess(signal: ObjectAccessSignal): boolean {
  return (
    signal.callName.includes(".update") ||
    signal.callName.includes(".delete") ||
    signal.callName.includes(".deleteMany") ||
    signal.callName.includes(".updateMany") ||
    WRITE_CALL_PATTERNS.some((pattern) => pattern.test(signal.text))
  );
}

function getRiskKind(signal: ObjectAccessSignal): OwnershipRiskKind {
  if (
    signal.callName.includes(".findUnique") ||
    signal.callName.includes(".single")
  ) {
    return "direct_object_lookup";
  }

  if (signal.text.includes("tenant")) {
    return "tenant_scope_missing";
  }

  if (signal.text.includes("organization") || signal.text.includes("org")) {
    return "organization_scope_missing";
  }

  return "request_id_without_owner_scope";
}

function getObjectAccessConfidence(input: {
  usesRequestControlledId: boolean;
  hasOwnershipScope: boolean;
  text: string;
}): "low" | "medium" | "high" {
  if (input.usesRequestControlledId && !input.hasOwnershipScope) {
    return "high";
  }

  if (input.usesRequestControlledId && input.hasOwnershipScope) {
    return "medium";
  }

  return "low";
}

function getSurroundingCallChainText(call: CallExpression): string {
  let current: Node = call;
  let bestText = call.getText();

  while (true) {
    const parent = current.getParent();

    if (!parent) {
      break;
    }

    if (
      Node.isCallExpression(parent) ||
      Node.isPropertyAccessExpression(parent) ||
      Node.isAwaitExpression(parent)
    ) {
      bestText = parent.getText();
      current = parent;
      continue;
    }

    break;
  }

  return bestText;
}

function dedupeOwnershipSignals(signals: OwnershipSignal[]): OwnershipSignal[] {
  const seen = new Set<string>();
  const deduped: OwnershipSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.kind}:${signal.line}:${signal.text}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    deduped.push(signal);
  }

  return deduped;
}

function dedupeObjectAccessSignals(
  signals: ObjectAccessSignal[],
): ObjectAccessSignal[] {
  const seen = new Set<string>();
  const deduped: ObjectAccessSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.callName}:${signal.line}:${signal.text}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    deduped.push(signal);
  }

  return deduped;
}

function dedupeRisks(risks: OwnershipRisk[]): OwnershipRisk[] {
  const seen = new Set<string>();
  const deduped: OwnershipRisk[] = [];

  for (const risk of risks) {
    const key = `${risk.kind}:${risk.line}:${risk.text}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    deduped.push(risk);
  }

  return deduped;
}

// Reserved for the next iteration: inspect `where: { ... }` more deeply.
export function getObjectLiteralPropertyText(
  objectLiteral: ObjectLiteralExpression,
  propertyName: string,
): string | null {
  for (const property of objectLiteral.getProperties()) {
    if (!Node.isPropertyAssignment(property)) {
      continue;
    }

    if (getPropertyName(property) !== propertyName) {
      continue;
    }

    return property.getInitializer()?.getText() ?? null;
  }

  return null;
}

function getPropertyName(property: PropertyAssignment): string {
  return property.getName().replace(/^['"]|['"]$/g, "");
}

export function hasSupabaseOwnershipFilter(text: string): boolean {
  return SUPABASE_FILTER_PATTERNS.some((pattern) => pattern.test(text));
}
