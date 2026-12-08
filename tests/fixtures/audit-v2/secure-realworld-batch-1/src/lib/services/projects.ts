export async function createProjectForUser(
  input: { name: string; description?: string },
  userId: string,
) {
  return prisma.project.create({
    data: {
      name: input.name,
      description: input.description,
      ownerId: userId,
    },
  });
}
