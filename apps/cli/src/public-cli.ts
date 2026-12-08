#!/usr/bin/env node

import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { basename, extname, isAbsolute, join, relative, resolve, sep } from "node:path";

import {
  cloudNotConnectedMessage,
  getCloudApiOrigin,
  hasCloudApiKey,
  runCloudAnalysis,
} from "@procli/api-client/cloud/client";
import { getProcliConfigPath, saveProcliLocalConfig } from "@procli/api-client/cloud/local-config";
import type {
  ProcliAnalysisFile,
  ProcliAnalysisRequest,
  ProcliAnalysisResponse,
  ProcliCommand,
} from "@procli/shared/types/analysis";

const MAX_PUBLIC_CLOUD_PAYLOAD_BYTES = 900 * 1024;
const MAX_PUBLIC_CLOUD_FILE_BYTES = 180 * 1024;
const MAX_PUBLIC_CLOUD_FILES = 180;

const EXCLUDED_DIRECTORIES = new Set([
  ".git",
  ".hg",
  ".svn",
  ".next",
  ".nuxt",
  ".turbo",
  ".vercel",
  ".netlify",
  "node_modules",
  "dist",
  "dist-server",
  "build",
  "coverage",
  ".cache",
  "out",
  "tmp",
  "temp",
  "vendor",
]);

const EXCLUDED_FILENAMES = new Set([
  ".env",
  ".env.local",
  ".env.development",
  ".env.production",
  ".env.test",
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lockb",
  "npm-debug.log",
]);

const INCLUDED_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".json",
  ".md",
  ".mdx",
  ".css",
  ".scss",
  ".sass",
  ".html",
  ".yml",
  ".yaml",
]);

const INCLUDED_FILENAMES = new Set([
  "package.json",
  "tsconfig.json",
  "next.config.js",
  "next.config.mjs",
  "vite.config.ts",
  "vite.config.js",
  "eslint.config.js",
  "README.md",
]);

function printHelp(): void {
  console.log([
    "Source Bearings CLI",
    "",
    "Review code quality and security-sensitive implementation risks.",
    "",
    "API setup:",
    "  Set PROCLI_API_URL to the origin of your Source Bearings API.",
    "  Set PROCLI_API_KEY, or run the login command to save it.",
    "",
    "Commands:",
    "  quality   Review maintainability, types, and tests.",
    "  audit     Flag security-sensitive code for review.",
    "  login     Save an API key on this machine.",
    "",
    "Examples:",
    "  procli quality",
    "  procli quality --summary",
    "  procli quality --json",
    "  procli audit",
    "  procli audit --summary",
    "  procli audit --json",
    "",
    "Options:",
    "  --path <path>   Scan a specific project directory.",
    "  --summary       Show only the compact result.",
    "  --json          Print the raw JSON response.",
    "  --help          Show this help.",
    "",
    "Beta limits:",
    "  10 cloud scans per day",
    "  200 cloud scans per month",
    "  Current payload size limit applies during beta",
    "",
    "When a limit is reached:",
    "  - Daily limit: try again tomorrow.",
    "  - Monthly limit: wait for the next quota period.",
    "  - Payload limit: reduce scan scope or exclude generated folders.",
    "",
    "Source and configuration files go to the API you configure.",
    "Secret files such as .env are excluded by default.",
    "",
    "Common errors:",
    "  Missing API key     Run procli login first.",
    "  Invalid API key     Run procli login again with the active key.",
    "  Limit reached       Check the beta limits above.",
    "  Payload too large   Reduce project scope and try again.",
  ].join("\n"));
}
function parseCommand(value: string | undefined): ProcliCommand | undefined {
  if (value === "audit" || value === "quality") {
    return value;
  }

  return undefined;
}

function parseArgs(argv: string[]): {
  command?: ProcliCommand;
  path: string;
  json: boolean;
  summary: boolean;
  help: boolean;
} {
  const args = [...argv];
  const rawCommand = args.shift();
  const command = parseCommand(rawCommand);

  const parsed: {
    command?: ProcliCommand;
    path: string;
    json: boolean;
    summary: boolean;
    help: boolean;
  } = {
    command,
    path: process.cwd(),
    json: false,
    summary: false,
    help: rawCommand === "--help" || rawCommand === "-h" || !rawCommand,
  };

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];

    if (arg === "--help" || arg === "-h") {
      parsed.help = true;
      continue;
    }

    if (arg === "--json") {
      parsed.json = true;
      continue;
    }

    if (arg === "--summary") {
      parsed.summary = true;
      continue;
    }

    const blockedLocalFlag = ["--", "local"].join("");

    if (arg === blockedLocalFlag) {
      throw new Error(
        [
          "The packaged Source Bearings CLI sends scans to the configured API.",
          "",
          "The API runs the quality and audit engines.",
          "",
          "Please set your beta API key:",
          '  procli login',
        ].join("\n"),
      );
    }

    if (arg === "--path") {
      const value = args[index + 1];

      if (!value) {
        throw new Error("--path requires a value.");
      }

      parsed.path = value;
      index += 1;
      continue;
    }

    if (arg.startsWith("--path=")) {
      parsed.path = arg.slice("--path=".length);
      continue;
    }

    throw new Error(`Unknown option: ${arg}`);
  }

  return parsed;
}

function shouldExcludeDirectory(name: string): boolean {
  return EXCLUDED_DIRECTORIES.has(name);
}

