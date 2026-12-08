import { describe, expect, test } from 'vitest';

import { readApiRuntimeConfig } from '../../apps/api/src/bootstrap/env/runtime';
import { readWorkerRuntimeConfig } from '../../apps/worker/src/runtime-config';

function apiEnv(): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'production', PROCLI_STORE_MODE: 'postgres', DATABASE_URL: 'postgres://runtime',
    PROCLI_WEB_ORIGIN: 'https://app.example.test',
    CLERK_AUTHORIZED_PARTIES: 'https://app.example.test',
    CLERK_SECRET_KEY: 'sk_test', CLERK_WEBHOOK_SIGNING_SECRET: 'whsec_test',
    GITHUB_WEBHOOK_SECRET: 'github-secret', GITHUB_APP_SLUG: 'procli', GITHUB_APP_ID: '123',
    GITHUB_APP_PRIVATE_KEY_BASE64: 'cGVt', PROCLI_KEY_PEPPER: 'x'.repeat(32),
    PROCLI_DAILY_LIMIT: '10', PROCLI_MONTHLY_LIMIT: '200', PROCLI_MAX_PAYLOAD_MB: '2', PROCLI_AUDIT_MAX_FILE_BYTES: '1048576',
  };
}

describe('production runtime validation', () => {
  test('accepts the configured deployment origin and requires PostgreSQL', () => {
    expect(readApiRuntimeConfig(apiEnv()).webOrigin).toBe('https://app.example.test');
    expect(() => readApiRuntimeConfig({ ...apiEnv(), PROCLI_STORE_MODE: 'memory' })).toThrow(/postgres/);
  });

  test('rejects a web origin outside the Clerk authorized parties', () => {
    expect(() => readApiRuntimeConfig({
      ...apiEnv(),
      PROCLI_WEB_ORIGIN: 'https://other.example.test',
    })).toThrow(/must be present in CLERK_AUTHORIZED_PARTIES/);
  });

  test('requires HTTPS for production web origins and Clerk authorized parties', () => {
    const local = 'http://localhost:3000';
    expect(() => readApiRuntimeConfig({
      ...apiEnv(),
      PROCLI_WEB_ORIGIN: local,
      CLERK_AUTHORIZED_PARTIES: local,
    })).toThrow(/PROCLI_WEB_ORIGIN must use HTTPS in production/);
    expect(() => readApiRuntimeConfig({
      ...apiEnv(),
      CLERK_AUTHORIZED_PARTIES: `https://app.example.test,${local}`,
    })).toThrow(/CLERK_AUTHORIZED_PARTIES must use HTTPS in production/);
  });

  test('rejects placeholder engines and weak key peppers', () => {
    expect(() => readApiRuntimeConfig({ ...apiEnv(), PROCLI_SERVER_ENGINE_MODE: 'test-placeholder' })).toThrow(/forbidden/);
    expect(() => readApiRuntimeConfig({ ...apiEnv(), PROCLI_KEY_PEPPER: 'short' })).toThrow(/32/);
  });

  test('worker requires PostgreSQL and rejects the obsolete tenant allowlist', () => {
    const github = { GITHUB_APP_SLUG: 'procli', GITHUB_APP_ID: '123', GITHUB_APP_PRIVATE_KEY_BASE64: 'cGVt' };
    const base = { ...github };
    expect(readWorkerRuntimeConfig({ NODE_ENV: 'production', PROCLI_STORE_MODE: 'postgres', DATABASE_URL: 'postgres://worker', ...base }).databaseUrl).toBe('postgres://worker');
    expect(() => readWorkerRuntimeConfig({ NODE_ENV: 'production', PROCLI_STORE_MODE: 'memory', DATABASE_URL: 'postgres://worker', ...base })).toThrow(/postgres/);
    expect(() => readWorkerRuntimeConfig({ NODE_ENV: 'production', PROCLI_STORE_MODE: 'postgres', DATABASE_URL: 'postgres://worker', PROCLI_WORKER_TENANTS: 'tenant-a', ...base })).toThrow(/obsolete/);
  });
});
