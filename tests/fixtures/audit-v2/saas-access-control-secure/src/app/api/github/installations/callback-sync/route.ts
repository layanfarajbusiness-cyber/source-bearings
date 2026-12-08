import { auth } from "@clerk/nextjs/server";
import {
  GITHUB_INSTALL_STATE_COOKIE,
  getCookieValue,
  verifyGitHubInstallState,
} from "@/lib/github/install-state";
import {
  isSameOriginRequest,
  sameOriginRequiredJson,
} from "@/lib/http/request-guards";

export async function GET(request: Request) {
  if (!isSameOriginRequest(request)) return sameOriginRequiredJson();

  const { userId } = await auth();
  const url = new URL(request.url);
  const installationId = url.searchParams.get("installation_id");
  const state = url.searchParams.get("state");
  const stateCookie = getCookieValue(
    request.headers.get("cookie"),
    GITHUB_INSTALL_STATE_COOKIE,
  );

  if (!userId || !installationId) {
    return Response.json({ ok: false }, { status: 401 });
  }

  if (!verifyGitHubInstallState({ state, stateCookie, userId })) {
    const denied = Response.json({ ok: false }, { status: 403 });
    denied.cookies.set(GITHUB_INSTALL_STATE_COOKIE, "", {
      maxAge: 0,
      path: "/",
    });
    return denied;
  }

  const repositories = await listInstallationRepositories(installationId);
  await replaceConnectedRepositoriesForInstallation({
    userId,
    installationId,
    repositories,
  });

  const response = Response.json({ ok: true });
  response.cookies.set(GITHUB_INSTALL_STATE_COOKIE, "", {
    maxAge: 0,
    path: "/",
  });
  return response;
}
