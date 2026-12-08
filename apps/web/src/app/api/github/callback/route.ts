import { NextResponse } from 'next/server';

import type { ProviderInstallationSummary } from '@procli/contracts';

import { apiSend } from '../../../../server/api-client';
import { repositoriesPath } from '../../../../features/repository-context/navigation';

/**
 * Where GitHub sends the browser after the app is installed.
 *
 * Three things have to be true before anything is recorded: the redirect
 * carries an installation id in the shape GitHub produces, the state was signed
 * by this deployment, and the cookie proves that state was issued to this
 * browser. Missing any one of them, the id is discarded — an installation id is
 * a claim until the handshake backs it, and acting on an unbacked claim is how
 * one workspace ends up connected to another's repositories.
 *
 * The route never explains *which* check failed. That distinction is only
 * useful to someone probing it.
 */
export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<NextResponse> {
  const url = new URL(request.url);
  const installationId = url.searchParams.get('installation_id');
  const state = url.searchParams.get('state');

  // GitHub sends `setup_action=request` when the installer could not approve
  // the install themselves and asked an org owner instead. Nothing is connected
  // yet, and saying so beats a generic failure for something that went right.
  if (url.searchParams.get('setup_action') === 'request') {
    return finish('connection=REQUESTED');
  }

  if (!installationId || !/^\d+$/.test(installationId)) {
    return refuse('installation_id', url);
  }

  if (!state) {
    return refuse('state', url);
  }

  const result = await apiSend<ProviderInstallationSummary>('/v1/github/callback', {
    method: 'POST',
    body: { provider: 'github', installationId, state },
  });

  return finish(
    result.status === 'OK'
      ? `connection=CONNECTED&account=${encodeURIComponent(result.data.accountLogin)}`
      : `connection_error=${encodeURIComponent(result.code)}`,
  );
}

/**
 * Refuses the callback, and says server-side which parameter was missing.
 *
 * The browser still gets one undifferentiated code — which check failed is only
 * useful to someone probing the endpoint. But it is also the first thing anyone
 * debugging a failing install needs, and with nothing recorded anywhere the
 * three ways to reach this line were indistinguishable from outside *and* from
 * inside. So the distinction moves to the server log, where the operator can
 * see it and a prober cannot.
 *
 * Only the *names* of the parameters GitHub sent are logged, never their
 * values: `state` is a single-use credential and an installation id identifies
 * a customer's account.
 */
function refuse(missing: 'installation_id' | 'state', url: URL): NextResponse {
  console.warn(
    JSON.stringify({
      level: 'warn',
      service: 'procli-web',
      event: 'github_callback_refused',
      missing,
      received: [...url.searchParams.keys()].sort(),
      detail:
        missing === 'state'
          ? 'GitHub did not return the handshake state. The install link must be one that preserves it, and the App must redirect to the Setup URL.'
          : 'GitHub did not return a numeric installation id.',
    }),
  );
  return finish(`connection_error=${missing === 'state' ? 'INSTALL_STATE_MISSING' : 'INSTALL_HANDSHAKE_INVALID'}`);
}

/** Lands back on the connect page. State redemption is durable in PostgreSQL. */
function finish(query: string): NextResponse {
  const origin = process.env.PROCLI_WEB_PUBLIC_ORIGIN ?? 'http://localhost:3000';
  return NextResponse.redirect(new URL(`${repositoriesPath()}?${query}`, origin));
}