function shouldIncludeFile(path: string): boolean {
  const name = basename(path);

  if (EXCLUDED_FILENAMES.has(name)) return false;
  if (name.startsWith(".env")) return false;
  if (name.endsWith(".pem") || name.endsWith(".key") || name.endsWith(".crt")) {
    return false;
  }

  return INCLUDED_FILENAMES.has(name) || INCLUDED_EXTENSIONS.has(extname(name));
}

function toPayloadPath(root: string, filePath: string): string {
  return relative(root, filePath).split(sep).join("/");
}

async function collectProjectFiles(rootInput: string): Promise<ProcliAnalysisFile[]> {
  const root = await realpath(rootInput);
  const rootStats = await stat(root);

  if (!rootStats.isDirectory()) {
    throw new Error(`--path must point to a project directory: ${rootInput}`);
  }

  const configPath = resolve(getProcliConfigPath());
  const resolvedConfigPath = await realpath(configPath).catch(() => configPath);
  const files: ProcliAnalysisFile[] = [];
  let payloadBytes = 0;

  async function walk(directory: string): Promise<void> {
    if (files.length >= MAX_PUBLIC_CLOUD_FILES) return;

    const entries = await readdir(directory, { withFileTypes: true });

    for (const entry of entries) {
      if (files.length >= MAX_PUBLIC_CLOUD_FILES) return;

      const absolutePath = join(directory, entry.name);

      if (entry.isDirectory()) {
        if (!shouldExcludeDirectory(entry.name) && !entry.name.startsWith(".credentials-")) {
          await walk(absolutePath);
        }
        continue;
      }

      if (!entry.isFile() || absolutePath === configPath || absolutePath === resolvedConfigPath) continue;
      if (!shouldIncludeFile(absolutePath)) continue;

      const fileStats = await stat(absolutePath);

      if (fileStats.size <= 0 || fileStats.size > MAX_PUBLIC_CLOUD_FILE_BYTES) {
        continue;
      }

      const payloadPath = toPayloadPath(root, absolutePath);

      if (
        payloadPath.startsWith("..") ||
        isAbsolute(payloadPath) ||
        payloadPath.includes("\0")
      ) {
        continue;
      }

      const content = await readFile(absolutePath, "utf8");
      const sizeBytes = Buffer.byteLength(content, "utf8");

      if (payloadBytes + sizeBytes > MAX_PUBLIC_CLOUD_PAYLOAD_BYTES) {
        return;
      }

      payloadBytes += sizeBytes;

      files.push({
        path: payloadPath,
        language: extname(absolutePath).slice(1) || undefined,
        content,
        sizeBytes,
      });
    }
  }

  await walk(root);

  if (files.length === 0) {
    throw new Error(
      [
        "No supported project files were found for cloud analysis.",
        "",
        "Try running the CLI from the project root or use:",
        "  procli quality --path <project-directory>",
      ].join("\n"),
    );
  }

  return files;
}

async function createRequest(input: {
  command: ProcliCommand;
  path: string;
}): Promise<ProcliAnalysisRequest> {
  const root = resolve(input.path);
  const files = await collectProjectFiles(root);

  return {
    command: input.command,
    cliVersion: "0.1.0",
    payloadVersion: "1",
    project: {
      name: root.split(/[\\/]/).filter(Boolean).pop(),
      rootPath: ".",
    },
    files,
    options: {},
  };
}

function renderSummary(response: ProcliAnalysisResponse): string {
  return [
    `Risk: ${response.summary.risk}`,
    `Findings: ${response.summary.findingsCount}`,
    `Critical: ${response.summary.criticalCount}`,
    `High: ${response.summary.highCount}`,
    `Medium: ${response.summary.mediumCount}`,
    `Low: ${response.summary.lowCount}`,
  ].join("\n");
}


async function loginCommand(): Promise<void> {
  const apiUrl = getCloudApiOrigin();
  const rl = createInterface({ input, output });

  try {
    const apiKey = (await rl.question("Paste your Source Bearings API key: ")).trim();

    if (!apiKey.startsWith("procli_beta_sk_")) {
      throw new Error("Invalid Source Bearings API key format. Expected a key starting with procli_beta_sk_...");
    }

    const configPath = await saveProcliLocalConfig({ apiKey, apiUrl });

    console.log("");
    console.log(`Saved a key for ${apiUrl}.`);
    console.log(`Saved API key to ${configPath}`);
    console.log("");
    console.log("You can now run:");
    console.log("  procli quality");
    console.log("  procli audit");
  } finally {
    rl.close();
  }
}

async function main(): Promise<void> {
  const rawArgs = process.argv.slice(2);

  if (rawArgs[0] === "login") {
    await loginCommand();
    return;
  }

  const parsed = parseArgs(rawArgs);

  if (parsed.help) {
    printHelp();
    return;
  }

  if (!parsed.command) {
    throw new Error("Unknown command. Use procli audit or procli quality.");
  }

  // Check cloud connectivity before collecting files, so a first-run user is
  // guided to `procli login` immediately instead of waiting for a scan payload
  // to be built and only then hitting a "not connected" error.
  if (!hasCloudApiKey()) {
    throw new Error(cloudNotConnectedMessage(parsed.command));
  }

  const response = await runCloudAnalysis(
    await createRequest({
      command: parsed.command,
      path: parsed.path,
    }),
  );

  if (parsed.json) {
    console.log(JSON.stringify(response, null, 2));
    return;
  }

  if (parsed.summary) {
    console.log(renderSummary(response));
    return;
  }

  console.log(response.terminalReport?.trim() || renderSummary(response));
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(message);
  process.exitCode = 1;
});
