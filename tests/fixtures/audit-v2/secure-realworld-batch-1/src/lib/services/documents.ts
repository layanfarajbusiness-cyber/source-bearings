export async function getDocumentForUser(
  documentId: string,
  userId: string,
  tenantId: string,
) {
  return prisma.document.findFirst({
    where: {
      id: documentId,
      ownerId: userId,
      tenantId,
    },
  });
}
