export async function requireUser() {
  return { id: "user_123", role: "user", tenantId: "tenant_123" };
}

export async function requireAdmin() {
  return { id: "admin_123", role: "admin", tenantId: "tenant_123" };
}

export async function getAuthUserFromRequest(_req: Request) {
  return { id: "user_123", tenantId: "tenant_123" };
}
