import type {
  ProcliApiKeyRecord,
  ProcliScanEventRecord,
  ProcliUsageCounterRecord,
  ProcliUserRecord,
} from "../types/server-records";

export type ProcliServerStore = {
  /**
   * In-memory compatibility maps.
   * Postgres/Supabase adapters may expose empty maps, but server logic should use methods below.
   */
  users: Map<string, ProcliUserRecord>;
  apiKeys: Map<string, ProcliApiKeyRecord>;
  usageCounters: Map<string, ProcliUsageCounterRecord>;

  findUserByEmailOrGoogleId(input: {
    email: string;
    googleId?: string;
  }): Promise<ProcliUserRecord | undefined>;

  findUserById(userId: string): Promise<ProcliUserRecord | undefined>;

  createUser(user: ProcliUserRecord): Promise<void>;

  createApiKey(apiKey: ProcliApiKeyRecord): Promise<void>;

  findActiveApiKeyByUserId(
    userId: string,
  ): Promise<ProcliApiKeyRecord | undefined>;

  findActiveApiKeyByHash(
    keyHash: string,
  ): Promise<ProcliApiKeyRecord | undefined>;

  touchApiKeyLastUsedAt(input: {
    apiKeyId: string;
    lastUsedAt: string;
  }): Promise<void>;

  getUsageCounter(
    id: string,
  ): Promise<ProcliUsageCounterRecord | undefined>;

  saveUsageCounter(counter: ProcliUsageCounterRecord): Promise<void>;

  listUsageCounters(): Promise<ProcliUsageCounterRecord[]>;

  recordScanEvent(scanEvent: ProcliScanEventRecord): Promise<void>;
};
