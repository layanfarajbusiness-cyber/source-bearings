import { getServerConfig } from "@procli/shared/config/server-config";
import type { ProcliCommand } from "@procli/shared/types/analysis";
import type {
  ProcliApiKeyRecord,
  ProcliUsageCounterRecord,
  ProcliUsagePeriod,
  ProcliUserRecord,
} from "@procli/persistence/types/server-records";
import type { ProcliServerStore } from "@procli/persistence/store/server-store";

function dailyPeriodKey(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

function monthlyPeriodKey(date = new Date()): string {
  return date.toISOString().slice(0, 7);
}

function usageCounterId(input: {
  userId: string;
  apiKeyId: string;
  command: ProcliCommand;
  period: ProcliUsagePeriod;
  periodKey: string;
}): string {
  return [
    input.userId,
    input.apiKeyId,
    input.command,
    input.period,
    input.periodKey,
  ].join(":");
}

async function getOrCreateUsageCounter(input: {
  command: ProcliCommand;
  user: ProcliUserRecord;
  apiKey: ProcliApiKeyRecord;
  store: ProcliServerStore;
  period: ProcliUsagePeriod;
  periodKey: string;
}): Promise<ProcliUsageCounterRecord> {
  const id = usageCounterId({
    userId: input.user.id,
    apiKeyId: input.apiKey.id,
    command: input.command,
    period: input.period,
    periodKey: input.periodKey,
  });

  const existing = await input.store.getUsageCounter(id);

  if (existing) {
    return existing;
  }

  const now = new Date().toISOString();

  const created: ProcliUsageCounterRecord = {
    id,
    userId: input.user.id,
    apiKeyId: input.apiKey.id,
    command: input.command,
    period: input.period,
    periodKey: input.periodKey,
    count: 0,
    createdAt: now,
    updatedAt: now,
  };

  await input.store.saveUsageCounter(created);

  return created;
}

function assertCounterWithinLimit(input: {
  counter: ProcliUsageCounterRecord;
  limit: number;
  period: ProcliUsagePeriod;
  command: ProcliCommand;
}): void {
  if (input.counter.count >= input.limit) {
    throw new Error(
      `${input.period} ${input.command} limit reached. Limit: ${input.limit}.`,
    );
  }
}

export async function assertWithinUsageLimit(input: {
  command: ProcliCommand;
  user: ProcliUserRecord;
  apiKey: ProcliApiKeyRecord;
  store: ProcliServerStore;
}): Promise<void> {
  const config = getServerConfig();

  const dailyCounter = await getOrCreateUsageCounter({
    ...input,
    period: "daily",
    periodKey: dailyPeriodKey(),
  });

  const monthlyCounter = await getOrCreateUsageCounter({
    ...input,
    period: "monthly",
    periodKey: monthlyPeriodKey(),
  });

  assertCounterWithinLimit({
    counter: dailyCounter,
    limit: config.dailyLimit,
    period: "daily",
    command: input.command,
  });

  assertCounterWithinLimit({
    counter: monthlyCounter,
    limit: config.monthlyLimit,
    period: "monthly",
    command: input.command,
  });
}

export async function incrementUsage(input: {
  command: ProcliCommand;
  user: ProcliUserRecord;
  apiKey: ProcliApiKeyRecord;
  store: ProcliServerStore;
}): Promise<void> {
  const now = new Date().toISOString();

  const dailyCounter = await getOrCreateUsageCounter({
    ...input,
    period: "daily",
    periodKey: dailyPeriodKey(),
  });

  const monthlyCounter = await getOrCreateUsageCounter({
    ...input,
    period: "monthly",
    periodKey: monthlyPeriodKey(),
  });

  await input.store.saveUsageCounter({
    ...dailyCounter,
    count: dailyCounter.count + 1,
    updatedAt: now,
  });

  await input.store.saveUsageCounter({
    ...monthlyCounter,
    count: monthlyCounter.count + 1,
    updatedAt: now,
  });
}
