import { isAbsolute, normalize, relative, resolve, sep } from "node:path";
import { lstat, realpath, stat } from "node:fs/promises";

export type ScanScopeType = "repository" | "directory" | "file";

export type ScanTarget = {
  branch: string;
  commitSha?: string;
  scopeType: ScanScopeType;
  path?: string;
};

export type ResolvedScanTarget = ScanTarget & {
  branch: string;
  commitSha: string;
  normalizedPath?: string;
};

export type ScanTargetValidationCode =
  | "BRANCH_REQUIRED"
  | "INVALID_BRANCH"
  | "SCAN_PATH_REQUIRED"
  | "SCAN_PATH_NOT_ALLOWED"
  | "SCAN_PATH_NOT_FOUND"
  | "SCAN_PATH_TYPE_MISMATCH"
  | "UNSUPPORTED_FILE_TYPE";

export class ScanTargetValidationError extends Error {
  code: ScanTargetValidationCode;
  retryable = false;
  safeDetails: Record<string, unknown>;

  constructor(
    code: ScanTargetValidationCode,
    message: string,
    safeDetails: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "ScanTargetValidationError";
    this.code = code;
    this.safeDetails = safeDetails;
  }
}

const VALID_BRANCH_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,255}$/;
const UNSUPPORTED_BRANCH_PATTERNS = [
  /\.\./,
  /\/\//,
  /@\{/,
  /[\\~^:?*[\]\s]/,
  /^-/,
  /\/$/,
  /\.lock$/,
];

const QUALITY_SUPPORTED_EXTENSIONS = new Set([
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
  ".less",
  ".html",
  ".xml",
  ".yml",
  ".yaml",
  ".toml",
  ".txt",
]);

const AUDIT_SUPPORTED_EXACT = new Set([
  ".env",
  ".env.local",
  ".env.example",
  ".env.production",
  ".env.development",
  ".env.staging",
  ".envrc",
  ".gitignore",
  ".dockerignore",
  ".npmignore",
  ".vercelignore",
  "docker-compose.yml",
  "docker-compose.yaml",
  "compose.yml",
  "compose.yaml",
  "package.json",
  "package-lock.json",
  "next.config.js",
  "next.config.ts",
  "middleware.ts",
  "middleware.js",
  "proxy.ts",
  "proxy.js",
]);

const AUDIT_SUPPORTED_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx"]);

export type ScanProduct = "quality" | "audit";

export function validateBranchName(branch: string): string {
  const normalized = branch.trim();

  if (!normalized) {
    throw new ScanTargetValidationError("BRANCH_REQUIRED", "Branch is required.");
  }

  if (
    !VALID_BRANCH_RE.test(normalized) ||
    UNSUPPORTED_BRANCH_PATTERNS.some((pattern) => pattern.test(normalized))
  ) {
    throw new ScanTargetValidationError("INVALID_BRANCH", "Branch name is not valid.", {
      branch: normalized,
    });
  }

  return normalized;
}

export function normalizeScanPath(pathValue: string | undefined): string | undefined {
  if (pathValue === undefined || pathValue.trim().length === 0) {
    return undefined;
  }

  const raw = pathValue.trim();
  let decodedRaw: string;
  try {
    decodedRaw = decodeURIComponent(raw);
  } catch {
    throw new ScanTargetValidationError("SCAN_PATH_NOT_ALLOWED", "Scan path is not allowed.", {
      path: raw,
    });
  }

  const normalized = normalize(raw).replace(/\\/g, "/").replace(/^\.\/+/, "");
  const decodedNormalized = normalize(decodedRaw).replace(/\\/g, "/").replace(/^\.\/+/, "");
  const rawSegments = raw.replace(/\\/g, "/").split("/");
  const decodedSegments = decodedRaw.replace(/\\/g, "/").split("/");

  if (
    raw.includes("\0") ||
    decodedRaw.includes("\0") ||
    isAbsolute(raw) ||
    isAbsolute(decodedRaw) ||
    rawSegments.includes("..") ||
    decodedSegments.includes("..") ||
    normalized === "." ||
    normalized === ".." ||
    normalized.startsWith("../") ||
    normalized.includes("/../") ||
    decodedNormalized === "." ||
    decodedNormalized === ".." ||
    decodedNormalized.startsWith("../") ||
    decodedNormalized.includes("/../")
  ) {
    throw new ScanTargetValidationError("SCAN_PATH_NOT_ALLOWED", "Scan path is not allowed.", {
      path: raw,
    });
  }

  return normalized;
}

export function normalizeScanTarget(input: {
  branch?: unknown;
  commitSha?: unknown;
  scopeType?: unknown;
  path?: unknown;
  defaultBranch?: string;
}): ScanTarget {
  const branch = validateBranchName(
    typeof input.branch === "string" && input.branch.trim()
      ? input.branch
      : input.defaultBranch || "main",
  );
  const scopeType = normalizeScopeType(input.scopeType);
  const path = normalizeScanPath(typeof input.path === "string" ? input.path : undefined);

  if (scopeType === "repository") {
    return {
      branch,
      commitSha: typeof input.commitSha === "string" ? input.commitSha : undefined,
      scopeType,
    };
  }

  if (!path) {
    throw new ScanTargetValidationError("SCAN_PATH_REQUIRED", "Scan path is required.", {
      scopeType,
    });
  }

  return {
    branch,
    commitSha: typeof input.commitSha === "string" ? input.commitSha : undefined,
    scopeType,
    path,
  };
}

function normalizeScopeType(value: unknown): ScanScopeType {
  if (value === "directory" || value === "file" || value === "repository") {
    return value;
  }

  return "repository";
}

export function isSupportedScanFile(product: ScanProduct, pathValue: string): boolean {
  const normalized = pathValue.replace(/\\/g, "/");
  const name = normalized.split("/").pop()?.toLowerCase() ?? "";
  const dotIndex = name.lastIndexOf(".");
  const extension = dotIndex > 0 ? name.slice(dotIndex) : "";

  if (product === "quality") {
    return QUALITY_SUPPORTED_EXTENSIONS.has(extension) || name.startsWith(".env");
  }

  return (
    AUDIT_SUPPORTED_EXACT.has(name) ||
    name.startsWith(".env.") ||
    name.endsWith(".env") ||
    /^docker-compose(?:\.[\w-]+)?\.ya?ml$/i.test(name) ||
    AUDIT_SUPPORTED_EXTENSIONS.has(extension)
  );
}

export async function resolveTargetPathInsideRoot(input: {
  rootPath: string;
  target: ScanTarget;
  product: ScanProduct;
}): Promise<string> {
  const rootRealPath = await realpath(input.rootPath);

  if (input.target.scopeType === "repository") {
    return rootRealPath;
  }

  const normalizedPath = normalizeScanPath(input.target.path);
  if (!normalizedPath) {
    throw new ScanTargetValidationError("SCAN_PATH_REQUIRED", "Scan path is required.", {
      scopeType: input.target.scopeType,
    });
  }

  const candidate = resolve(rootRealPath, normalizedPath);
  const relativeToRoot = relative(rootRealPath, candidate);

  if (
    relativeToRoot === ".." ||
    relativeToRoot.startsWith(`..${sep}`) ||
    isAbsolute(relativeToRoot)
  ) {
    throw new ScanTargetValidationError("SCAN_PATH_NOT_ALLOWED", "Scan path escapes repository root.", {
      path: normalizedPath,
    });
  }

  let candidateStat;
  try {
    candidateStat = await lstat(candidate);
  } catch {
    throw new ScanTargetValidationError(
      "SCAN_PATH_NOT_FOUND",
      "The selected path does not exist on this branch.",
      { path: normalizedPath },
    );
  }

  if (candidateStat.isSymbolicLink()) {
    const realCandidate = await realpath(candidate);
    const realRelative = relative(rootRealPath, realCandidate);
    if (
      realRelative === ".." ||
      realRelative.startsWith(`..${sep}`) ||
      isAbsolute(realRelative)
    ) {
      throw new ScanTargetValidationError(
        "SCAN_PATH_NOT_ALLOWED",
        "The selected path resolves outside the repository.",
        { path: normalizedPath },
      );
    }
  }

  const targetStat = await stat(candidate);
  if (input.target.scopeType === "directory" && !targetStat.isDirectory()) {
    throw new ScanTargetValidationError(
      "SCAN_PATH_TYPE_MISMATCH",
      "The selected path is not a directory.",
      { path: normalizedPath },
    );
  }

  if (input.target.scopeType === "file") {
    if (!targetStat.isFile()) {
      throw new ScanTargetValidationError(
        "SCAN_PATH_TYPE_MISMATCH",
        "The selected path is not a file.",
        { path: normalizedPath },
      );
    }

    if (!isSupportedScanFile(input.product, normalizedPath)) {
      throw new ScanTargetValidationError(
        "UNSUPPORTED_FILE_TYPE",
        `The selected file type is not supported by Procli ${input.product}.`,
        { path: normalizedPath, product: input.product },
      );
    }
  }

  return candidate;
}

export function qualityIncludePatternsForTarget(target: ScanTarget): string[] | undefined {
  if (target.scopeType === "repository") {
    return undefined;
  }

  const normalizedPath = normalizeScanPath(target.path);
  if (!normalizedPath) {
    return undefined;
  }

  return target.scopeType === "directory"
    ? [`${normalizedPath.replace(/\/+$/, "")}/**`]
    : [normalizedPath];
}
