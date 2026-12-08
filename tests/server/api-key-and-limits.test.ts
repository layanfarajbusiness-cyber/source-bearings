import { describe, expect, test } from "vitest";

import { verifyApiKey } from "../../apps/api/src/auth/verify-api-key";
import {
  assertWithinUsageLimit,
  incrementUsage,
} from "@procli/application/limits/usage-limits";
import { createInMemoryServerStore } from "@procli/persistence/store/in-memory-store";
import { createBetaUserWithApiKey } from "@procli/application/identity/create-beta-user";

describe("server API keys and usage limits", () => {
  test("creates a beta user with a plaintext API key that can be verified", async () => {
    process.env.PROCLI_KEY_PEPPER = "test-pepper";

    const store = createInMemoryServerStore();

    const created = await createBetaUserWithApiKey({
      email: "beta@example.com",
      name: "Beta User",
      googleId: "google-123",
      store,
    });

    expect(created.plainTextApiKey).toMatch(/^procli_beta_sk_/);
    expect(created.apiKey.keyHash).not.toBe(created.plainTextApiKey);

    const verified = await verifyApiKey({
      authorizationHeader: `Bearer ${created.plainTextApiKey}`,
      store,
    });

    expect(verified.user.email).toBe("beta@example.com");
    expect(verified.apiKey.id).toBe(created.apiKey.id);
  });

  test("enforces daily usage limits per command", async () => {
    process.env.PROCLI_KEY_PEPPER = "test-pepper";
    process.env.PROCLI_DAILY_LIMIT = "2";
    process.env.PROCLI_MONTHLY_LIMIT = "100";

    const store = createInMemoryServerStore();

    const created = await createBetaUserWithApiKey({
      email: "daily-limit@example.com",
      store,
    });

    const input = {
      command: "quality" as const,
      user: created.user,
      apiKey: created.apiKey,
      store,
    };

    await assertWithinUsageLimit(input);
    await incrementUsage(input);

    await assertWithinUsageLimit(input);
    await incrementUsage(input);

    await expect(assertWithinUsageLimit(input)).rejects.toThrow(
      "daily quality limit reached. Limit: 2.",
    );

    const counters = Array.from(store.usageCounters.values());

    expect(counters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          command: "quality",
          period: "daily",
          count: 2,
        }),
        expect.objectContaining({
          command: "quality",
          period: "monthly",
          count: 2,
        }),
      ]),
    );
  });

  test("enforces monthly usage limits per command", async () => {
    process.env.PROCLI_KEY_PEPPER = "test-pepper";
    process.env.PROCLI_DAILY_LIMIT = "100";
    process.env.PROCLI_MONTHLY_LIMIT = "2";

    const store = createInMemoryServerStore();

    const created = await createBetaUserWithApiKey({
      email: "monthly-limit@example.com",
      store,
    });

    const input = {
      command: "audit" as const,
      user: created.user,
      apiKey: created.apiKey,
      store,
    };

    await assertWithinUsageLimit(input);
    await incrementUsage(input);

    await assertWithinUsageLimit(input);
    await incrementUsage(input);

    await expect(assertWithinUsageLimit(input)).rejects.toThrow(
      "monthly audit limit reached. Limit: 2.",
    );

    const monthlyCounters = Array.from(store.usageCounters.values()).filter(
      (counter) => counter.period === "monthly",
    );

    expect(monthlyCounters).toHaveLength(1);
    expect(monthlyCounters[0]).toMatchObject({
      command: "audit",
      period: "monthly",
      count: 2,
    });
  });

  test("keeps audit and quality usage counters separate", async () => {
    process.env.PROCLI_KEY_PEPPER = "test-pepper";
    process.env.PROCLI_DAILY_LIMIT = "1";
    process.env.PROCLI_MONTHLY_LIMIT = "10";

    const store = createInMemoryServerStore();

    const created = await createBetaUserWithApiKey({
      email: "separate-commands@example.com",
      store,
    });

    const qualityInput = {
      command: "quality" as const,
      user: created.user,
      apiKey: created.apiKey,
      store,
    };

    const auditInput = {
      command: "audit" as const,
      user: created.user,
      apiKey: created.apiKey,
      store,
    };

    await assertWithinUsageLimit(qualityInput);
    await incrementUsage(qualityInput);

    await expect(assertWithinUsageLimit(qualityInput)).rejects.toThrow(
      "daily quality limit reached. Limit: 1.",
    );

    expect(() => assertWithinUsageLimit(auditInput)).not.toThrow();
  });
});
