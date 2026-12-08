import { getDatabaseUrl, shouldUsePostgresStore } from "../database/database-url";
import { createInMemoryServerStore } from "./in-memory-store";
import { createPostgresServerStore } from "./postgres-store";
import type { ProcliServerStore } from "./server-store";

export async function createServerStore(): Promise<ProcliServerStore> {
  if (!shouldUsePostgresStore()) {
    return createInMemoryServerStore();
  }

  return createPostgresServerStore({
    connectionString: getDatabaseUrl(),
  });
}
