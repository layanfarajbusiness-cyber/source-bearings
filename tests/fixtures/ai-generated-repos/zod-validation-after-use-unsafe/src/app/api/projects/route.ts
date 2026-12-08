import { z } from "zod";

const schema = z.object({
  name: z.string().min(1),
});

export async function POST(req: Request) {
  const body = await req.json();

  const project = await prisma.project.create({
    data: { name: body.name },
  });

  schema.parse(body);

  return Response.json(project);
}
