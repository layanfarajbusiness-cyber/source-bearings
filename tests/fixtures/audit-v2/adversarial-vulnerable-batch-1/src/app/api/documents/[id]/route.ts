async function loadDocument(documentId: string) {
  return prisma.document.findFirst({
    where: {
      id: documentId,
    },
  });
}

export async function GET(_request: Request, ctx: { params: { id: string } }) {
  const record = await loadDocument(ctx.params.id);
  return Response.json(record);
}
