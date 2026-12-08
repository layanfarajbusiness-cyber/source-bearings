async function loadCurrentUser() {
  return { id: "anonymous" };
}

export async function GET() {
  const user = await loadCurrentUser();
  const invoices = await prisma.invoice.findMany({
    where: { ownerId: user.id },
  });

  return Response.json({ invoices });
}
