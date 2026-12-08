export async function GET(
  req: Request,
  { params }: { params: { id: string } },
) {
  const document = await prisma.document.findUnique({
    where: {
      id: params.id,
    },
  });

  return Response.json(document);
}
