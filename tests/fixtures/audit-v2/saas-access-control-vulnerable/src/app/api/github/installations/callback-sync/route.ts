import { auth } from "@clerk/nextjs/server";

export async function GET(request: Request) {
  const { userId } = await auth();
  const url = new URL(request.url);
  const installationId = url.searchParams.get("installation_id");

  if (!userId || !installationId) {
    return Response.json({ ok: false }, { status: 401 });
  }

  const repositories = await listInstallationRepositories(installationId);

  await replaceConnectedRepositoriesForInstallation({
    userId,
    installationId,
    repositories,
  });

  return Response.json({ ok: true });
}
