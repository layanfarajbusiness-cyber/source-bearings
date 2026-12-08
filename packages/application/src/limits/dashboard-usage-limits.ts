import { Pool } from "pg";

let pool: Pool | undefined;

function getPool(): Pool {
  const connectionString = process.env.DATABASE_URL;

  if (!connectionString) {
    throw new Error("DATABASE_URL is not configured.");
  }

  if (!pool) {
    pool = new Pool({ connectionString });
  }

  return pool;
}

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export async function assertDashboardUserWithinDailyLimit(input: {
  userId: string;
  dailyLimit?: number;
}): Promise<void> {
  const dailyLimit = input.dailyLimit ?? 10;
  const usageDate = todayKey();
  const id = `${input.userId}:${usageDate}`;

  const result = await getPool().query(
    [
      "insert into procli_dashboard_usage_counters",
      "(id, user_id, usage_date, scans_used, daily_limit)",
      "values ($1, $2, $3, 0, $4)",
      "on conflict (user_id, usage_date) do nothing",
      "returning scans_used, daily_limit",
    ].join(" "),
    [id, input.userId, usageDate, dailyLimit],
  );

  const existing =
    result.rows[0] ??
    (
      await getPool().query(
        [
          "select scans_used, daily_limit",
          "from procli_dashboard_usage_counters",
          "where user_id = $1 and usage_date = $2",
          "limit 1",
        ].join(" "),
        [input.userId, usageDate],
      )
    ).rows[0];

  const scansUsed = Number(existing?.scans_used ?? 0);
  const limit = Number(existing?.daily_limit ?? dailyLimit);

  if (scansUsed >= limit) {
    throw new Error(`daily dashboard scan limit reached. Limit: ${limit}.`);
  }
}

export async function incrementDashboardUserUsage(input: {
  userId: string;
  dailyLimit?: number;
}): Promise<void> {
  const dailyLimit = input.dailyLimit ?? 10;
  const usageDate = todayKey();
  const id = `${input.userId}:${usageDate}`;

  await getPool().query(
    [
      "insert into procli_dashboard_usage_counters",
      "(id, user_id, usage_date, scans_used, daily_limit)",
      "values ($1, $2, $3, 1, $4)",
      "on conflict (user_id, usage_date)",
      "do update set scans_used = procli_dashboard_usage_counters.scans_used + 1",
    ].join(" "),
    [id, input.userId, usageDate, dailyLimit],
  );
}
