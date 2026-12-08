export async function DELETE(req: Request) {
  const body = await req.json();

  await db.user.delete({
    where: {
      id: body.userId,
    },
  });

  return Response.json({ ok: true });
}
