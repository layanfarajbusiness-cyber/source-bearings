import { describe, expect, test } from 'vitest';

import {
  connectionDifferences,
  diagnoseRuntimeUrlPassword,
  needsPercentEncoding,
  runtimeConnectionUrl,
} from '@procli/persistence/database/verify-app-login';

/**
 * The check that settles `password authentication failed`.
 *
 * The schema task can create the role, grant it everything and report success
 * while every service still fails to start, because a service does not use the
 * role and password separately — it uses a URL somebody assembled from them.
 * Two things go wrong there and both look identical from outside: the URL
 * carries a previous password, or the password contains a character that means
 * something in a URI and was pasted raw.
 */
describe('runtime login verification', () => {
  test('escapes a password that would otherwise break the URL', () => {
    // `@` ends the credentials section, so a raw one truncates the password and
    // turns the rest into a hostname — the URL is wrong even though the value
    // was copied correctly.
    const url = runtimeConnectionUrl('postgresql://postgres:admin@db.example:5432/procli', 'procli_app', 'p@ss:w/rd');

    const parsed = new URL(url);
    expect(parsed.hostname).toBe('db.example');
    expect(parsed.port).toBe('5432');
    expect(parsed.pathname).toBe('/procli');
    expect(parsed.username).toBe('procli_app');
    // Decoding returns the original, which is what the driver will send.
    expect(decodeURIComponent(parsed.password)).toBe('p@ss:w/rd');
  });

  test('keeps host, port and database from the admin URL', () => {
    // Deriving them rather than asking again is what makes the check meaningful:
    // it must be the same database the migrations were applied to.
    const url = new URL(
      runtimeConnectionUrl('postgresql://postgres:x@10.0.0.5:6543/other', 'app', 'simple'),
    );
    expect(`${url.hostname}:${url.port}${url.pathname}`).toBe('10.0.0.5:6543/other');
  });

  test('identifies which passwords cannot be pasted into a URL raw', () => {
    for (const safe of ['abc123', 'a-b_c.d~e', 'A1b2C3']) {
      expect(needsPercentEncoding(safe), safe).toBe(false);
    }
    for (const unsafe of ['p@ss', 'a:b', 'a/b', 'a?b', 'a#b', 'a%b', 'a b']) {
      expect(needsPercentEncoding(unsafe), unsafe).toBe(true);
    }
  });
});

/**
 * Telling the two failures apart.
 *
 * Both arrive as `password authentication failed for user "procli_app"`, and
 * they need opposite fixes: a stale password has to be copied across every
 * service, while a raw-pasted one is already the right value and only its
 * escaping is wrong. The check holds the password the role was provisioned
 * with, so it can compare rather than guess.
 */
describe('diagnosing a DATABASE_URL that will not authenticate', () => {
  test('recognises the password the role was provisioned with', () => {
    expect(
      diagnoseRuntimeUrlPassword('postgresql://procli_app:Simple123@db:5432/Procli', 'Simple123'),
    ).toBe('matches');
  });

  test('recognises an escaped password as the same value', () => {
    // What the driver sends is the decoded form, so this URL is correct.
    expect(
      diagnoseRuntimeUrlPassword('postgresql://procli_app:p%40ss%3Aw%2Frd@db:5432/Procli', 'p@ss:w/rd'),
    ).toBe('matches');
  });

  test('treats a separator the parser normalises as the same value', () => {
    // `:` and `@` in the password survive parsing — the authority splits on the
    // first `:` and the last `@` — so a raw paste of one is not the fault here.
    expect(diagnoseRuntimeUrlPassword('postgresql://procli_app:a:b@db:5432/Procli', 'a:b')).toBe(
      'matches',
    );
  });

  test('recognises a password whose own `%` was eaten by decoding', () => {
    // Pasted raw, `%41` is an escape sequence rather than three characters, so
    // the driver sends `aAb` and the password it was copied from is gone.
    expect(
      diagnoseRuntimeUrlPassword('postgresql://procli_app:a%41b@db:5432/Procli', 'a%41b'),
    ).toBe('unescaped');
  });

  test('recognises a raw `%`, which makes decoding throw', () => {
    expect(diagnoseRuntimeUrlPassword('postgresql://procli_app:a%zz@db:5432/Procli', 'a%zz')).toBe(
      'unescaped',
    );
  });

  test('recognises the password a rotation left behind', () => {
    expect(
      diagnoseRuntimeUrlPassword('postgresql://procli_app:previous@db:5432/Procli', 'current'),
    ).toBe('differs');
  });

  test('reports an unparseable URL rather than guessing about it', () => {
    expect(diagnoseRuntimeUrlPassword('not a url', 'anything')).toBe('unparseable');
  });
});

describe('comparing the runtime connection against the admin one', () => {
  test('names nothing when both point at the same database the same way', () => {
    // The deployment that prompted this had role, host, database and sslmode
    // all identical; naming all four sent the operator to check what was
    // already correct.
    expect(
      connectionDifferences(
        'postgresql://procli_app:x@procli-db:5432/Procli',
        'postgresql://Procli:y@procli-db:5432/Procli',
      ).filter((field) => field !== 'role'),
    ).toEqual([]);
  });

  test('names only the fields that actually differ', () => {
    expect(
      connectionDifferences(
        'postgresql://app:x@db:5432/Procli?sslmode=require',
        'postgresql://app:y@db:5432/postgres',
      ),
    ).toEqual(['database', 'sslmode']);
  });

  test('treats a missing port as the default', () => {
    expect(
      connectionDifferences('postgresql://app:x@db/Procli', 'postgresql://app:x@db:5432/Procli'),
    ).toEqual([]);
  });
});
