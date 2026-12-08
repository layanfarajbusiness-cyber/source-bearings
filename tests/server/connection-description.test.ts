import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

import {
  describeConnection,
  runtimeConnectionUrl,
} from '@procli/persistence/database/verify-app-login';
import { applyPasswordOverride } from '@procli/persistence/database/database-url';

/**
 * `password authentication failed for user "x"` names the role and nothing else.
 *
 * Two connections that differ in host, database or TLS produce that identical
 * sentence, and Postgres matches `pg_hba.conf` on database and address as well
 * as role — so those differences decide whether the same password is accepted.
 * Without them the message sends the reader to check a password that may well
 * be correct, which is exactly what happened on a live deployment: the schema
 * task reported a healthy login while the API could not connect at all.
 */
describe('connection description', () => {
  test('names everything that decides whether a credential is accepted', () => {
    const described = describeConnection(
      'postgresql://procli_app:secret@db.internal:5433/procli?sslmode=require',
    );

    expect(described).toContain('role=procli_app');
    expect(described).toContain('host=db.internal:5433');
    expect(described).toContain('database=procli');
    expect(described).toContain('sslmode=require');
  });

  test('never includes the password', () => {
    const described = describeConnection('postgresql://u:hunter2@h:5432/d');
    expect(described).not.toContain('hunter2');
  });

  test('says so rather than throwing on an unparseable string', () => {
    // This runs on the failure path, where throwing would replace the
    // diagnosis with a second, less useful error.
    expect(describeConnection('not a url')).toContain('unparseable');
  });

  test('defaults the port and reports a missing database', () => {
    const described = describeConnection('postgresql://u:p@h/');
    expect(described).toContain('host=h:5432');
    expect(described).toContain('database=(none)');
  });
});

/**
 * A regression test for a bug in the check itself: the URL setters already
 * percent-encode, so encoding first double-encoded any reserved character. A
 * password containing one was sent wrong, and the check failed against a role
 * whose password was correct.
 */
describe('rebuilt runtime connection', () => {
  test('does not double-encode a password containing reserved characters', () => {
    const url = new URL(runtimeConnectionUrl('postgresql://admin:x@h:5432/d', 'procli_app', 'p@ss:w/rd'));
    expect(decodeURIComponent(url.password)).toBe('p@ss:w/rd');
    expect(url.password).not.toContain('%25');
  });

  test('leaves an ordinary password untouched', () => {
    const url = new URL(runtimeConnectionUrl('postgresql://admin:x@h:5432/d', 'procli_app', 'Simple123'));
    expect(url.password).toBe('Simple123');
  });
});

describe('the schema task verifies what services actually use', () => {
  const source = readFileSync(
    resolve('packages/persistence/src/database/verify-app-login.ts'),
    'utf8',
  );

  test('prefers DATABASE_URL over a rebuilt connection', () => {
    // Rebuilding from the admin URL keeps the admin's database and TLS
    // settings, so it can pass while every service still fails.
    expect(source).toContain('process.env.DATABASE_URL');
    expect(source).toContain('verifyConnection(runtimeUrl)');
  });

  test('the API reports its connection when authentication fails', () => {
    const api = readFileSync(resolve('apps/api/src/main.ts'), 'utf8');
    expect(api).toContain('describeConnection(connection)');
  });
});

/**
 * The password can be supplied on its own, away from the URL.
 *
 * A password buried mid-string in a long connection URL is the hardest part of
 * a deployment to get right and the hardest to check: it cannot be compared by
 * eye against the value the schema task provisioned, an editor that trims or
 * wraps corrupts it invisibly, and a reserved character has to be
 * percent-encoded by hand — while every one of those produces the same
 * `password authentication failed for user "x"`.
 */
describe('separate database password', () => {
  const base = 'postgresql://procli_app:in-the-url@db:5432/procli';

  test('replaces what the URL carries', () => {
    const url = new URL(applyPasswordOverride(base, 'supplied-separately'));
    expect(url.password).toBe('supplied-separately');
    // Everything else survives untouched.
    expect(`${url.username}@${url.hostname}:${url.port}${url.pathname}`).toBe(
      'procli_app@db:5432/procli',
    );
  });

  test('encodes reserved characters rather than requiring the operator to', () => {
    const url = new URL(applyPasswordOverride(base, 'p@ss:w/rd'));
    expect(decodeURIComponent(url.password)).toBe('p@ss:w/rd');
  });

  test('changes nothing when unset, empty or whitespace', () => {
    for (const value of [undefined, '', '   ']) {
      expect(applyPasswordOverride(base, value)).toBe(base);
    }
  });

  test('both services apply it', () => {
    for (const path of ['apps/api/src/bootstrap/env/runtime.ts', 'apps/worker/src/runtime-config.ts']) {
      const source = readFileSync(resolve(path), 'utf8');
      expect(source, path).toContain('applyPasswordOverride');
      expect(source, path).toContain('PROCLI_DATABASE_PASSWORD');
    }
  });
});
