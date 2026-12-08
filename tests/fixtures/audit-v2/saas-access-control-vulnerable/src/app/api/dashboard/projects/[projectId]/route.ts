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

  return Response.json({ project: rows[0] });
}
