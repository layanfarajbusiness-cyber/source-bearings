import { getCurrentUser } from "@/lib/auth";
import { postUpdateSchema } from "@/lib/validation";

export async function GET(
  request: Request,
  { params }: { params: { id: string } },
) {
  const currentUser = await getCurrentUser();

  if (!currentUser) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Secure pattern:
  // - The object ID comes from params.
  // - Access is scoped by the trusted authenticated user ID.
  // - findFirst is used with both id + ownerId, not id alone.
  const post = await db.post.findFirst({
    where: {
      id: params.id,
      ownerId: currentUser.id,
    },
    select: {
      id: true,
      title: true,
      content: true,
      published: true,
      ownerId: true,
    },
  });

  if (!post) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }

  return Response.json(post);
}

export async function PATCH(
  request: Request,
  { params }: { params: { id: string } },
) {
  const currentUser = await getCurrentUser();

  if (!currentUser) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json();
  const parsed = postUpdateSchema.safeParse(body);

  if (!parsed.success) {
    return Response.json({ error: "Invalid input" }, { status: 400 });
  }

  // Secure pattern:
  // - Input is validated before write.
  // - Update is scoped by params.id + trusted ownerId.
  // - Only parsed fields are written.
  await db.post.update({
    where: {
      id: params.id,
      ownerId: currentUser.id,
    },
    data: {
      title: parsed.data.title,
      content: parsed.data.content,
      published: parsed.data.published,
    },
  });

  return Response.json({ ok: true });
}

export async function DELETE(
  request: Request,
  { params }: { params: { id: string } },
) {
  const currentUser = await getCurrentUser();

  if (!currentUser) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Secure pattern:
  // - Delete is scoped by params.id + trusted ownerId.
  // - No client-provided ownership value is trusted.
  await db.post.delete({
    where: {
      id: params.id,
      ownerId: currentUser.id,
    },
  });

  return Response.json({ ok: true });
}

const db = {
  post: {
    findFirst: async (_input: unknown) => ({
      id: "post_123",
      title: "Secure post",
      content: "Only owner can read this.",
      published: false,
      ownerId: "user_123",
    }),
    update: async (_input: unknown) => ({ ok: true }),
    delete: async (_input: unknown) => ({ ok: true }),
  },
};