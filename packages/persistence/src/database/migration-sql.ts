/**
 * A small structural reader for migration SQL.
 *
 * CI has no database, so the row-level-security policies cannot be executed
 * there. What *can* be checked without one is that every tenant-scoped table
 * declares a tenant column, enables and forces RLS, and carries an isolation
 * policy — and that the append-only tables have UPDATE and DELETE revoked.
 *
 * This is not a SQL parser and does not try to be. It reads the shapes this
 * repository's migrations actually use, and the contract test fails loudly if
 * a migration is written in a shape it cannot see, rather than passing by
 * silently matching nothing.
 *
 * It is emphatically not a substitute for running the policies. See
 * `tests/server/collaboration-rls-live.test.ts` for that.
 */

/** Strips line and block comments so a commented-out statement is not counted. */
export function stripSqlComments(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\n]*/g, " ");
}

function normalize(sql: string): string {
  return stripSqlComments(sql).replace(/\s+/g, " ").toLowerCase();
}

export interface ParsedTable {
  readonly name: string;
  readonly columns: string[];
  /** The raw text between the outermost parentheses, for constraint checks. */
  readonly body: string;
}

/**
 * Extracts `create table [if not exists] name ( ... )` definitions.
 *
 * Parenthesis depth is tracked so nested `check (...)` and composite keys do
 * not terminate the body early.
 */
export function parseCreateTables(sql: string): ParsedTable[] {
  const source = stripSqlComments(sql);
  const tables: ParsedTable[] = [];
  const header = /create\s+table\s+(?:if\s+not\s+exists\s+)?([a-z0-9_]+)\s*\(/gi;

  let match = header.exec(source);
  while (match !== null) {
    const name = match[1]!.toLowerCase();
    let depth = 1;
    let index = match.index + match[0].length;

    while (index < source.length && depth > 0) {
      const character = source[index];
      if (character === "(") depth += 1;
      else if (character === ")") depth -= 1;
      index += 1;
    }

    const body = source.slice(match.index + match[0].length, index - 1);
    tables.push({ name, body, columns: parseColumnNames(body) });

    header.lastIndex = index;
    match = header.exec(source);
  }

  return tables;
}

/** Top-level column names, skipping table constraints. */
function parseColumnNames(body: string): string[] {
  const columns: string[] = [];
  let depth = 0;
  let current = "";

  for (const character of body) {
    if (character === "(") depth += 1;
    if (character === ")") depth -= 1;

    if (character === "," && depth === 0) {
      columns.push(current);
      current = "";
      continue;
    }
    current += character;
  }
  columns.push(current);

  const constraintKeywords = ["primary", "unique", "foreign", "constraint", "check", "exclude"];

  return columns
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
    .map((entry) => entry.split(/\s+/)[0]!.toLowerCase())
    .filter((name) => !constraintKeywords.includes(name));
}

export function tablesWithRowLevelSecurityEnabled(sql: string): Set<string> {
  return collectAlterTargets(sql, /alter\s+table\s+([a-z0-9_]+)\s+enable\s+row\s+level\s+security/gi);
}

export function tablesWithRowLevelSecurityForced(sql: string): Set<string> {
  return collectAlterTargets(sql, /alter\s+table\s+([a-z0-9_]+)\s+force\s+row\s+level\s+security/gi);
}

function collectAlterTargets(sql: string, pattern: RegExp): Set<string> {
  const source = stripSqlComments(sql);
  const found = new Set<string>();

  let match = pattern.exec(source);
  while (match !== null) {
    found.add(match[1]!.toLowerCase());
    match = pattern.exec(source);
  }

  return found;
}

export type PolicyCommand = "all" | "select" | "insert" | "update" | "delete";

export interface ParsedPolicy {
  readonly name: string;
  readonly table: string;
  readonly definition: string;
  /** Defaults to "all" when the policy omits a FOR clause, as Postgres does. */
  readonly command: PolicyCommand;
  readonly hasWithCheck: boolean;
}

/**
 * True when this policy governs INSERT.
 *
 * Matters because Postgres falls back to the USING expression as the WITH CHECK
 * when none is given. A policy whose USING clause depends on a row that does
 * not exist yet — a membership authorising the user it is about to create —
 * then makes the insert impossible.
 */
export function governsInsert(policy: ParsedPolicy): boolean {
  return policy.command === "all" || policy.command === "insert";
}

export function parsePolicies(sql: string): ParsedPolicy[] {
  const source = stripSqlComments(sql);
  const policies: ParsedPolicy[] = [];
  const pattern = /create\s+policy\s+([a-z0-9_]+)\s+on\s+([a-z0-9_]+)([\s\S]*?);/gi;

  let match = pattern.exec(source);
  while (match !== null) {
    const definition = match[3]!.replace(/\s+/g, " ").trim().toLowerCase();
    const commandMatch = /\bfor\s+(all|select|insert|update|delete)\b/.exec(definition);

    policies.push({
      name: match[1]!.toLowerCase(),
      table: match[2]!.toLowerCase(),
      definition,
      command: (commandMatch?.[1] as PolicyCommand | undefined) ?? "all",
      hasWithCheck: definition.includes("with check"),
    });
    match = pattern.exec(source);
  }

  return policies;
}

/** Tables that have UPDATE and DELETE revoked somewhere in the migration set. */
export function tablesWithWritesRevoked(sql: string): Set<string> {
  const normalized = normalize(sql);
  const revoked = new Set<string>();
  const pattern = /revoke\s+update\s*,\s*delete\s+on\s+([a-z0-9_]+)/g;

  let match = pattern.exec(normalized);
  while (match !== null) {
    revoked.add(match[1]!);
    match = pattern.exec(normalized);
  }

  return revoked;
}

/** True when the SQL references the transaction-local tenant helper. */
export function usesTenantContextHelper(definition: string): boolean {
  return definition.includes("procli_current_tenant_id()");
}
