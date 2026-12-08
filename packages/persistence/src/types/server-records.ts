import type { ProcliCommand } from "@procli/shared/types/analysis";

export type ProcliUserStatus = "active" | "disabled";

export type ProcliUserRecord = {
  id: string;
  email: string;
  name?: string;
  googleId?: string;
  status: ProcliUserStatus;
  createdAt: string;
  updatedAt: string;
};

export type ProcliApiKeyStatus = "active" | "revoked";

export type ProcliApiKeyRecord = {
  id: string;
  userId: string;
  keyHash: string;
  keyPrefix: string;
  keyLast4: string;
  status: ProcliApiKeyStatus;
  createdAt: string;
  lastUsedAt?: string;
  revokedAt?: string;
};

export type ProcliUsagePeriod = "daily" | "monthly";

export type ProcliUsageCounterRecord = {
  id: string;
  userId: string;
  apiKeyId: string;
  command: ProcliCommand;
  period: ProcliUsagePeriod;
  periodKey: string;
  count: number;
  createdAt: string;
  updatedAt: string;
};

export type ProcliScanEventRecord = {
  id: string;
  userId: string;
  apiKeyId: string;
  command: ProcliCommand;
  createdAt: string;
  payloadSizeBytes: number;
  summaryRisk?: string;
  findingsCount?: number;
};
