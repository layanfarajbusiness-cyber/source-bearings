import type { Dirent } from "node:fs";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { ScannedFile } from "../types/file-role";
const GITIGNORE_TEXT = ".gitignore";

const INCLUDED_EXACT_FILES = new Set([
  ".env",
  ".env.local",
  ".env.example",
  ".env.production",
  ".env.development",
  ".env.staging",
  ".envrc",
  GITIGNORE_TEXT,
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

const INCLUDED_CODE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx"]);

const SKIPPED_DIRECTORIES = new Set([
  "node_modules",
  ".next",
  "dist",
  "dist-server",
  "build",
  "coverage",
  "reports",
  ".procli",
  ".git",
  "test",
  "tests",
  "__tests__",
  "fixtures",
  "quality-evaluation",
  ".audit-calibration",
  ".quality-calibration",
  ".audit-lab",
  ".quality-lab",
]);

const SKIPPED_PATH_PARTS = [
  "tests/fixtures/",
  "tests/fixtures/audit-v2/",
  "src/audit/patterns/",
  "src/audit/graph/client-boundary.ts",
  "src/init/knowledge/integration-blueprints.ts",
  "src/init/engine/file-contributions/build-domain-file-contributions.ts",
  "src/init/engine/file-contributions/build-api-file-contributions.ts",
  "src/quality/rules/ui/b012-server-code-in-client-component.ts",
  "src/audit/ast/ast-file.ts",
  "src/audit/ast/ast-node-utils.ts",
];

const SKIPPED_FILE_SUFFIXES = [
  ".test.ts",
  ".test.tsx",
  ".test.js",
  ".test.jsx",
  ".spec.ts",
  ".spec.tsx",
  ".spec.js",
  ".spec.jsx",
];

const SKIPPED_INTERNAL_PROCLI_PATHS = [
  "audit/patterns/",
  "audit/ast/",
  "audit/graph/",
  "quality/rules/",
  "src/audit/patterns/",
  "src/audit/ast/",
  "src/audit/graph/",
  "src/quality/rules/",
];

function maxFileBytes(): number | undefined {
  const raw = process.env.PROCLI_AUDIT_MAX_FILE_BYTES;
  if (!raw) return undefined;

  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

async function isOverStaticScanSizeLimit(absolutePath: string): Promise<boolean> {
  const limit = maxFileBytes();
  if (!limit) return false;

  try {
    const stat = await fs.stat(absolutePath);
    return stat.size > limit;
  } catch {
    return true;
  }
}

export type AuditScanProjectOptions = {
  scopePath?: string;
};

export async function scanProject(
  rootDir: string,
  options: AuditScanProjectOptions = {},
): Promise<ScannedFile[]> {
  const normalizedRoot = path.resolve(rootDir);
  const normalizedScope = options.scopePath
    ? path.resolve(normalizedRoot, options.scopePath)
    : normalizedRoot;
  const scopeRelativeToRoot = path.relative(normalizedRoot, normalizedScope);
  if (
    options.scopePath &&
    (scopeRelativeToRoot === ".." ||
      scopeRelativeToRoot.startsWith(`..${path.sep}`) ||
      path.isAbsolute(scopeRelativeToRoot))
  ) {
    return [];
  }
  const files: ScannedFile[] = [];

  let stat;
  try {
    stat = await fs.stat(normalizedScope);
  } catch {
    return [];
  }

  if (stat.isFile()) {
    await scanSingleFile(
      normalizedScope,
      options.scopePath ? normalizedRoot : findProjectRootForSingleFile(normalizedScope),
      files,
    );
    return files.sort((a, b) => a.path.localeCompare(b.path));
  }

  if (!stat.isDirectory()) {
    return [];
  }

  await walkDirectory(normalizedScope, normalizedRoot, files);

  return files.sort((a, b) => a.path.localeCompare(b.path));
}

function findProjectRootForSingleFile(filePath: string): string {
  let currentDir = path.dirname(filePath);

  while (true) {
    if (
      path.basename(currentDir) === "app" ||
      path.basename(currentDir) === "pages" ||
      path.basename(currentDir) === "src"
    ) {
      currentDir = path.dirname(currentDir);
      continue;
    }

    const packageJsonPath = path.join(currentDir, "package.json");
    const gitPath = path.join(currentDir, ".git");

    try {
      if (
        require("node:fs").existsSync(packageJsonPath) ||
        require("node:fs").existsSync(gitPath)
      ) {
        return currentDir;
      }
    } catch {
      return path.dirname(filePath);
    }

    const parent = path.dirname(currentDir);

    if (parent === currentDir) {
      return path.dirname(filePath);
    }

    currentDir = parent;
  }
}

async function scanSingleFile(
  absolutePath: string,
  rootDir: string,
  files: ScannedFile[],
): Promise<void> {
  const fileName = path.basename(absolutePath);
  const relativePath = toRelativeProjectPath(rootDir, absolutePath);

  if (!shouldIncludeFile(fileName, relativePath)) {
    return;
  }

  if (await isOverStaticScanSizeLimit(absolutePath)) {
    return;
  }

  let content: string;

  try {
    content = await fs.readFile(absolutePath, "utf8");
  } catch {
    return;
  }

  files.push({
    absolutePath,
    path: relativePath,
    fileName,
    content,
    extension: getScannerExtension(fileName),
  });
}

async function walkDirectory(
  currentDir: string,
  rootDir: string,
  files: ScannedFile[],
): Promise<void> {
  let entries: Dirent[];

  try {
    entries = await fs.readdir(currentDir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    const absolutePath = path.join(currentDir, entry.name);

    if (entry.isDirectory()) {
      if (shouldSkipDirectory(entry.name, rootDir, absolutePath)) {
        continue;
      }

      await walkDirectory(absolutePath, rootDir, files);
      continue;
    }

    if (!entry.isFile()) {
      continue;
    }

    const relativePath = toRelativeProjectPath(rootDir, absolutePath);

    if (!shouldIncludeFile(entry.name, relativePath)) {
      continue;
    }

    if (await isOverStaticScanSizeLimit(absolutePath)) {
      continue;
    }

    let content: string;

    try {
      content = await fs.readFile(absolutePath, "utf8");
    } catch {
      continue;
    }

    files.push({
      absolutePath,
      path: relativePath,
      fileName: entry.name,
      content,
      extension: getScannerExtension(entry.name),
    });
  }
}

function shouldSkipDirectory(
  directoryName: string,
  rootDir: string,
  absolutePath: string,
): boolean {
  if (SKIPPED_DIRECTORIES.has(directoryName)) {
    return true;
  }

  const relativePath = toRelativeProjectPath(rootDir, absolutePath);

  // Skip repo-level fixture pools during normal scans, but allow tests and
  // benchmarks to scan a fixture project directly as the root.
  return (
    relativePath === "tests/fixtures" ||
    relativePath.startsWith("tests/fixtures/") ||
    relativePath.includes("/tests/fixtures/") ||
    relativePath === "__fixtures__" ||
    relativePath.includes("/__fixtures__/")
  );
}

function shouldIncludeFile(fileName: string, relativePath: string): boolean {
  if (shouldSkipPath(relativePath)) {
    return false;
  }

  if (SKIPPED_FILE_SUFFIXES.some((suffix) => relativePath.endsWith(suffix))) {
    return false;
  }

  if (SKIPPED_INTERNAL_PROCLI_PATHS.some((prefix) => relativePath.startsWith(prefix))) {
    return false;
  }

  if (INCLUDED_EXACT_FILES.has(fileName)) {
    return true;
  }

  if (fileName.startsWith(".env.")) {
    return true;
  }

  if (fileName.endsWith(".env")) {
    return true;
  }

  if (/^docker-compose(?:\.[\w-]+)?\.ya?ml$/i.test(fileName)) {
    return true;
  }

  const extension = path.extname(fileName);

  return INCLUDED_CODE_EXTENSIONS.has(extension);
}

function shouldSkipPath(relativePath: string): boolean {
  const normalized = relativePath.split(path.sep).join("/");

  return SKIPPED_PATH_PARTS.some((part) => {
    const normalizedPart = part.replace(/\/+$/, "");
    const withoutSrcPrefix = normalizedPart.startsWith("src/")
      ? normalizedPart.slice("src/".length)
      : normalizedPart;

    return (
      normalized === normalizedPart ||
      normalized === withoutSrcPrefix ||
      normalized.includes(normalizedPart) ||
      normalized.includes(withoutSrcPrefix)
    );
  });
}

function getScannerExtension(fileName: string): string {
  if (fileName === GITIGNORE_TEXT) {
    return GITIGNORE_TEXT;
  }

  if (fileName === ".env" || fileName.startsWith(".env.")) {
    return fileName;
  }

  return path.extname(fileName);
}

function toRelativeProjectPath(rootDir: string, absolutePath: string): string {
  return path.relative(rootDir, absolutePath).split(path.sep).join("/");
}

/**
 * Backward-compatible alias used by audit-v2 tests and older command code.
 */
export const scanProjectFiles = scanProject;
