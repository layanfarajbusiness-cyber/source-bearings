import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const ROLE_SQL = resolve('packages/persistence/src/database/roles/app-role.sql');
const MIGRATE_TASK = resolve('scripts/deploy/migrate.mjs');
const MIGRATIONS = resolve('packages/persistence/src/database/migrations');

/**
 * The runtime role must be able to reach everything the code reaches.
 *
 * Two faults, one symptom. The schema task provisioned the role and *then*
 * migrated, so privileges were granted against the schema as it stood before
 * the migrations ran. And the default privileges that cover objects a later
 * migration adds listed tables and sequences but not functions.
 *
 * Together those meant the runtime role could read and write every table and
 * still not call the functions the code reaches them through. That is invisible
 * where anyone looks first — table access is fine — and surfaces as an internal
 * error naming nothing, or, for the worker, as jobs that are claimed and then
 * silently never finish.
 */
describe('runtime role privileges', () => {
  const roleSql = readFileSync(ROLE_SQL, 'utf8');

  test('default privileges cover functions, not only tables and sequences', () => {
    const defaults = [...roleSql.matchAll(/alter default privileges[\s\S]*?;/gi)].map((m) => m[0]);

    expect(defaults.some((block) => /on tables to procli_app/i.test(block))).toBe(true);
    expect(defaults.some((block) => /on sequences to procli_app/i.test(block))).toBe(true);
    // The one that was missing. A migration that adds a function must not
    // require a re-provision before the code can call it.
    expect(defaults.some((block) => /on functions to procli_app/i.test(block))).toBe(true);
  });

  test('the schema task migrates before it grants', () => {
    const task = readFileSync(MIGRATE_TASK, 'utf8');
    const migrate = task.indexOf('run-migrations.js');
    const provision = task.indexOf('provision-app-role.js');

    expect(migrate).toBeGreaterThan(-1);
    expect(provision).toBeGreaterThan(-1);
    // Granting first leaves everything the migrations then create ungranted.
    expect(migrate).toBeLessThan(provision);
  });

  test('no migration depends on the runtime role existing', () => {
    // Which is what makes migrating first safe. If one ever does, this fails
    // and the ordering has to be reconsidered rather than silently broken.
    for (const name of readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql'))) {
      expect(readFileSync(join(MIGRATIONS, name), 'utf8'), name).not.toMatch(/procli_app/);
    }
  });
});
