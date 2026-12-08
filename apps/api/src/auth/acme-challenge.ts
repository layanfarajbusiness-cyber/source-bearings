/**
 * HTTP-01 challenge responses, served before any authentication.
 *
 * A certificate authority proves you control a hostname by fetching
 * `/.well-known/acme-challenge/<token>` over plain HTTP, as nobody. It cannot
 * present a credential — that is the whole point of the check — so a
 * deployment that authenticates every path answers the CA with 401 and the
 * certificate is never issued.
 *
 * That failure is invisible for weeks. The existing certificate keeps working,
 * renewal quietly fails, and the deployment goes dark on the expiry date
 * looking like a total outage rather than a configuration mistake made months
 * earlier. It was found in a preview-mode API log as
 *
 *   auth_denied PREVIEW_SECRET_REQUIRED /.well-known/acme-challenge/tw_FoS…
 *
 * Whether this service is the one that must answer depends on where TLS is
 * terminated: an edge that handles ACME itself never forwards the request. So
 * the token is served when a challenge directory is configured and answered
 * 404 when it is not — either way never 401, because a 401 is the one response
 * that tells the CA the host is refusing rather than that this box is not the
 * one holding the answer.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export const ACME_CHALLENGE_PREFIX = "/.well-known/acme-challenge/";

/**
 * The token in a challenge path, or null when the path is not one.
 *
 * Validated against the ACME token alphabet rather than sanitised. The token
 * becomes a filename, so anything outside base64url — a slash, a dot, an
 * encoded separator — is a path traversal attempt and not a token that needs
 * cleaning up. RFC 8555 gives tokens at least 128 bits of entropy, so the
 * bound is generous rather than tight.
 */
export function acmeChallengeToken(path: string): string | null {
  if (!path.startsWith(ACME_CHALLENGE_PREFIX)) return null;

  const token = path.slice(ACME_CHALLENGE_PREFIX.length);
  if (token.length === 0 || token.length > 256) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(token)) return null;

  return token;
}

/**
 * The key authorization for a token, or null when there is none to serve.
 *
 * Reads from the directory an ACME client writes into, named by
 * `PROCLI_ACME_CHALLENGE_DIR`. Unset means this service does not answer
 * challenges, which is the right default: most deployments terminate TLS at an
 * edge that never forwards the request here.
 */
export async function readAcmeChallenge(
  token: string,
  directory: string | undefined = process.env.PROCLI_ACME_CHALLENGE_DIR?.trim(),
): Promise<string | null> {
  if (!directory) return null;

  try {
    // `token` is already known to hold no separator, so this cannot escape the
    // directory.
    return (await readFile(join(directory, token), "utf8")).trim();
  } catch {
    // A token this server was never asked about is an ordinary 404, not an
    // error worth failing a request over.
    return null;
  }
}
