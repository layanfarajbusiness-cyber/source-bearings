import { requireAuth } from "../../../lib/auth/session";
import { parseProjectInput } from "../../../lib/validation/project";
import { createProjectForUser } from "../../../lib/services/projects";

export async function POST(req: Request) {
  const user = await requireAuth();
  const input = parseProjectInput(await req.json());

  const project = await createProjectForUser(user.id, input);

  return Response.json(project);
}
