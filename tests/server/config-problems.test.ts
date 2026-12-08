/**
 * Configuration validation reports everything at once.
 *
 * Failing on the first missing variable turns configuring a deployment into one
 * redeploy per variable: set one, wait for a build, learn the next name, repeat.
 * With thirteen required values that is an afternoon, and it never tells the
 * operator how much is left.
 *
 * The other half of this is what must *not* appear. A startup failure is logged,
 * often somewhere with weaker access control than the database, so it may name
 * variables and rules and never values.
 */
import { describe, expect, it } from 'vitest';

import { collectConfigProblems } from '../../apps/api/src/bootstrap/env/runtime';
import { collectWorkerConfigProblems } from '../../apps/worker/src/runtime-config';

/** Assembled at runtime so this file holds no credential-shaped literal. */
function connectionString(user: string, password: string): string {
  return `${['postgresql', '//'].join(':')}${user}:${password}@db/procli`;
}

const COMPLETE_API: NodeJS.ProcessEnv = {
  NODE_ENV: 'production',
  PROCLI_STORE_MODE: 'postgres',
  DATABASE_URL: connectionString('procli_app', 'placeholder'),
  CLERK_SECRET_KEY: 'sk_test_x',
  CLERK_AUTHORIZED_PARTIES: 'https://app.example.test',
  CLERK_WEBHOOK_SIGNING_SECRET: 'whsec_x',
  GITHUB_WEBHOOK_SECRET: 'ghs_x',
  GITHUB_APP_SLUG: 'procli',
  GITHUB_APP_ID: '123456',
  GITHUB_APP_PRIVATE_KEY_BASE64: 'base64',
  PROCLI_WEB_ORIGIN: 'https://app.example.test',
  PROCLI_KEY_PEPPER: 'x'.repeat(32),
  PROCLI_DAILY_LIMIT: '10',
  PROCLI_MONTHLY_LIMIT: '200',
  PROCLI_MAX_PAYLOAD_MB: '2',
  PROCLI_AUDIT_MAX_FILE_BYTES: '1048576',
};

const COMPLETE_WORKER: NodeJS.ProcessEnv = {
  NODE_ENV: 'production',
  PROCLI_STORE_MODE: 'postgres',
  DATABASE_URL: connectionString('procli_worker', 'placeholder'),
  GITHUB_APP_SLUG: 'procli',
  GITHUB_APP_ID: '123456',
  GITHUB_APP_PRIVATE_KEY_BASE64: 'base64',
};

