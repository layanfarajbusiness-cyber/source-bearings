import { NextResponse } from 'next/server';

import { apiSend } from '../../../../server/api-client';
import { repositoriesPath } from '../../../../features/repository-context/navigation';

/**
 * Starts the GitHub install.
 *
 * The install URL is asked of the API rather than assembled here, so the app
 * slug lives with the credentials it belongs to and the browser tier holds no
 * provider configuration at all. What this route does own is the handshake: it
 * mints the state, sets the cookie that binds it to this browser, and sends the
 * browser on.
 */
export const dynamic = 'force-dynamic';

export async function GET(): Promise<NextResponse> {
  const handshake = await apiSend<{ installUrl: string }>('/v1/github/install-state', {
    method: 'POST',
  });

  if (handshake.status === 'UNAVAILABLE') {
    return NextResponse.redirect(
      absolute(`${repositoriesPath()}?connection_error=${encodeURIComponent(handshake.code)}`),
    );
  }

  const target = new URL(handshake.data.installUrl);

  /*
   * Records which install entry point the API handed back, and whether it
   * carried a state.
   *
   * The link is built API-side, so a deployment whose frontend is current and
   * whose API is not will keep sending people to the old entry point — the one
   * that drops `state` — and the only visible symptom is a failed handshake
   * fifteen seconds later, on the *other* service. This line says which entry
   * point was actually used, so that stops being a guess.
   *
   * The state value is never logged: it is a single-use credential, and knowing
   * one was attached is the whole question. Only the path and that flag.
   */
  console.info(
    JSON.stringify({
      level: 'info',
      service: 'procli-web',
      event: 'github_install_started',
      entryPoint: `${target.host}${target.pathname}`,
      carriesState: target.searchParams.has('state'),
    }),
  );

  return NextResponse.redirect(target);
}

/**
 * Builds an absolute URL from the deployment's own public origin.
 *
 * Deliberately not derived from the request's `Host` header: that header is
 * attacker-controlled, and a redirect built from it is a redirect an attacker
 * chooses the destination of.
 */
function absolute(path: string): URL {
  const origin = process.env.PROCLI_WEB_PUBLIC_ORIGIN ?? 'http://localhost:3000';
  return new URL(path, origin);
}
