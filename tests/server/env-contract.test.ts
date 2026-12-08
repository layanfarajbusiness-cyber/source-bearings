import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

function source(path: string): string { return readFileSync(resolve(path), 'utf8'); }
function names(path: string): Set<string> {
  return new Set(source(path).split(/\r?\n/).map((line) => /^\s*#?\s*([A-Z][A-Z0-9_]*)=/.exec(line)?.[1]).filter((name): name is string => Boolean(name)));
}

describe('environment examples stay synchronized with runtime validation', () => {
  test('API example covers every validated or explicitly obsolete variable', () => {
    const expected = new Set([
      'NODE_ENV','PROCLI_STORE_MODE','HOST','PORT','DATABASE_URL','PROCLI_WEB_ORIGIN','CLERK_AUTHORIZED_PARTIES',
      'PROCLI_DAILY_LIMIT','PROCLI_MONTHLY_LIMIT','PROCLI_MAX_PAYLOAD_MB','PROCLI_DB_MAX_CONNECTIONS',
      'PROCLI_DB_CONNECTION_TIMEOUT_MS','PROCLI_DB_STATEMENT_TIMEOUT_MS','PROCLI_REQUEST_TIMEOUT_MS',
      'PROCLI_AUDIT_MAX_FILE_BYTES','PROCLI_SERVER_ENGINE_MODE','CLERK_SECRET_KEY','CLERK_WEBHOOK_SIGNING_SECRET',
      'GITHUB_WEBHOOK_SECRET','PROCLI_KEY_PEPPER','CLERK_JWT_KEY','GITHUB_APP_SLUG','GITHUB_APP_ID',
      'GITHUB_APP_PRIVATE_KEY_BASE64','GITHUB_APP_PRIVATE_KEY','PROCLI_SERVER_PORT','PROCLI_DASHBOARD_SECRET',
      'PROCLI_MANIFEST_ENGINEERING_SECRET','PROCLI_MANIFEST_CLIENT_SECRET','PROCLI_ADMIN_SECRET','PROCLI_ONBOARDING_SECRET',
      'PROCLI_SCAN_MAX_ARCHIVE_BYTES','PROCLI_SCAN_MAX_EXTRACTED_BYTES','PROCLI_SCAN_MAX_EXTRACTED_FILES',
      'PROCLI_SCAN_MAX_COMPRESSION_RATIO','PROCLI_QUALITY_DISABLE_RULES',
      'PROCLI_PREVIEW_MODE','PROCLI_PREVIEW_SECRET','PROCLI_DATABASE_PASSWORD',
      'PROCLI_WORKSPACE_RUNS_INLINE',
    ]);
    expect(names('apps/api/.env.example')).toEqual(expected);
    // Both sources, because the preview gate is validated in its own module.
    // Reading only runtime.ts would let a variable the API refuses to start
    // without go undocumented while this test still passed.
    const runtime = source('apps/api/src/bootstrap/env/runtime.ts') + source('apps/api/src/auth/preview-access.ts');
    for (const name of [...expected].filter((name) => !name.startsWith('PROCLI_MANIFEST_') && !['PROCLI_DASHBOARD_SECRET','PROCLI_ADMIN_SECRET','PROCLI_ONBOARDING_SECRET','PROCLI_SCAN_MAX_ARCHIVE_BYTES','PROCLI_SCAN_MAX_EXTRACTED_BYTES','PROCLI_SCAN_MAX_EXTRACTED_FILES','PROCLI_SCAN_MAX_COMPRESSION_RATIO'].includes(name))) expect(runtime).toContain(name);
  });

  test('worker and operator examples have no undocumented variables', () => {
    const expected = new Set([
      'NODE_ENV','PROCLI_STORE_MODE','DATABASE_URL',
      'PROCLI_WORKER_POLL_INTERVAL_MS','PROCLI_WORKER_LEASE_SECONDS','PROCLI_WORKER_GLOBAL_CONCURRENCY',
      'PROCLI_WORKER_TENANT_CONCURRENCY','PROCLI_DB_MAX_CONNECTIONS','PROCLI_WORKER_ID',
      'GITHUB_APP_SLUG','GITHUB_APP_ID','GITHUB_APP_PRIVATE_KEY_BASE64','GITHUB_APP_PRIVATE_KEY',
      'PROCLI_DATABASE_PASSWORD',
    ]);
    expect(names('apps/worker/.env.example')).toEqual(expected);

    // The direction that actually matters, and the one this test was missing.
    //
    // Asserting only that the example matches a hardcoded list checks the list
    // against itself. Reading the runtime sources is what makes the example
    // provably complete rather than merely self-consistent.
    const runtime = source('apps/worker/src/runtime-config.ts') + source('apps/worker/src/main.ts');
    for (const name of expected) expect(runtime).toContain(name);

    expect(names('infrastructure/database/.env.migration.example')).toEqual(new Set(['PROCLI_MIGRATION_DATABASE_URL','PROCLI_ADMIN_DATABASE_URL','PROCLI_APP_ROLE_NAME','PROCLI_APP_ROLE_PASSWORD','PROCLI_APP_ROLE_ROTATE_PASSWORD']));
  });

  test('web example contains only Clerk/preview/public runtime and forbidden fixture controls', () => {
    const expected = new Set(['NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY','CLERK_SECRET_KEY','PROCLI_API_URL','PROCLI_WEB_PUBLIC_ORIGIN','NEXT_PUBLIC_CLERK_SIGN_IN_URL','NEXT_PUBLIC_CLERK_SIGN_UP_URL','NEXT_PUBLIC_CLERK_AFTER_SIGN_OUT_URL','PROCLI_WEB_FIXTURES','PROCLI_PREVIEW_MODE','PROCLI_PREVIEW_SECRET']);
    expect(names('apps/web/.env.example')).toEqual(expected);

    // The same direction the worker case checks: the frontend's own sources
    // have to mention every variable the example claims it reads.
    const runtime = source('apps/web/src/server/preview.ts') + source('apps/web/src/app/ready/route.ts') + source('apps/web/src/middleware.ts');
    for (const name of ['PROCLI_PREVIEW_MODE','PROCLI_PREVIEW_SECRET','PROCLI_API_URL','PROCLI_WEB_PUBLIC_ORIGIN']) {
      expect(runtime).toContain(name);
    }
  });
});
