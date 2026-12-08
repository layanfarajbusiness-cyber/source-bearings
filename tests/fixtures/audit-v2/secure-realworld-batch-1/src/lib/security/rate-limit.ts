export async function enforceRateLimit(_key: string) {
  return { allowed: true };
}

export async function assertRateLimit(_key: string) {
  return true;
}

export async function requireRateLimit(_key: string) {
  return true;
}
