import { getCurrentUser } from "@/lib/auth";
import { updateUserProfile } from "@/lib/user-service";
import { userProfileSchema } from "@/lib/validation";

export async function POST(request: Request) {
  const currentUser = await getCurrentUser();

  if (!currentUser) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json();
  const parsed = userProfileSchema.safeParse(body);

  if (!parsed.success) {
    return Response.json({ error: "Invalid input" }, { status: 400 });
  }

  // Secure pattern:
  // - Role is NOT taken from client input.
  // - User identity comes from trusted server-side auth.
  // - Input is validated before use.
  // - Update is scoped by authenticated user id.
  await updateUserProfile({
    userId: currentUser.id,
    name: parsed.data.name,
    bio: parsed.data.bio,
  });

  return Response.json({ ok: true });
}

export async function GET() {
  const currentUser = await getCurrentUser();

  if (!currentUser) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const user = await db.user.findFirst({
    where: {
      id: currentUser.id,
    },
    select: {
      id: true,
      name: true,
      bio: true,
      role: true,
    },
  });

  return Response.json(user);
}

const db = {
  user: {
    findFirst: async (_input: unknown) => ({
      id: "user_123",
      name: "Secure User",
      bio: "Safe profile",
      role: "user",
    }),
  },
};