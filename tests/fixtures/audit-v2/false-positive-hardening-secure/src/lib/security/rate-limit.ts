import "server-only";

export async function checkRateLimit(_key: string): Promise<boolean> {
  return true;
}

export async function enforceRateLimit(key: string): Promise<void> {
  const allowed = await checkRateLimit(key);

  if (!allowed) {
    throw new Error("Too many requests");
  }
}
