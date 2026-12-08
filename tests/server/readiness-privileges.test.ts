import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const STORE = readFileSync(resolve('packages/persistence/src/saas/saas-store.ts'), 'utf8');

const readiness = STORE.slice(STORE.indexOf('async readiness('), STORE.indexOf('async close()'));

/**
 * Readiness must answer whether the role can *use* the schema, not only find it.
 *
 * Two outages came from privileges granted against the schema as it stood
 * before a migration ran. Readiness verified the migration ledger and the role's
 * posture and reported green through both, because neither check asks the
 * question that was actually failing: can this role reach the objects the code
 * reaches?
 *
 * The function case is the one that hides. A role can hold every table
 * privilege — default privileges cover tables — and still not execute the
 * functions the code reaches those tables through, which surfaces as an
 * internal error naming nothing.
 */
describe('readiness privilege verification', () => {
  test('asks the catalog about tables the role cannot read', () => {
    expect(readiness).toContain('has_table_privilege(current_user');
    expect(readiness).toMatch(/SELECT/);
  });

  test('asks the catalog about functions the role cannot execute', () => {
    expect(readiness).toContain('has_function_privilege(current_user');
    expect(readiness).toMatch(/EXECUTE/);
  });

  test('excludes trigger functions, which need no EXECUTE grant', () => {
    // Postgres does not check EXECUTE on a trigger function, so flagging one
    // would refuse a startup over a privilege nothing needs.
    expect(readiness).toContain("prorettype <> 'trigger'::regtype");
  });

  test('names the offending objects rather than reporting a count alone', () => {
    // "privileges are wrong" without the names is the dead end this replaces.
    expect(readiness).toContain('rows.map((row) => row.name).join');
  });

  test('uses the same privilege functions Postgres uses to refuse', () => {
    // A hand-rolled grant lookup against pg_proc.proacl would drift from the
    // real answer as soon as role membership or PUBLIC grants are involved.
    expect(readiness).not.toMatch(/proacl|relacl/);
  });
});
