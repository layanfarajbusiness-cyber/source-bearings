import "server-only";

export async function createProjectForUser(
  userId: string,
  input: { name: string; description?: string },
) {
  return prisma.project.create({
    data: {
      ownerId: userId,
      name: input.name,
      description: input.description,
    },
  });
}
