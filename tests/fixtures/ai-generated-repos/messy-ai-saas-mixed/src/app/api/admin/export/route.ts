export async function GET() {
  const users = await prisma.user.findMany({
    select: {
      id: true,
      email: true,
      passwordHash: true,
      stripeCustomerId: true,
    },
  });

  return Response.json({ users });
}
