import { afterEach, describe, expect, test } from "vitest";

import {
  assertDashboardUserWithinDailyLimit,
  incrementDashboardUserUsage,
} from "@procli/application/limits/dashboard-usage-limits";

const ORIGINAL_DATABASE_URL = process.env.DATABASE_URL;

afterEach(() => {
  process.env.DATABASE_URL = ORIGINAL_DATABASE_URL;
});

describe("dashboard usage limits", () => {
  test("rejects daily-limit checks when DATABASE_URL is missing", async () => {
    delete process.env.DATABASE_URL;

    await expect(
      assertDashboardUserWithinDailyLimit({ userId: "user_1" }),
    ).rejects.toThrow("DATABASE_URL is not configured.");
  });

  test("rejects usage increments when DATABASE_URL is missing", async () => {
    delete process.env.DATABASE_URL;

    await expect(
      incrementDashboardUserUsage({ userId: "user_1" }),
    ).rejects.toThrow("DATABASE_URL is not configured.");
  });
});
