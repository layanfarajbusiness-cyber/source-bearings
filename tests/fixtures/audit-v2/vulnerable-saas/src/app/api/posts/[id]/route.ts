export async function GET(
  request: Request,
  { params }: { params: { id: string } },
) {
  // Vulnerability 1: IDOR / direct object lookup.
  // P06-V2 should detect params.id used without userId / ownerId / tenant scope.
  const post = await db.post.findUnique({
    where: {
      id: params.id,
    },
  });

  return Response.json(post);
}

export async function PATCH(
  request: Request,
  { params }: { params: { id: string } },
) {
  const body = await request.json();

  // Vulnerability 2: write by request-controlled object ID without ownership scope.
  // P06-V2 should detect this as critical.
  await db.post.update({
    where: {
      id: params.id,
    },
    data: {
      title: body.title,
      content: body.content,
      published: body.published,
    },
  });

  // Vulnerability 3: write without validation.
  // P07-V2 should detect request body fields reaching a database write.
  await db.auditLog.create({
    data: {
      action: "post_updated",
      postId: params.id,
      metadata: body,
    },
  });

  return Response.json({ ok: true });
}

export async function DELETE(
  request: Request,
  { params }: { params: { id: string } },
) {
  // Vulnerability 4: delete by params.id without ownership scope.
  // P06-V2 should detect this as critical.
  await db.post.delete({
    where: {
      id: params.id,
    },
  });

  return Response.json({ ok: true });
}

const db = {
  post: {
    findUnique: async (_input: unknown) => ({
      id: "post_123",
      title: "Example post",
    }),
    update: async (_input: unknown) => ({ ok: true }),
    delete: async (_input: unknown) => ({ ok: true }),
  },
  auditLog: {
    create: async (_input: unknown) => ({ ok: true }),
  },
};