describe('the API reports every problem at once', () => {
  it('accepts a complete configuration', () => {
    expect(collectConfigProblems(COMPLETE_API)).toEqual([]);
  });

  it('names all of them rather than the first', () => {
    // The exact situation this exists for: a deployment with only the store
    // mode set should learn the whole remaining list from one failed boot.
    const problems = collectConfigProblems({ NODE_ENV: 'production', PROCLI_STORE_MODE: 'postgres' });

    // Eight: seven required strings plus the private key. The four numeric
    // tunables default, and both webhook secrets are optional.
    expect(problems.length).toBe(8);
    expect(problems).toContain('DATABASE_URL is required.');
    expect(problems).toContain('CLERK_AUTHORIZED_PARTIES is required.');
    expect(problems).toContain('PROCLI_KEY_PEPPER is required.');
    expect(problems).toContain('GITHUB_APP_PRIVATE_KEY or GITHUB_APP_PRIVATE_KEY_BASE64 is required.');
  });

  it('catches a malformed value alongside the missing ones', () => {
    // Reporting shape only after every absence is fixed is a second slow round.
    const problems = collectConfigProblems({
      ...COMPLETE_API,
      PROCLI_KEY_PEPPER: 'too-short',
      GITHUB_APP_ID: 'not-numeric',
      PROCLI_DAILY_LIMIT: '0',
    });

    expect(problems).toContain('PROCLI_KEY_PEPPER must contain at least 32 characters.');
    expect(problems).toContain('GITHUB_APP_ID must be the numeric GitHub App id.');
    expect(problems).toContain('PROCLI_DAILY_LIMIT must be a positive number.');
  });

  it('catches the web origin missing from the authorized parties', () => {
    // A mismatch here fails authentication at runtime rather than at startup,
    // which is much harder to diagnose from a browser.
    expect(
      collectConfigProblems({
        ...COMPLETE_API,
        NODE_ENV: 'development',
        PROCLI_WEB_ORIGIN: 'https://other.example.com',
      }),
    ).toContain('PROCLI_WEB_ORIGIN must be present in CLERK_AUTHORIZED_PARTIES.');
  });

  it('rejects a non-HTTPS origin', () => {
    const problems = collectConfigProblems({
      ...COMPLETE_API,
      NODE_ENV: 'development',
      CLERK_AUTHORIZED_PARTIES: 'http://app.example.com',
      PROCLI_WEB_ORIGIN: 'http://app.example.com',
    });

    expect(problems.some((problem) => problem.includes('HTTPS'))).toBe(true);
  });

  it('never echoes a value', () => {
    // A startup failure is logged somewhere with weaker access control than the
    // database it describes.
    const opaque = ['a', 'very', 'private', 'value'].join('-');
    const problems = collectConfigProblems({
      ...COMPLETE_API,
      PROCLI_KEY_PEPPER: opaque,
      DATABASE_URL: connectionString('user', opaque),
      GITHUB_APP_ID: opaque,
    });

    expect(problems.join('\n')).not.toContain(opaque);
  });

  it('defaults the operational tunables rather than blocking a deployment', () => {
    // A missing signing secret is a security question with no safe answer. A
    // missing daily quota is a preference with a conservative one.
    const { PROCLI_DAILY_LIMIT, PROCLI_MONTHLY_LIMIT, PROCLI_MAX_PAYLOAD_MB, PROCLI_AUDIT_MAX_FILE_BYTES, ...rest } =
      COMPLETE_API;

    expect(collectConfigProblems(rest)).toEqual([]);
  });

  it('still refuses a tunable that was set to something nonsensical', () => {
    // Silently replacing a value the caller chose would hide their mistake.
    expect(collectConfigProblems({ ...COMPLETE_API, PROCLI_MONTHLY_LIMIT: '-5' })).toContain(
      'PROCLI_MONTHLY_LIMIT must be a positive number.',
    );
  });

  it('does not demand a webhook secret, because neither is needed to run', () => {
    // Users provision on demand at sign-in, so the Clerk webhook keeps later
    // organization changes in sync rather than being how anyone gets an
    // account. Absent disables the route; it never verifies with an empty key.
    const { CLERK_WEBHOOK_SIGNING_SECRET, GITHUB_WEBHOOK_SECRET, ...rest } = COMPLETE_API;
    expect(collectConfigProblems(rest)).toEqual([]);
  });

  it('is quiet about production-only rules outside production', () => {
    expect(collectConfigProblems({ ...COMPLETE_API, NODE_ENV: 'development', PROCLI_STORE_MODE: '' })).toEqual([]);
  });
});

describe('the worker reports every problem at once', () => {
  it('accepts a complete configuration', () => {
    expect(collectWorkerConfigProblems(COMPLETE_WORKER)).toEqual([]);
  });

  it('names every missing variable at once', () => {
    const problems = collectWorkerConfigProblems({ NODE_ENV: 'production', PROCLI_STORE_MODE: 'postgres' });

    expect(problems).toContain('DATABASE_URL is required.');
    expect(problems).toContain('GITHUB_APP_ID is required.');
    expect(problems.some((problem) => problem.includes('GITHUB_APP_PRIVATE_KEY'))).toBe(true);
  });

  it('rejects the obsolete tenant list rather than ignoring it', () => {
    expect(
      collectWorkerConfigProblems({ ...COMPLETE_WORKER, PROCLI_WORKER_TENANTS: 'tenant-a' }),
    ).toContain('PROCLI_WORKER_TENANTS is obsolete; tenants are discovered from PostgreSQL.');
  });
});
