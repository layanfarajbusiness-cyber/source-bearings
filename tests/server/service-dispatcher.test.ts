import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const SCRIPT = resolve('scripts/deploy/service.mjs');

/**
 * Only ever invoked with values the dispatcher rejects.
 *
 * A valid value would run the real build or start a real service, which in the
 * `migrate` case binds a port and never returns — a test that hangs rather than
 * fails. The refusal path exits immediately, and it is the whole subject here.
 */
function refuse(service: string): string {
  const result = spawnSync(process.execPath, [SCRIPT, 'start'], {
    env: { ...process.env, PROCLI_SERVICE: service },
    encoding: 'utf8',
    timeout: 10_000,
  });
  expect(result.status).toBe(1);
  return result.stderr;
}

describe('PROCLI_SERVICE dispatch', () => {
  test('names the near-miss instead of only listing the valid values', () => {
    // The one that actually happened: a deploy spent a full build cycle to
    // report that "migration" was meant to be "migrate", and the platform only
    // surfaced it minutes later.
    expect(refuse('migration')).toContain('Did you mean "migrate"?');
    expect(refuse('wrkr')).toContain('Did you mean "worker"?');
    expect(refuse('webb')).toContain('Did you mean "web"?');
  });

  test('offers no suggestion for a value that is not a typo', () => {
    // Suggesting past a few edits turns a clear refusal into a misleading hint.
    expect(refuse('databse')).not.toContain('Did you mean');
    expect(refuse('postgres')).not.toContain('Did you mean');
  });

  test('still refuses, and still lists every valid value', () => {
    const stderr = refuse('migration');
    expect(stderr).toContain('is not a service');
    for (const name of ['api', 'worker', 'web', 'migrate']) expect(stderr).toContain(name);
  });
});
