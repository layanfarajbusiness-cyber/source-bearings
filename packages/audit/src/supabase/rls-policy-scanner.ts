import { normalizeSqlIdentifier as normalizeSharedSqlIdentifier } from "./shared/sql-normalization";
const CRITICAL_TEXT = "critical";

export type RlsTableStatement = {
  tableName: string;
  line: number;
  text: string;
};

export type RlsPolicyStatement = {
  tableName: string;
  policyName: string;
  command: "select" | "insert" | "update" | "delete" | "all" | "unknown";
  line: number;
  text: string;
  hasUsingClause: boolean;
  hasWithCheckClause: boolean;
  referencesAuthUid: boolean;
  referencesTenantScope: boolean;
  isPermissiveAllAccess: boolean;
};

export type RlsTableAnalysis = {
  tableName: string;
  rlsEnabled: boolean;
  rlsForced: boolean;
  policies: RlsPolicyStatement[];
  risks: RlsRisk[];
};

export type RlsRiskKind =
  | "rls_not_enabled"
  | "rls_enabled_without_policy"
  | "policy_allows_public_access"
  | "policy_missing_auth_scope"
  | "write_policy_missing_with_check"
  | "tenant_policy_missing_tenant_scope";

export type RlsRisk = {
  kind: RlsRiskKind;
  tableName: string;
  policyName?: string;
  severity: "critical" | "high" | "warning" | "info";
  confidence: "high" | "medium" | "low";
  line: number;
  text: string;
  reason: string;
};

export type RlsPolicyScanResult = {
  tables: RlsTableAnalysis[];
  risks: RlsRisk[];
};

const WRITE_COMMANDS = new Set(["insert", "update", "all"]);

export function scanRlsPolicies(sql: string): RlsPolicyScanResult {
  const normalizedSql = stripSqlComments(sql);
  const tableStatements = collectTableStatements(normalizedSql);
  const enabledTables = collectRlsEnabledTables(normalizedSql);
  const forcedTables = collectRlsForcedTables(normalizedSql);
  const policies = collectPolicies(normalizedSql);

  const tableNames = new Set<string>([
    ...tableStatements.map((table) => table.tableName),
    ...enabledTables.map((table) => table.tableName),
    ...forcedTables.map((table) => table.tableName),
    ...policies.map((policy) => policy.tableName),
  ]);

  const tables = [...tableNames].sort().map((tableName): RlsTableAnalysis => {
    const tablePolicyList = policies.filter(
      (policy) => policy.tableName === tableName,
    );

    const rlsEnabled = enabledTables.some(
      (table) => table.tableName === tableName,
    );
    const rlsForced = forcedTables.some(
      (table) => table.tableName === tableName,
    );
    const tableStatement =
      tableStatements.find((table) => table.tableName === tableName) ??
      enabledTables.find((table) => table.tableName === tableName) ??
      forcedTables.find((table) => table.tableName === tableName);

    const risks = inferTableRisks({
      tableName,
      rlsEnabled,
      rlsForced,
      policies: tablePolicyList,
      tableStatement,
    });

    return {
      tableName,
      rlsEnabled,
      rlsForced,
      policies: tablePolicyList,
      risks,
    };
  });

  return {
    tables,
    risks: tables.flatMap((table) => table.risks),
  };
}

export function collectTableStatements(sql: string): RlsTableStatement[] {
  const statements = splitSqlStatements(sql);
  const tables: RlsTableStatement[] = [];

  for (const statement of statements) {
    const match =
      /\bcreate\s+table\s+(?:if\s+not\s+exists\s+)?("?[\w.-]+"?(?:\."?[\w.-]+"?)?)/i.exec(
        statement.text,
      );

    if (!match?.[1]) {
      continue;
    }

    tables.push({
      tableName: normalizeSqlIdentifier(match[1]),
      line: statement.line,
      text: statement.text.trim(),
    });
  }

  return dedupeByTableAndLine(tables);
}

export function collectRlsEnabledTables(sql: string): RlsTableStatement[] {
  const statements = splitSqlStatements(sql);
  const tables: RlsTableStatement[] = [];

  for (const statement of statements) {
    const match =
      /\balter\s+table\s+("?[\w.-]+"?(?:\."?[\w.-]+"?)?)\s+enable\s+row\s+level\s+security\b/i.exec(
        statement.text,
      );

    if (!match?.[1]) {
      continue;
    }

    tables.push({
      tableName: normalizeSqlIdentifier(match[1]),
      line: statement.line,
      text: statement.text.trim(),
    });
  }

  return dedupeByTableAndLine(tables);
}

