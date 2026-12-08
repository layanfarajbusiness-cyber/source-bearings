import { describe, expect, test } from "vitest";
import {
  collectPolicies,
  collectRlsEnabledTables,
  collectRlsForcedTables,
  collectTableStatements,
  inferPolicyCommand,
  inferPolicyRisks,
  inferTableRisks,
  isPermissiveAllAccessPolicy,
  normalizeSqlIdentifier,
  referencesAuthUid,
  referencesTenantScope,
  scanRlsPolicies,
  splitSqlStatements,
  stripSqlComments,
  type RlsPolicyStatement,
} from "@procli/audit/supabase/rls-policy-scanner";

describe("audit-v2 Supabase RLS policy scanner", () => {
  test("detects table without RLS enabled as critical", () => {
    const result = scanRlsPolicies(`
      create table public.posts (
        id uuid primary key,
        title text not null,
        user_id uuid not null
      );
    `);

    expect(result.risks).toHaveLength(1);
    expect(result.risks[0]).toMatchObject({
      kind: "rls_not_enabled",
      tableName: "posts",
      severity: "critical",
      confidence: "high",
    });

    expect(result.risks[0]?.reason).toContain("ENABLE ROW LEVEL SECURITY");
  });

  test("detects RLS enabled table without policy", () => {
    const result = scanRlsPolicies(`
      create table public.posts (
        id uuid primary key,
        title text not null,
        user_id uuid not null
      );

      alter table public.posts enable row level security;
    `);

    expect(result.risks).toHaveLength(1);
    expect(result.risks[0]).toMatchObject({
      kind: "rls_enabled_without_policy",
      tableName: "posts",
      severity: "high",
      confidence: "high",
    });
  });

  test("does not flag secure select policy scoped by auth.uid", () => {
    const result = scanRlsPolicies(`
      create table public.posts (
        id uuid primary key,
        title text not null,
        user_id uuid not null
      );

      alter table public.posts enable row level security;

      create policy "Users can read own posts"
      on public.posts
      for select
      using (auth.uid() = user_id);
    `);

    expect(result.risks).toEqual([]);
    expect(result.tables[0]).toMatchObject({
      tableName: "posts",
      rlsEnabled: true,
    });
    expect(result.tables[0]?.policies).toHaveLength(1);
  });

  test("does not flag secure insert policy with auth scope and with check", () => {
    const result = scanRlsPolicies(`
      create table public.posts (
        id uuid primary key,
        title text not null,
        user_id uuid not null
      );

      alter table public.posts enable row level security;

      create policy "Users can insert own posts"
      on public.posts
      for insert
      with check (auth.uid() = user_id);
    `);

    expect(result.risks).toEqual([]);
  });

  test("detects public access policy using true", () => {
    const result = scanRlsPolicies(`
      create table public.posts (
        id uuid primary key,
        title text not null
      );

      alter table public.posts enable row level security;

      create policy "Anyone can read posts"
      on public.posts
      for select
      using (true);
    `);

    expect(result.risks).toHaveLength(1);
    expect(result.risks[0]).toMatchObject({
      kind: "policy_allows_public_access",
      tableName: "posts",
      policyName: "Anyone can read posts",
      severity: "critical",
      confidence: "high",
    });
  });

  test("detects public write policy with check true", () => {
    const result = scanRlsPolicies(`
      create table public.posts (
        id uuid primary key,
        title text not null
      );

      alter table public.posts enable row level security;

      create policy "Anyone can insert posts"
      on public.posts
      for insert
      with check (true);
    `);

    expect(result.risks).toHaveLength(1);
    expect(result.risks[0]).toMatchObject({
      kind: "policy_allows_public_access",
      severity: "critical",
    });
  });

  test("detects policy missing auth or ownership scope", () => {
    const result = scanRlsPolicies(`
      create table public.posts (
        id uuid primary key,
        title text not null,
        category text
      );

      alter table public.posts enable row level security;

      create policy "Read published posts"
      on public.posts
      for select
      using (category = 'public');
    `);

    expect(result.risks).toHaveLength(1);
    expect(result.risks[0]).toMatchObject({
      kind: "policy_missing_auth_scope",
      tableName: "posts",
      severity: "high",
      confidence: "medium",
    });
  });

  test("detects write policy missing WITH CHECK", () => {
    const result = scanRlsPolicies(`
      create table public.posts (
        id uuid primary key,
        title text not null,
        user_id uuid not null
      );

      alter table public.posts enable row level security;

      create policy "Users can update own posts"
      on public.posts
      for update
      using (auth.uid() = user_id);
    `);

    expect(result.risks).toHaveLength(1);
    expect(result.risks[0]).toMatchObject({
      kind: "write_policy_missing_with_check",
      tableName: "posts",
      severity: "high",
      confidence: "high",
    });
  });

  test("detects tenant table policy missing tenant scope", () => {
    const result = scanRlsPolicies(`
      create table public.workspaces (
        id uuid primary key,
        name text not null
      );

      alter table public.workspaces enable row level security;

      create policy "Workspace members can read"
      on public.workspaces
      for select
      using (auth.uid() is not null);
    `);

    expect(result.risks.map((risk) => risk.kind)).toContain(
      "tenant_policy_missing_tenant_scope",
    );
  });

  test("does not flag tenant table when policy references organization scope", () => {
    const result = scanRlsPolicies(`
      create table public.workspace_members (
        id uuid primary key,
        workspace_id uuid not null,
        user_id uuid not null
      );

      alter table public.workspace_members enable row level security;

      create policy "Members can read workspace membership"
      on public.workspace_members
      for select
      using (auth.uid() = user_id and workspace_id is not null);
    `);

    expect(result.risks).toEqual([]);
  });

  test("collects table statements", () => {
    const tables = collectTableStatements(`
      create table public.posts (
        id uuid primary key
      );

      create table if not exists "public"."profiles" (
        id uuid primary key
      );
    `);

    expect(tables).toEqual([
      expect.objectContaining({
        tableName: "posts",
      }),
      expect.objectContaining({
        tableName: "profiles",
      }),
    ]);
  });

  test("collects RLS enabled tables", () => {
    const tables = collectRlsEnabledTables(`
      alter table public.posts enable row level security;
      alter table "public"."profiles" enable row level security;
    `);

    expect(tables.map((table) => table.tableName)).toEqual([
      "posts",
      "profiles",
    ]);
  });

  test("collects forced RLS tables", () => {
    const tables = collectRlsForcedTables(`
      alter table public.posts force row level security;
    `);

    expect(tables).toHaveLength(1);
    expect(tables[0]).toMatchObject({
      tableName: "posts",
    });
  });

  test("collects policy statements and metadata", () => {
    const policies = collectPolicies(`
      create policy "Users can read own posts"
      on public.posts
      for select
      using (auth.uid() = user_id);

      create policy insert_own_posts
      on public.posts
      for insert
      with check (auth.uid() = user_id);
    `);

    expect(policies).toHaveLength(2);

    expect(policies[0]).toMatchObject({
      tableName: "posts",
      policyName: "Users can read own posts",
      command: "select",
      hasUsingClause: true,
      hasWithCheckClause: false,
      referencesAuthUid: true,
      referencesTenantScope: true,
      isPermissiveAllAccess: false,
    });

    expect(policies[1]).toMatchObject({
      tableName: "posts",
      policyName: "insert_own_posts",
      command: "insert",
      hasUsingClause: false,
      hasWithCheckClause: true,
      referencesAuthUid: true,
      referencesTenantScope: true,
      isPermissiveAllAccess: false,
    });
  });

  test("infers policy command", () => {
    expect(
      inferPolicyCommand("create policy p on posts for select using (true)"),
    ).toBe("select");
    expect(
      inferPolicyCommand(
        "create policy p on posts for insert with check (true)",
      ),
    ).toBe("insert");
    expect(
      inferPolicyCommand("create policy p on posts for update using (true)"),
    ).toBe("update");
    expect(
      inferPolicyCommand("create policy p on posts for delete using (true)"),
    ).toBe("delete");
    expect(
      inferPolicyCommand("create policy p on posts for all using (true)"),
    ).toBe("all");
    expect(inferPolicyCommand("create policy p on posts using (true)")).toBe(
      "all",
    );
  });

  test("detects auth.uid references", () => {
    expect(referencesAuthUid("using (auth.uid() = user_id)")).toBe(true);
    expect(referencesAuthUid("using (AUTH.UID() = user_id)")).toBe(true);
    expect(referencesAuthUid("using (user_id is not null)")).toBe(false);
  });

  test("detects tenant and ownership scope references", () => {
    expect(referencesTenantScope("using (auth.uid() = user_id)")).toBe(true);
    expect(referencesTenantScope("using (owner_id = auth.uid())")).toBe(true);
    expect(
      referencesTenantScope("using (tenant_id = current_setting('tenant'))"),
    ).toBe(true);
    expect(referencesTenantScope("using (workspace_id is not null)")).toBe(
      true,
    );
    expect(referencesTenantScope("using (status = 'public')")).toBe(false);
  });

  test("detects permissive all access policies", () => {
    expect(isPermissiveAllAccessPolicy("using (true)")).toBe(true);
    expect(isPermissiveAllAccessPolicy("with check (true)")).toBe(true);
    expect(isPermissiveAllAccessPolicy("using (1 = 1)")).toBe(true);
    expect(isPermissiveAllAccessPolicy("with check (1=1)")).toBe(true);
    expect(isPermissiveAllAccessPolicy("using (auth.uid() = user_id)")).toBe(
      false,
    );
  });

  test("infers table risks directly", () => {
    const risks = inferTableRisks({
      tableName: "posts",
      rlsEnabled: false,
      rlsForced: false,
      policies: [],
      tableStatement: {
        tableName: "posts",
        line: 3,
        text: "create table posts (id uuid);",
      },
    });

    expect(risks).toHaveLength(1);
    expect(risks[0]).toMatchObject({
      kind: "rls_not_enabled",
      line: 3,
      severity: "critical",
    });
  });

  test("infers policy risks directly", () => {
    const policy: RlsPolicyStatement = {
      tableName: "posts",
      policyName: "unsafe_update",
      command: "update",
      line: 10,
      text: "create policy unsafe_update on posts for update using (status = 'public');",
      hasUsingClause: true,
      hasWithCheckClause: false,
      referencesAuthUid: false,
      referencesTenantScope: false,
      isPermissiveAllAccess: false,
    };

    const risks = inferPolicyRisks(policy);

    expect(risks.map((risk) => risk.kind)).toEqual(
      expect.arrayContaining([
        "policy_missing_auth_scope",
        "write_policy_missing_with_check",
      ]),
    );
  });

  test("splits SQL statements while respecting semicolons in strings", () => {
    const statements = splitSqlStatements(`
      create table posts (
        id uuid primary key,
        title text default 'hello; world'
      );

      alter table posts enable row level security;
    `);

    expect(statements).toHaveLength(2);
    expect(statements[0]?.text).toContain("hello; world");
    expect(statements[1]?.text).toContain("enable row level security");
  });

  test("strips SQL comments", () => {
    const stripped = stripSqlComments(`
      -- this table is old
      create table posts (
        id uuid primary key -- inline comment
      );

      /*
        ignored policy
      */
      alter table posts enable row level security;
    `);

    expect(stripped).not.toContain("this table is old");
    expect(stripped).not.toContain("inline comment");
    expect(stripped).not.toContain("ignored policy");
    expect(stripped).toContain("create table posts");
    expect(stripped).toContain("enable row level security");
  });

  test("normalizes SQL identifiers", () => {
    expect(normalizeSqlIdentifier("public.posts")).toBe("posts");
    expect(normalizeSqlIdentifier('"public"."posts"')).toBe("posts");
    expect(normalizeSqlIdentifier('"Posts"')).toBe("posts");
  });

  test("returns combined scan summary for multiple tables", () => {
    const result = scanRlsPolicies(`
      create table public.posts (
        id uuid primary key,
        user_id uuid not null
      );

      alter table public.posts enable row level security;

      create policy "Users can read own posts"
      on public.posts
      for select
      using (auth.uid() = user_id);

      create table public.comments (
        id uuid primary key,
        post_id uuid not null
      );
    `);

    expect(result.tables.map((table) => table.tableName)).toEqual([
      "comments",
      "posts",
    ]);

    expect(result.risks).toHaveLength(1);
    expect(result.risks[0]).toMatchObject({
      tableName: "comments",
      kind: "rls_not_enabled",
    });
  });
});
