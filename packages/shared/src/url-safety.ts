/**
 * URL guards: SSRF and open redirect.
 *
 * Two different attacks, both of which start with the system being handed a URL
 * by somebody who should not get to choose where it points.
 *
 * **SSRF.** Evidence links and repository inputs are user-supplied. If anything
 * server-side ever fetches one, the attacker gets to make requests *from inside
 * the deployment* — at the cloud metadata endpoint, at a database admin port,
 * at an internal service that trusts the network it is on. The guard is an
 * allowlist of schemes plus a denylist of destinations that are only reachable
 * from inside.
 *
 * **Open redirect.** A `?return=` parameter that is echoed into a `Location`
 * header lets an attacker send a Procli link that lands on their own site,
 * which is how a convincing credential-phishing page gets its legitimacy. The
 * guard is an allowlist of origins the deployment actually owns.
 *
 * A note on what these guards cannot do. A hostname allowlist does not survive
 * DNS rebinding: a name that resolves to a public address when validated can
 * resolve to 169.254.169.254 when the request is actually made. Closing that
 * requires resolving and pinning the address at connect time, which belongs in
 * the fetch layer. `isBlockedHost` covers literal addresses and the obvious
 * names; the residual risk is stated rather than papered over.
 */

/** Schemes anything server-side may fetch. Everything else is refused. */
const ALLOWED_FETCH_SCHEMES = new Set(['https:']);

/** Schemes a link may use when it is only ever rendered, never fetched. */
const ALLOWED_LINK_SCHEMES = new Set(['https:', 'http:', 'mailto:']);

export type UrlRejection =
  | 'unparseable'
  | 'scheme_not_allowed'
  | 'host_not_allowed'
  | 'credentials_in_url'
  | 'blocked_destination';

export interface UrlVerdict {
  readonly safe: boolean;
  readonly reason?: UrlRejection;
}

/** Reserved IPv4 ranges that are only reachable from inside a deployment. */
function isPrivateIpv4(host: string): boolean {
  const parts = host.split('.');
  if (parts.length !== 4) return false;

  const octets = parts.map((part) => Number(part));
  if (octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return false;

  const [a = 0, b = 0] = octets;

  if (a === 10) return true;
  if (a === 127) return true;
  if (a === 0) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  // Link-local. 169.254.169.254 is the cloud metadata endpoint and is the
  // single most valuable SSRF target in any hosted deployment: it hands out
  // instance credentials to anything that asks.
  if (a === 169 && b === 254) return true;
  // Carrier-grade NAT.
  if (a === 100 && b >= 64 && b <= 127) return true;

  return false;
}

function isPrivateIpv6(host: string): boolean {
  const address = host.replace(/^\[|\]$/g, '').toLowerCase();

  if (address === '::1' || address === '::') return true;
  // Unique-local and link-local.
  if (/^f[cd][0-9a-f]{2}:/.test(address)) return true;
  if (/^fe80:/.test(address)) return true;
  // An IPv4-mapped address reaches the same places as the IPv4 one.
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(address);
  if (mapped?.[1]) return isPrivateIpv4(mapped[1]);

  return false;
}

/**
 * Whether a hostname names somewhere only reachable from inside.
 *
 * Covers literal addresses and the names that resolve to them by convention.
 * It does not and cannot cover a public name whose DNS record points inward —
 * see the module note on rebinding.
 */
export function isBlockedHost(hostname: string): boolean {
  const host = hostname.toLowerCase().trim();

  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  // Common internal suffixes and the Kubernetes service domain.
  if (host.endsWith('.internal') || host.endsWith('.local') || host.endsWith('.cluster.local')) {
    return true;
  }
  // The metadata endpoint has a name as well as an address.
  if (host === 'metadata.google.internal') return true;

  if (isPrivateIpv4(host)) return true;
  if (host.includes(':') && isPrivateIpv6(host)) return true;

  return false;
}

/**
 * Validates a URL the server may fetch.
 *
 * HTTPS only. Plain HTTP is refused not out of purism but because a redirect
 * chain starting at HTTP is trivially interceptable, and an evidence link is
 * something a reviewer is expected to trust.
 */
export function checkFetchableUrl(raw: string): UrlVerdict {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { safe: false, reason: 'unparseable' };
  }

  if (!ALLOWED_FETCH_SCHEMES.has(url.protocol)) {
    return { safe: false, reason: 'scheme_not_allowed' };
  }

  // Credentials in a URL end up in logs and referrer headers, and `user@host`
  // is also a classic way to make a URL appear to point somewhere it does not.
  if (url.username || url.password) {
    return { safe: false, reason: 'credentials_in_url' };
  }

  if (isBlockedHost(url.hostname)) {
    return { safe: false, reason: 'blocked_destination' };
  }

  return { safe: true };
}

/**
 * Validates a URL that will only ever be rendered as a link.
 *
 * Looser than the fetchable check — nothing server-side goes there — but still
 * scheme-restricted, because `javascript:` and `data:` in an href are stored
 * XSS delivered through a field that looks like a URL.
 */
export function checkRenderableUrl(raw: string): UrlVerdict {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { safe: false, reason: 'unparseable' };
  }

  if (!ALLOWED_LINK_SCHEMES.has(url.protocol)) {
    return { safe: false, reason: 'scheme_not_allowed' };
  }

  if (url.username || url.password) {
    return { safe: false, reason: 'credentials_in_url' };
  }

  return { safe: true };
}

/**
 * Resolves a post-action redirect against an allowlist of owned origins.
 *
 * Returns the fallback rather than throwing, because every caller wants a
 * destination and none of them has anything useful to do with an error. The
 * safe default is the deployment's own page.
 *
 * A relative path is accepted and returned as-is: it cannot leave the origin,
 * which is the whole property being protected. `//evil.example` is *not*
 * relative — it is protocol-relative and leaves the origin — which is why the
 * check is not simply "starts with a slash".
 */
export function resolveSafeRedirect(input: {
  readonly candidate: string | null | undefined;
  readonly allowedOrigins: readonly string[];
  readonly fallback: string;
}): string {
  const { candidate, allowedOrigins, fallback } = input;

  if (!candidate) return fallback;
  // Protocol-relative and backslash variants both leave the origin while
  // looking like a path.
  if (candidate.startsWith('//') || candidate.startsWith('/\\') || candidate.startsWith('\\')) {
    return fallback;
  }
  if (candidate.startsWith('/')) return candidate;

  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return fallback;
  }

  // Compared on the parsed origin rather than by prefix. A prefix test accepts
  // `https://procli.example.com.evil.test`, which is the bug this function
  // exists to prevent.
  return allowedOrigins.includes(url.origin) ? url.toString() : fallback;
}