export function collectRlsForcedTables(sql: string): RlsTableStatement[] {
  const statements = splitSqlStatements(sql);
  const tables: RlsTableStatement[] = [];

  for (const statement of statements) {
    const match =
      /\balter\s+table\s+("?[\w.-]+"?(?:\."?[\w.-]+"?)?)\s+force\s+row\s+level\s+security\b/i.exec(
        statement.text,
      );

    if (!match?.[1]) {
      continue;
    }

    tables.push({
      tableName: normalizeSqlIdentifier(match[1]),
      line: statement.line,
      text: statement.text.trim(),
    });
  }

  return dedupeByTableAndLine(tables);
}

export function collectPolicies(sql: string): RlsPolicyStatement[] {
  const statements = splitSqlStatements(sql);
  const policies: RlsPolicyStatement[] = [];

  for (const statement of statements) {
    const policyMatch =
      /\bcreate\s+policy\s+(?:"([^"]+)"|([\w.-]+))\s+on\s+("?[\w.-]+"?(?:\."?[\w.-]+"?)?)/i.exec(
        statement.text,
      );

    if (!policyMatch?.[3]) {
      continue;
    }

    const policyName = policyMatch[1] ?? policyMatch[2] ?? "unnamed_policy";
    const tableName = normalizeSqlIdentifier(policyMatch[3]);
    const command = inferPolicyCommand(statement.text);
    const compactText = statement.text.trim();

    policies.push({
      tableName,
      policyName,
      command,
      line: statement.line,
      text: compactText,
      hasUsingClause: /\busing\s*\(/i.test(compactText),
      hasWithCheckClause: /\bwith\s+check\s*\(/i.test(compactText),
      referencesAuthUid: referencesAuthUid(compactText),
      referencesTenantScope: referencesTenantScope(compactText),
      isPermissiveAllAccess: isPermissiveAllAccessPolicy(compactText),
    });
  }

  return policies.sort(
    (a, b) =>
      a.tableName.localeCompare(b.tableName) ||
      a.line - b.line ||
      a.policyName.localeCompare(b.policyName),
  );
}

export function inferTableRisks(input: {
  tableName: string;
  rlsEnabled: boolean;
  rlsForced: boolean;
  policies: RlsPolicyStatement[];
  tableStatement?: RlsTableStatement;
}): RlsRisk[] {
  const risks: RlsRisk[] = [];

  const tableLine = input.tableStatement?.line ?? input.policies[0]?.line ?? 1;
  const tableText = input.tableStatement?.text ?? input.tableName;

  if (!input.rlsEnabled) {
    risks.push({
      kind: "rls_not_enabled",
      tableName: input.tableName,
      severity: CRITICAL_TEXT,
      confidence: "high",
      line: tableLine,
      text: tableText,
      reason:
        "The table is present in SQL migrations, but no ENABLE ROW LEVEL SECURITY statement was found for it.",
    });

    return risks;
  }

  if (input.policies.length === 0) {
    risks.push({
      kind: "rls_enabled_without_policy",
      tableName: input.tableName,
      severity: "high",
      confidence: "high",
      line: tableLine,
      text: tableText,
      reason:
        "Row Level Security is enabled, but no policy was found. This may block legitimate access or indicate incomplete security design.",
    });

    return risks;
  }

  for (const policy of input.policies) {
    risks.push(...inferPolicyRisks(policy));
  }

  return risks;
}

