import { auth } from "@clerk/nextjs/server";
import { z } from "zod";

const projectSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
});

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return sameOriginRequiredJson();
  }

  const { userId } = auth();

  if (!userId) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json();
  const input = projectSchema.parse(body);

  const project = await prisma.project.create({
    data: {
      name: input.name,
      description: input.description,
      userId,
    },
  });

  return Response.json(project);
}
