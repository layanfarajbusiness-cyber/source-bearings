import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, test } from 'vitest';

import {
  ACME_CHALLENGE_PREFIX,
  acmeChallengeToken,
  readAcmeChallenge,
} from '../../apps/api/src/auth/acme-challenge';

/**
 * A certificate authority proves control of a hostname by fetching
 * `/.well-known/acme-challenge/<token>` as nobody. It cannot present a
 * credential — that is the point of the check — so a deployment that
 * authenticates every path answers 401 and no certificate is ever issued.
 *
 * The failure is silent for weeks: the current certificate keeps working,
 * renewal fails quietly, and the site goes dark on the expiry date. It was
 * found as `auth_denied PREVIEW_SECRET_REQUIRED` against a challenge path in a
 * preview-mode API log.
 */
describe('acme challenge paths', () => {
  test('recognises a challenge token', () => {
    expect(acmeChallengeToken(`${ACME_CHALLENGE_PREFIX}tw_FoSl0O8Tl0N7dWwZ81ePKF-sQBWZb94A3ZWdTDKk`))
      .toBe('tw_FoSl0O8Tl0N7dWwZ81ePKF-sQBWZb94A3ZWdTDKk');
  });

  test('ignores every other path', () => {
    for (const path of ['/health', '/api/projects', '/.well-known/other', '/']) {
      expect(acmeChallengeToken(path), path).toBeNull();
    }
  });

  test('refuses a token that is not a token', () => {
    // These are traversal attempts, not tokens needing sanitisation: the value
    // becomes a filename, and the ACME alphabet is base64url with nothing else
    // in it.
    for (const token of ['../secret', 'a/b', 'a.b', '..', 'a%2Fb', '', 'a b']) {
      expect(acmeChallengeToken(`${ACME_CHALLENGE_PREFIX}${token}`), token).toBeNull();
    }
  });

  test('refuses an implausibly long token', () => {
    expect(acmeChallengeToken(`${ACME_CHALLENGE_PREFIX}${'a'.repeat(257)}`)).toBeNull();
  });
});

describe('serving a challenge', () => {
  test('returns the key authorization an ACME client wrote', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'procli-acme-'));
    await writeFile(join(directory, 'token-1'), 'token-1.keyauthorization\n', 'utf8');

    expect(await readAcmeChallenge('token-1', directory)).toBe('token-1.keyauthorization');
  });

  test('returns null when no directory is configured', async () => {
    // The right default: most deployments terminate TLS at an edge that never
    // forwards the request here, and answering 404 says so.
    expect(await readAcmeChallenge('token-1', undefined)).toBeNull();
  });

  test('returns null for a token this server was never asked about', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'procli-acme-'));
    expect(await readAcmeChallenge('absent', directory)).toBeNull();
  });
});

describe('the API serves challenges before authenticating', () => {
  const source = readFileSync(resolve('apps/api/src/main.ts'), 'utf8');

  test('the challenge branch precedes the health route', () => {
    // Order is the property that matters: a gate added above this branch later
    // would restore the 401 without any test noticing.
    const challenge = source.indexOf('acmeChallengeToken(path)');
    const health = source.indexOf("path === '/health'");

    expect(challenge).toBeGreaterThan(-1);
    expect(challenge).toBeLessThan(health);
  });
});
