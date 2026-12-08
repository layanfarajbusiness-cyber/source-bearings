import { MIN_PREVIEW_SECRET_LENGTH } from '@procli/contracts';

/**
 * Readiness: whether this instance holds what it needs to serve.
 *
 * Which credentials those are depends on the authenticator. A preview
 * deployment holds no Clerk keys by design, so reporting it unready for missing
 * them would leave a correctly configured service permanently failing its
 * health check.
 *
 * Only names are reported, never values — a readiness endpoint is reachable by
 * anyone who can reach the service.
 */
export function GET(): Response {
  const preview = process.env.PROCLI_PREVIEW_MODE?.trim() === '1';

  const required = preview
    ? ['PROCLI_PREVIEW_SECRET', 'PROCLI_API_URL', 'PROCLI_WEB_PUBLIC_ORIGIN']
    : ['NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY', 'CLERK_SECRET_KEY', 'PROCLI_API_URL', 'PROCLI_WEB_PUBLIC_ORIGIN'];

  const missing = required.filter((name) => !process.env[name]?.trim());

  // Present but too short is its own failure. Falling back to Clerk on a short
  // secret would report a service unready for keys the operator never intended
  // to set, which sends them looking in the wrong place entirely.
  if (preview && (process.env.PROCLI_PREVIEW_SECRET?.trim().length ?? 0) > 0) {
    if ((process.env.PROCLI_PREVIEW_SECRET?.trim().length ?? 0) < MIN_PREVIEW_SECRET_LENGTH) {
      missing.push(`PROCLI_PREVIEW_SECRET_must_be_at_least_${MIN_PREVIEW_SECRET_LENGTH}_characters`);
    }
  }

  if (process.env.NODE_ENV === 'production' && process.env.PROCLI_WEB_FIXTURES === '1') {
    missing.push('PROCLI_WEB_FIXTURES_must_be_0');
  }

  return Response.json(
    missing.length === 0
      ? { status: 'ready', service: 'procli-web', auth: preview ? 'preview' : 'clerk' }
      : { status: 'not_ready', missing },
    { status: missing.length === 0 ? 200 : 503 },
  );
}
