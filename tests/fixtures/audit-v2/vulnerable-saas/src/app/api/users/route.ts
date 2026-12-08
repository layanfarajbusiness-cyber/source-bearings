import { updateUserRole } from "@/lib/user-service";

export async function POST(request: Request) {
  const body = await request.json();

  // Vulnerability 1: client-controlled role/plan decision.
  // P10-V2 should detect body.role reaching an admin decision.
  if (body.role === "admin") {
    await deleteUser(body.userId);
  }

  // Vulnerability 2: cross-file taint.
  // The request body is passed into an imported service function.
  // Cross-file taint should detect body -> updateUserRole(input) -> input.role decision.
  await updateUserRole(body);

  // Vulnerability 3: write without validation.
  // P07-V2 should detect user-controlled input written directly.
  await db.user.update({
    where: {
      id: body.userId,
    },
    data: {
      role: body.role,
      name: body.name,
    },
  });

  return Response.json({ ok: true });
}

async function deleteUser(userId: string) {
  await db.user.delete({
    where: {
      id: userId,
    },
  });
}

const db = {
  user: {
    update: async (_input: unknown) => ({ ok: true }),
    delete: async (_input: unknown) => ({ ok: true }),
  },
};