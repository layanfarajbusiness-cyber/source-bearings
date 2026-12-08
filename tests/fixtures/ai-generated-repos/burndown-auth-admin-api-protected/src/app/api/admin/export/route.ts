export async function GET() {
  await requireAdmin();

  const users = await prisma.user.findMany({
    select: { id: true, email: true, role: true },
  });

  return Response.json({ users });
}