export function inferPolicyRisks(policy: RlsPolicyStatement): RlsRisk[] {
  const risks: RlsRisk[] = [];

  if (policy.isPermissiveAllAccess) {
    risks.push({
      kind: "policy_allows_public_access",
      tableName: policy.tableName,
      policyName: policy.policyName,
      severity: CRITICAL_TEXT,
      confidence: "high",
      line: policy.line,
      text: policy.text,
      reason:
        "The policy appears to allow broad access with USING (true), WITH CHECK (true), or a similar always-true condition.",
    });

    return risks;
  }

  if (!policy.referencesAuthUid && !policy.referencesTenantScope) {
    risks.push({
      kind: "policy_missing_auth_scope",
      tableName: policy.tableName,
      policyName: policy.policyName,
      severity: "high",
      confidence: "medium",
      line: policy.line,
      text: policy.text,
      reason:
        "The policy does not visibly reference auth.uid(), user_id, owner_id, tenant_id, organization_id, workspace_id, or another ownership scope.",
    });
  }

  if (WRITE_COMMANDS.has(policy.command) && !policy.hasWithCheckClause) {
    risks.push({
      kind: "write_policy_missing_with_check",
      tableName: policy.tableName,
      policyName: policy.policyName,
      severity: "high",
      confidence: "high",
      line: policy.line,
      text: policy.text,
      reason:
        "Insert/update/all policies should normally include WITH CHECK so users cannot write rows outside their allowed ownership scope.",
    });
  }

  if (looksTenantTable(policy.tableName) && !policy.referencesTenantScope) {
    risks.push({
      kind: "tenant_policy_missing_tenant_scope",
      tableName: policy.tableName,
      policyName: policy.policyName,
      severity: "high",
      confidence: "medium",
      line: policy.line,
      text: policy.text,
      reason:
        "The table appears tenant/workspace/organization related, but the policy does not visibly include a tenant or organization scope.",
    });
  }

  return risks;
}

export function referencesAuthUid(text: string): boolean {
  return /\bauth\.uid\s*\(\s*\)/i.test(text);
}

export function referencesTenantScope(text: string): boolean {
  return /\b(user_id|userid|owner_id|ownerid|account_id|accountid|tenant_id|tenantid|org_id|orgid|organization_id|organizationid|workspace_id|workspaceid|team_id|teamid)\b/i.test(
    text,
  );
}

export function isPermissiveAllAccessPolicy(text: string): boolean {
  const compact = text.replace(/\s+/g, " ").toLowerCase();

  return (
    /\busing\s*\(\s*true\s*\)/i.test(compact) ||
    /\bwith\s+check\s*\(\s*true\s*\)/i.test(compact) ||
    /\busing\s*\(\s*1\s*=\s*1\s*\)/i.test(compact) ||
    /\bwith\s+check\s*\(\s*1\s*=\s*1\s*\)/i.test(compact)
  );
}

export function inferPolicyCommand(
  policySql: string,
): RlsPolicyStatement["command"] {
  const match = /\bfor\s+(select|insert|update|delete|all)\b/i.exec(policySql);

  if (!match?.[1]) {
    return "all";
  }

  const command = match[1].toLowerCase();

  if (
    command === "select" ||
    command === "insert" ||
    command === "update" ||
    command === "delete" ||
    command === "all"
  ) {
    return command;
  }

  return "unknown";
}

export function splitSqlStatements(sql: string): Array<{
  text: string;
  line: number;
}> {
  const statements: Array<{ text: string; line: number }> = [];
  let current = "";
  let statementStartLine = 1;
  let line = 1;
  let inSingleQuote = false;
  let inDoubleQuote = false;

  for (let index = 0; index < sql.length; index += 1) {
    const char = sql[index] ?? "";
    const next = sql[index + 1] ?? "";

    if (char === "\n") {
      line += 1;
    }

    if (char === "'" && !inDoubleQuote) {
      inSingleQuote = !inSingleQuote;
    }

    if (char === '"' && !inSingleQuote) {
      inDoubleQuote = !inDoubleQuote;
    }

    current += char;

    if (char === ";" && !inSingleQuote && !inDoubleQuote) {
      const text = current.trim();

      if (text.length > 0) {
        statements.push({
          text,
          line: statementStartLine,
        });
      }

      current = "";
      statementStartLine = line + (next === "\n" ? 1 : 0);
    }
  }

  const remainder = current.trim();

  if (remainder.length > 0) {
    statements.push({
      text: remainder,
      line: statementStartLine,
    });
  }

  return statements;
}

export function stripSqlComments(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split(/\r?\n/)
    .map((line) => line.replace(/--.*$/g, ""))
    .join("\n");
}

function looksTenantTable(tableName: string): boolean {
  return /\b(tenant|organization|workspace|team|account|project)s?\b/i.test(
    tableName,
  );
}

function dedupeByTableAndLine<T extends RlsTableStatement>(items: T[]): T[] {
  const seen = new Set<string>();
  const result: T[] = [];

  for (const item of items) {
    const key = `${item.tableName}:${item.line}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    result.push(item);
  }

  return result.sort(
    (a, b) => a.tableName.localeCompare(b.tableName) || a.line - b.line,
  );
}

export const normalizeSqlIdentifier = normalizeSharedSqlIdentifier;
