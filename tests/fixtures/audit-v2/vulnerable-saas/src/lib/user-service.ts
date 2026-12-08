export async function updateUserRole(input: {
  userId: string;
  role: string;
  name?: string;
}) {
  // Vulnerable cross-file pattern:
  // The API route passes request body into this service.
  // This service trusts input.role for an admin decision.
  if (input.role === "admin") {
    await exportAllUsers();
  }

  return db.user.update({
    where: {
      id: input.userId,
    },
    data: {
      role: input.role,
      name: input.name,
    },
  });
}

async function exportAllUsers() {
  return db.user.findMany();
}

const db = {
  user: {
    update: async (_input: unknown) => ({ ok: true }),
    findMany: async () => [],
  },
};
