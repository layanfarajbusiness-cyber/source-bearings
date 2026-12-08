import "server-only";

export type AuthUser = {
  id: string;
  role: "user" | "admin";
};

export async function requireAuth(): Promise<AuthUser> {
  return { id: "user_123", role: "user" };
}

export async function requireAdmin(): Promise<AuthUser> {
  const user = await requireAuth();

  if (user.role !== "admin") {
    throw new Error("Forbidden");
  }

  return user;
}

export async function getAuthUserFromRequest(
  _req: unknown,
): Promise<AuthUser | null> {
  return { id: "user_123", role: "user" };
}
