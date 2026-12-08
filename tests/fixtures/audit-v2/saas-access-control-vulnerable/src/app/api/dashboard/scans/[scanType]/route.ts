import { auth } from "@clerk/nextjs/server";

export async function POST(request: Request) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: "Sign in" }, { status: 401 });

  const body = await request.json();
  const githubToken = await createInstallationToken(body.installationId);
  const repository = await getConnectedRepositoryById({
    userId,
    projectId: body.projectId,
  });
  const engineResult = await runProcliEngineScan({
    userId,
    githubToken,
    repoUrl: `https://github.com/${repository.full_name}`,
  });

  return Response.json({
    ok: true,
    scan: {
      summary: engineResult.summary,
      findings: engineResult.findings,
      serverBuild: engineResult.serverBuild,
      terminalReport: engineResult.terminalReport,
    },
  });
}
