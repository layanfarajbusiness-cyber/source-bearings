import { requireUser } from "../../../lib/auth/session";
import { projectSchema } from "../../../lib/validation/project";
import { createProjectForUser } from "../../../lib/services/projects";

export async function POST(req: Request) {
  const user = await requireUser();
  const input = projectSchema.parse(await req.json());

  const project = await createProjectForUser(input, user.id);

  return Response.json(project);
}
