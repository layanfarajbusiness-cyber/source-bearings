import type { FileContext } from "../../../context/file-context";

type SourceBackedCandidate = Partial<FileContext> & {
  ok?: unknown;
  filePath?: unknown;
  path?: unknown;
  absolutePath?: unknown;
  relativePath?: unknown;
  extension?: unknown;
  source?: unknown;
  content?: unknown;
  isIgnored?: unknown;
  isGenerated?: unknown;
  isClientFile?: unknown;
  isServerFile?: unknown;
};

const CODE_FILE_RE = /\.(ts|tsx|js|jsx|mjs|cjs)$/i;

export function adaptSourceFilesToCrossFileContext(input: {
  files: unknown[];
  rootPath: string;
}): FileContext[] {
  return input.files
    .map((file): FileContext | null => adaptOneFile(file, input.rootPath))
    .filter((file): file is FileContext => file !== null);
}

function adaptOneFile(file: unknown, rootPath: string): FileContext | null {
  if (!file || typeof file !== "object") {
    return null;
  }

  const value = file as SourceBackedCandidate;

  if (value.ok === false) {
    return null;
  }

  const rawPath = String(
    value.relativePath ?? value.filePath ?? value.path ?? "",
  );

  if (!rawPath.trim()) {
    return null;
  }

  const relativePath = toProjectRelativePath(rawPath, rootPath);

  if (!CODE_FILE_RE.test(relativePath)) {
    return null;
  }

  const source = String(value.source ?? value.content ?? "");
  const lowerPath = relativePath.toLowerCase();
  const extension = String(value.extension ?? inferExtension(relativePath));

  const isTsx = lowerPath.endsWith(".tsx");
  const isJsx = lowerPath.endsWith(".jsx");

  const isRouteFile = isRouteLikePath(lowerPath);
  const isApiFile = isApiLikePath(lowerPath);
  const isTestFile = isTestLikePath(lowerPath);
  const isConfigFile = isConfigLikePath(lowerPath);

  const isClientFile =
    value.isClientFile === true ||
    /^\s*["']use client["'];?/m.test(source);

  const hasServerOnlySignal =
    value.isServerFile === true ||
    isApiFile ||
    lowerPath.includes("/server/") ||
    lowerPath.includes("/db/") ||
    lowerPath.includes("/database/") ||
    /\bserver-only\b/.test(source) ||
    /\bprocess\.env\b/.test(source) ||
    /\bfrom\s+["']next\/headers["']/.test(source) ||
    /\bfrom\s+["']fs["']/.test(source) ||
    /\bfrom\s+["']node:fs["']/.test(source) ||
    /\bcookies\s*\(/.test(source) ||
    /\bheaders\s*\(/.test(source);

  const isServerFile = !isClientFile && hasServerOnlySignal;

  const role = isApiFile
    ? "api_route"
    : isRouteFile
      ? "page"
      : isTsx || isJsx
        ? "component"
        : "service";

  const layer = isApiFile || isRouteFile
    ? "app"
    : lowerPath.includes("/features/")
      ? "features"
      : lowerPath.includes("/shared/")
        ? "shared"
        : "lib";

  const runtime = isClientFile ? "client" : isServerFile ? "server" : "shared";

  const lineCount = source.split(/\r?\n/).length;
  const nonEmptyLineCount = source
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0).length;

  return {
    filePath: relativePath,
    absolutePath: toAbsolutePath(rawPath, rootPath),
    relativePath,
    extension,
    status: "ready",
    source,
    content: source,
    classification: {
      role,
      roles: [role],
      layer,
      runtime,
      language: isTsx || isJsx ? "typescript-react" : "typescript",
      reasons: ["adapted source-backed file for cross-file analysis"],
    },
    metrics: {
      sizeBytes: source.length,
      lineCount,
      nonEmptyLineCount,
      importCount: countMatches(source, /\bimport\b/g),
      exportCount: countMatches(source, /\bexport\b/g),
      functionCount: countMatches(source, /\bfunction\b|=>/g),
      componentCount: isTsx || isJsx ? countMatches(source, /<[A-Za-z][\w.-]*/g) : 0,
      hookCount: countMatches(source, /\buse[A-Z][A-Za-z0-9_]*\s*\(/g),
      typeShapeCount: countMatches(source, /\b(type|interface)\s+[A-Za-z_$][\w$]*/g),
    },
    isIgnored: value.isIgnored === true,
    isGenerated: value.isGenerated === true,
    isTestFile,
    isRouteFile,
    isApiFile,
    isClientFile,
    isServerFile,
    isConfigFile,
    isEmpty: source.trim().length === 0,
    errors: [],
    warnings: [],
    metadata: {},
  } satisfies FileContext;
}

function toProjectRelativePath(filePath: string, rootPath: string): string {
  const normalizedFilePath = normalizePath(filePath);
  const normalizedRootPath = normalizePath(rootPath).replace(/\/+$/, "");

  if (normalizedFilePath.startsWith(`${normalizedRootPath}/`)) {
    return normalizedFilePath.slice(normalizedRootPath.length + 1);
  }

  return normalizedFilePath.replace(/^\.\//, "");
}

function toAbsolutePath(filePath: string, rootPath: string): string {
  const normalizedFilePath = normalizePath(filePath);
  const normalizedRootPath = normalizePath(rootPath).replace(/\/+$/, "");

  if (normalizedFilePath.startsWith(`${normalizedRootPath}/`)) {
    return normalizedFilePath;
  }

  return `${normalizedRootPath}/${normalizedFilePath.replace(/^\.\//, "")}`;
}

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/\/+/g, "/");
}

function inferExtension(filePath: string): string {
  const match = /\.[^.\/]+$/.exec(filePath);
  return match?.[0] ?? "";
}

function isRouteLikePath(lowerPath: string): boolean {
  return (
    /(^|\/)app\/.+\/(page|layout|route|loading|error|not-found)\.(ts|tsx|js|jsx)$/i.test(lowerPath) ||
    /(^|\/)pages\/.+\.(ts|tsx|js|jsx)$/i.test(lowerPath)
  );
}

function isApiLikePath(lowerPath: string): boolean {
  return (
    /(^|\/)app\/api\/.+\/route\.(ts|tsx|js|jsx)$/i.test(lowerPath) ||
    /(^|\/)pages\/api\/.+\.(ts|tsx|js|jsx)$/i.test(lowerPath)
  );
}

function isTestLikePath(lowerPath: string): boolean {
  return (
    /\.(test|spec)\.(ts|tsx|js|jsx)$/i.test(lowerPath) ||
    lowerPath.includes("/tests/") ||
    lowerPath.includes("/__tests__/")
  );
}

function isConfigLikePath(lowerPath: string): boolean {
  return /(^|\/)(package\.json|tsconfig|eslint|prettier|vite|next\.config)/i.test(lowerPath);
}

function countMatches(source: string, pattern: RegExp): number {
  return [...source.matchAll(pattern)].length;
}
