import type { ProcliServerStore } from "./server-store";
import type {
  ProcliApiKeyRecord,
  ProcliScanEventRecord,
  ProcliUsageCounterRecord,
  ProcliUserRecord,
} from "../types/server-records";

export function createInMemoryServerStore(): ProcliServerStore {
  const users = new Map<string, ProcliUserRecord>();
  const apiKeys = new Map<string, ProcliApiKeyRecord>();
  const usageCounters = new Map<string, ProcliUsageCounterRecord>();
  const scanEvents = new Map<string, ProcliScanEventRecord>();

  return {
    users,
    apiKeys,
    usageCounters,

    async findUserByEmailOrGoogleId(input) {
      const normalizedEmail = input.email.trim().toLowerCase();

      for (const user of users.values()) {
        if (user.email === normalizedEmail) {
          return user;
        }

        if (input.googleId && user.googleId === input.googleId) {
          return user;
        }
      }

      return undefined;
    },

    async findUserById(userId) {
      return users.get(userId);
    },

    async createUser(user) {
      users.set(user.id, user);
    },

    async createApiKey(apiKey) {
      apiKeys.set(apiKey.id, apiKey);
    },

      async findActiveApiKeyByUserId(userId) {
        for (const apiKey of apiKeys.values()) {
          if (apiKey.userId === userId && apiKey.status === "active") {
            return apiKey;
          }
        }

        return undefined;
      },

    async findActiveApiKeyByHash(keyHash) {
      for (const apiKey of apiKeys.values()) {
        if (apiKey.keyHash === keyHash && apiKey.status === "active") {
          return apiKey;
        }
      }

      return undefined;
    },

    async touchApiKeyLastUsedAt(input) {
      const apiKey = apiKeys.get(input.apiKeyId);

      if (!apiKey) {
        return;
      }

      apiKeys.set(apiKey.id, {
        ...apiKey,
        lastUsedAt: input.lastUsedAt,
      });
    },

    async getUsageCounter(id) {
      return usageCounters.get(id);
    },

    async saveUsageCounter(counter) {
      usageCounters.set(counter.id, counter);
    },

    async listUsageCounters() {
      return Array.from(usageCounters.values());
    },

    async recordScanEvent(scanEvent) {
      scanEvents.set(scanEvent.id, scanEvent);
    },
  };
}
