import "server-only";

export async function getDocumentForUser(documentId: string, userId: string) {
  return prisma.document.findFirst({
    where: {
      id: documentId,
      ownerId: userId,
    },
  });
}
