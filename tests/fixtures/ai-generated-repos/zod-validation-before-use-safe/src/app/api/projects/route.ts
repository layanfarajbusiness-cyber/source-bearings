import { z } from "zod";

const schema = z.object({
  name: z.string().min(1),
});

export async function POST(req: Request) {
  const input = schema.parse(await req.json());

  const project = await prisma.project.create({
    data: { name: input.name },
  });

  return Response.json(project);
}
