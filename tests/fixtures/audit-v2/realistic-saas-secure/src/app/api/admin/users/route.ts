import { z } from "zod";

const deleteUserSchema = z.object({
  userId: z.string().min(1),
});

export async function DELETE(req: Request) {
  if (!isSameOriginRequest(req)) {
    return sameOriginRequiredJson();
  }

  const session = await getServerSession();

  if (!session?.user?.id) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const currentUser = await db.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });

  if (currentUser?.role !== "admin") {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await req.json();
  const parsed = deleteUserSchema.parse(body);

  await db.user.delete({
    where: { id: parsed.userId },
  });

  return Response.json({ ok: true });
}
