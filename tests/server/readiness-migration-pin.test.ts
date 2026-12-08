import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

import { latestMigrationFilename } from '@procli/persistence/database/latest-migration';

const MIGRATIONS = resolve('packages/persistence/src/database/migrations');

/**
 * Readiness has to expect the schema the code actually needs.
 *
 * A regression test for a silent production failure. Readiness was checked
 * against a migration named by hand — `022_tenant_relationship_guards.sql`.
 * That answers "is there a schema here at all", which was the question when it
 * was written, and it stops answering the question that matters as soon as a
 * later migration adds something the running code calls.
 *
 * `procli_heartbeat_job` arrived in 025. A database migrated only to 022 passed
 * every startup check: the API served, the worker reported healthy and claimed
 * jobs, and then every job died on its first heartbeat against a function that
 * did not exist, was reclaimed when its lease lapsed, and died again. Nothing
 * said the schema was behind. The only symptom was that queued work never
 * finished — which is the hardest kind of failure to attribute, because every
 * component reports itself fine.
 */
describe('readiness migration expectation', () => {
  test('is the newest migration on disk, not a hardcoded one', () => {
    const onDisk = readdirSync(MIGRATIONS)
      .filter((name) => name.endsWith('.sql'))
      .sort();

    expect(latestMigrationFilename()).toBe(onDisk.at(-1));
  });

  test('no service names a migration by hand', () => {
    for (const path of ['apps/api/src/main.ts', 'apps/worker/src/main.ts']) {
      const source = readFileSync(resolve(path), 'utf8');
      // A literal .sql filename passed to readiness is the shape of the bug:
      // it freezes the expectation at whatever was current that day.
      expect(source).not.toMatch(/readiness\(\s*['"][^'"]+\.sql['"]\s*\)/);
      expect(source).toContain('readiness(latestMigrationFilename())');
    }
  });

  /**
   * The check that would have caught the original fault directly: every
   * database function the runtime calls must be defined by some migration at or
   * before the one readiness expects.
   */
  test('every job function the worker calls exists in a migration it verifies', () => {
    const files = readdirSync(MIGRATIONS)
      .filter((name) => name.endsWith('.sql'))
      .sort();
    const verified = files.slice(0, files.indexOf(latestMigrationFilename()) + 1);
    const schema = verified.map((name) => readFileSync(join(MIGRATIONS, name), 'utf8')).join('\n');

    const store = readFileSync(resolve('packages/persistence/src/saas/saas-store.ts'), 'utf8');
    const called = [...store.matchAll(/procli_[a-z_]+/g)]
      .map((match) => match[0])
      // Table names appear in the same file; only functions are invoked through
      // `select <name>(` or `from <name>(`.
      .filter((name) => new RegExp(`(select|from)\\s+${name}\\s*\\(`).test(store));

    expect(called.length).toBeGreaterThan(0);
    for (const name of new Set(called)) {
      expect(schema, `${name} is called but no verified migration defines it`).toContain(
        `function ${name}`,
      );
    }
  });
});
