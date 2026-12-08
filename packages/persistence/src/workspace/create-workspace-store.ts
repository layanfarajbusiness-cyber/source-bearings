/**
 * Selects the manifest store implementation, mirroring `create-server-store.ts`:
 * Postgres when `PROCLI_STORE_MODE=postgres`, otherwise in-memory.
 */
import { getDatabaseUrl, shouldUsePostgresStore } from "../database/database-url";
import { createInMemoryWorkspaceStore, type WorkspaceStore } from "./workspace-store";
import { createPostgresWorkspaceStore } from "./postgres-workspace-store";

export async function createWorkspaceStore(): Promise<WorkspaceStore> {
  if (!shouldUsePostgresStore()) {
    return createInMemoryWorkspaceStore();
  }
  return createPostgresWorkspaceStore({ connectionString: getDatabaseUrl() });
}
