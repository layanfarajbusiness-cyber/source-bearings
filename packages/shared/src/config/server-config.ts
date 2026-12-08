export type ProcliServerConfig = {
  keyPepper: string;
  dailyLimit: number;
  monthlyLimit: number;
  maxPayloadMb: number;
};

function readNumberEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;

  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function getServerConfig(): ProcliServerConfig {
  return {
    keyPepper: process.env.PROCLI_KEY_PEPPER ?? "dev-only-change-me",
    dailyLimit: readNumberEnv("PROCLI_DAILY_LIMIT", 10),
    monthlyLimit: readNumberEnv("PROCLI_MONTHLY_LIMIT", 200),
    maxPayloadMb: readNumberEnv("PROCLI_MAX_PAYLOAD_MB", 1),
  };
}
