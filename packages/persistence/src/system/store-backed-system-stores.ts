/**
 * The system-model read store, over the collaboration store.
 *
 * Same shape and same reason as the risk one beside it: the projection is
 * written by the worker and read by the API, so it has to live in the database
 * both processes share rather than in whichever process happened to build it.
 */
import type { SystemReadModelStore } from "@procli/domain/system-model";

import type { CollaborationStore } from "../collaboration/collaboration-store";
import { inheritDurability } from "../durability";

export function createStoreBackedSystemReadStore(input: {
  readonly store: CollaborationStore;
}): SystemReadModelStore {
  const { store } = input;

  // Durable exactly when the store behind it is, never unconditionally.
  return inheritDurability({
    find: (key) =>
      store.withUnitOfWork({ tenantId: key.tenantId, userId: null }, (unitOfWork) =>
        unitOfWork.system.readModels.find(key),
      ),
    save: (projection) =>
      store.withUnitOfWork({ tenantId: projection.tenantId, userId: null }, (unitOfWork) =>
        unitOfWork.system.readModels.save(projection),
      ),
    invalidateProject: (tenantId, projectId) =>
      store.withUnitOfWork({ tenantId, userId: null }, (unitOfWork) =>
        unitOfWork.system.readModels.invalidateProject(tenantId, projectId),
      ),
  }, store);
}
