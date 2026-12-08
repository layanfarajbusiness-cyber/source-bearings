import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const file = (path: string): string => readFileSync(resolve(process.cwd(), path), 'utf8');

describe('SaaS security deployment contract', () => {
  test('web sends a verified Clerk bearer token and has no environment identity', () => {
    const client = file('apps/web/src/server/api-client.ts');
    expect(client).toMatch(/auth\(\).*getToken/s);
    expect(client).toMatch(/authorization.*Bearer/s);
    expect(client).not.toMatch(/PROCLI_(?:USER|TENANT)_ID/);
    expect(client).not.toMatch(/x-procli-(?:user|tenant)/i);
  });

  test('protected middleware keeps only explicit public endpoints public', () => {
    const middleware = file('apps/web/src/middleware.ts');
    expect(middleware).toContain('auth.protect({');
    expect(middleware).toContain('/sign-in(.*)');
    expect(middleware).not.toContain('/projects(.*)');
  });

  test('all new tenant tables force RLS and jobs use skip-locked leases', () => {
    const jobs = file('packages/persistence/src/database/migrations/020_security_ledgers_and_jobs.sql').toLowerCase();
    for (const table of ['procli_provider_repositories', 'procli_github_install_states', 'procli_security_audit_log', 'procli_rate_limit_windows', 'procli_jobs']) {
      expect(jobs).toContain(`alter table ${table} force row level security`);
    }
    expect(jobs).toContain('for update skip locked');
    expect(jobs).toContain('lease_expires_at');
    expect(jobs).toContain("then 'dead' else 'queued'");
    expect(jobs).toContain('procli_schema_migrations_append_only');
    expect(jobs).toContain('procli_security_audit_log_append_only');
  });

  test('core project, repository, API-key and finding relationships are tenant-composite', () => {
    const guards = file('packages/persistence/src/database/migrations/022_tenant_relationship_guards.sql').toLowerCase();
    for (const relation of ['procli_repositories_tenant_project_fk', 'procli_repository_snapshots_tenant_repo_fk', 'procli_usage_counters_tenant_key_fk', 'procli_finding_occurrences_tenant_issue_fk']) expect(guards).toContain(relation);
  });

  test('production images are non-root and copy pruned deploy output only', () => {
    for (const dockerfile of ['apps/web/Dockerfile', 'apps/api/Dockerfile', 'apps/worker/Dockerfile']) {
      const source = file(dockerfile);
      expect(source).toContain('USER node');
      expect(source).not.toMatch(/COPY --from=build[^\n]+\/repo\/packages/);
      expect(source).not.toMatch(/COPY --from=build[^\n]+\.env/);
    }
  });
});
