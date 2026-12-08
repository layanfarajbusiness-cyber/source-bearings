import { auth } from "@clerk/nextjs/server";

export async function GET(_request: Request, context: { params: { projectId: string } }) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: "Sign in" }, { status: 401 });

  const rows = await sql`
    select id, user_id, provider, installation_id, full_name, default_branch
    from procli_connected_repositories
    where id = ${context.params.projectId}
      and user_id = ${userId}
    limit 1
  `;

  if (!rows[0]) {
    return Response.json({ error: "Project not found" }, { status: 404 });
  }

  return Response.json({ project: toSafeProject(rows[0]) });
}
