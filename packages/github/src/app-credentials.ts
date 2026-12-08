import { createPrivateKey, createSign, type KeyObject } from 'node:crypto';

import { GitHubCredentialsInvalidError } from './github-errors';
import { requireGitHubAppConfig } from './github-app-config';

/**
 * Signing the App JWT that installation tokens are minted with.
 *
 * The parsing here is deliberately forgiving about *format* and completely
 * unforgiving about *validity*. A GitHub App private key reaches a deployment
 * through whatever the platform's secret editor allows: a real PEM, a PEM with
 * its newlines turned into `\n`, a PEM with newlines stripped entirely, the
 * same wrapped in quotes, or the whole file base64-encoded to survive a form
 * field. Every one of those is the same key, and refusing four of the five
 * turns a working secret into a support ticket.
 *
 * What it never does is guess: if none of the accepted forms yields a usable
 * key, that is reported as invalid credentials rather than as a GitHub outage,
 * because no request was made and GitHub had no part in the failure.
 */

function base64Url(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url');
}

/** Strips wrapping quotes and re-expands escaped newlines. */
function cleanSecretText(value: string): string {
  return value
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/\\n/g, '\n');
}

function wrapPemBody(body: string, label: 'PRIVATE KEY' | 'RSA PRIVATE KEY'): string {
  const compact = body.replace(/\s+/g, '').trim();
  const lines = compact.match(/.{1,64}/g)?.join('\n') ?? compact;
  return `-----BEGIN ${label}-----\n${lines}\n-----END ${label}-----`;
}

/** Rebuilds a PEM whose header, body and footer lost every newline between them. */
function pemFromCollapsedPem(value: string): string | null {
  const compact = value.replace(/\s+/g, '');
  const match = compact.match(/-----BEGIN(PRIVATEKEY|RSAPRIVATEKEY)-----(.+?)-----END\1-----/);

  if (!match) return null;

  return wrapPemBody(match[2], match[1] === 'RSAPRIVATEKEY' ? 'RSA PRIVATE KEY' : 'PRIVATE KEY');
}

function tryParseKey(value: string): KeyObject | null {
  const cleaned = cleanSecretText(value);
  const compact = cleaned.replace(/\s+/g, '');

  const candidates = [
    cleaned,
    pemFromCollapsedPem(cleaned),
    // A bare base64 body with the PEM armour lost altogether. `MII` is the
    // opening of every DER-encoded RSA key, so it is a reliable marker.
    compact.startsWith('MII') ? wrapPemBody(compact, 'PRIVATE KEY') : null,
    compact.startsWith('MII') ? wrapPemBody(compact, 'RSA PRIVATE KEY') : null,
  ].filter((candidate): candidate is string => Boolean(candidate));

  for (const candidate of candidates) {
    try {
      return createPrivateKey(candidate);
    } catch {
      // Try the next accepted form.
    }
  }

  for (const type of ['pkcs8', 'pkcs1'] as const) {
    try {
      return createPrivateKey({ key: Buffer.from(compact, 'base64'), format: 'der', type });
    } catch {
      // Try the next DER layout.
    }
  }

  return null;
}

/**
 * Every key the environment can be read as. More than one is possible when both
 * the plain and base64 variables are set, or when a value is itself a base64
 * wrapper around a PEM; signing tries each rather than picking one and failing.
 */
function readPrivateKeys(): KeyObject[] {
  const rawValues = [
    process.env.GITHUB_APP_PRIVATE_KEY_BASE64 ?? '',
    process.env.GITHUB_APP_PRIVATE_KEY ?? '',
  ].filter((value) => value.trim().length > 0);

  const keys: KeyObject[] = [];

  for (const rawValue of rawValues) {
    const cleaned = cleanSecretText(rawValue);

    const direct = tryParseKey(cleaned);
    if (direct) keys.push(direct);

    try {
      const decoded = tryParseKey(Buffer.from(cleaned, 'base64').toString('utf8'));
      if (decoded) keys.push(decoded);
    } catch {
      // The value was not base64. Not an error — the direct parse covers it.
    }
  }

  return keys;
}

/**
 * A short-lived App JWT.
 *
 * `iat` is backdated a minute because GitHub rejects a token issued in its
 * future, and a server clock a few seconds fast is common enough that not
 * allowing for it produces intermittent, unexplainable 401s.
 */
export function createGitHubAppJwt(now = Date.now()): string {
  const { appId } = requireGitHubAppConfig();
  const keys = readPrivateKeys();

  if (keys.length === 0) {
    throw new GitHubCredentialsInvalidError(
      'The configured GitHub App private key could not be parsed in any accepted format.',
    );
  }

  const issuedAt = Math.floor(now / 1000);
  const unsigned = `${base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${base64Url(
    JSON.stringify({ iat: issuedAt - 60, exp: issuedAt + 9 * 60, iss: appId }),
  )}`;

  for (const key of keys) {
    try {
      const signer = createSign('RSA-SHA256');
      signer.update(unsigned);
      signer.end();
      return `${unsigned}.${base64Url(signer.sign(key))}`;
    } catch {
      // A parsed key can still be the wrong type for RS256; try the next.
    }
  }

  throw new GitHubCredentialsInvalidError(
    'The configured GitHub App private key parsed but could not sign an RS256 token.',
  );
}
