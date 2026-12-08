import { auth } from "@clerk/nextjs/server";
import {
  isSameOriginRequest,
  sameOriginRequiredJson,
} from "@/lib/http/request-guards";

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) return sameOriginRequiredJson();

  const { userId } = await auth();
  if (!userId) return Response.json({ error: "Sign in" }, { status: 401 });

  const body = projectRequestSchema.parse(await request.json());
  const repository = await getConnectedRepositoryById({
    userId,
    projectId: body.projectId,
  });
  if (!repository) {
    return Response.json({ error: "Project not found" }, { status: 404 });
  }

  const githubToken = await createInstallationToken(repository.installation_id);
  const engineResult = await runProcliEngineScan({
    userId,
    githubToken,
    repoUrl: `https://github.com/${repository.full_name}`,
  });

  return Response.json({
    ok: true,
    scan: toSafeScanResponse({
      repository,
      result: toSafeEngineScanResult(engineResult),
    }),
  });
}
