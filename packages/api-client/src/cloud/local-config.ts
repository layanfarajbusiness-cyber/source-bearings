import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export type ProcliLocalConfig = {
  apiKey?: string;
  apiUrl?: string;
};

export function getProcliConfigPath(): string {
  const overridePath = process.env.PROCLI_CONFIG_PATH;

  if (overridePath && overridePath.trim().length > 0) {
    return overridePath.trim();
  }

  return join(homedir(), ".config", "source-bearings", "config.json");
}

export function readProcliLocalConfig(): ProcliLocalConfig {
  const configPath = getProcliConfigPath();

  if (!existsSync(configPath)) {
    return {};
  }

  try {
    const raw = readFileSync(configPath, "utf8");
    const parsed = JSON.parse(raw) as ProcliLocalConfig;

    return {
      apiKey:
        typeof parsed.apiKey === "string" && parsed.apiKey.trim().length > 0
          ? parsed.apiKey.trim()
          : undefined,
      apiUrl:
        typeof parsed.apiUrl === "string" && parsed.apiUrl.trim().length > 0
          ? parsed.apiUrl.trim()
          : undefined,
    };
  } catch {
    return {};
  }
}

export async function saveProcliLocalConfig(config: Required<ProcliLocalConfig>): Promise<string> {
  const configPath = getProcliConfigPath();
  const configDir = dirname(configPath);
  await mkdir(configDir, { recursive: true, mode: 0o700 });
  const tempDir = await mkdtemp(join(configDir, ".credentials-"));
  const tempPath = join(tempDir, "config.json");

  try {
    await writeFile(tempPath, JSON.stringify(config, null, 2) + "\n", { mode: 0o600 });
    await rename(tempPath, configPath);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
  return configPath;
}
