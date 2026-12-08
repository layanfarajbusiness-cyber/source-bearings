import path from "node:path";

export type PathKind =
  | "source"
  | "test"
  | "config"
  | "documentation"
  | "asset"
  | "generated"
  | "unknown";

export function toPosixPath(filePath: string): string {
  return filePath.replace(/\\/g, "/");
}

export function normalizePath(filePath: string): string {
  return stripTrailingSlash(toPosixPath(path.normalize(filePath)));
}

export function normalizeAbsolutePath(filePath: string): string {
  return normalizePath(path.resolve(filePath));
}

export function normalizeRelativePath(filePath: string): string {
  return stripLeadingDotSlash(normalizePath(filePath));
}

export function joinPath(...segments: string[]): string {
  return normalizePath(path.join(...segments));
}

export function resolvePath(...segments: string[]): string {
  return normalizePath(path.resolve(...segments));
}

export function relativePath(from: string, to: string): string {
  return normalizeRelativePath(path.relative(from, to));
}

export function getDirectoryPath(filePath: string): string {
  return normalizePath(path.dirname(filePath));
}

export function getBaseName(filePath: string): string {
  return path.basename(filePath);
}

export function getFileNameWithoutExtension(filePath: string): string {
  return path.basename(filePath, path.extname(filePath));
}

export function getExtension(filePath: string): string {
  return path.extname(filePath).toLowerCase();
}

export function hasExtension(filePath: string, extensions: string[]): boolean {
  const extension = getExtension(filePath);

  return extensions
    .map((value) => normalizeExtension(value))
    .includes(extension);
}

export function normalizeExtension(extension: string): string {
  const trimmed = extension.trim().toLowerCase();

  if (!trimmed) {
    return "";
  }

  return trimmed.startsWith(".") ? trimmed : `.${trimmed}`;
}

export function isInsidePath(input: {
  parentPath: string;
  childPath: string;
}): boolean {
  const parentPath = normalizeAbsolutePath(input.parentPath);
  const childPath = normalizeAbsolutePath(input.childPath);
  const relative = path.relative(parentPath, childPath);

  return (
    relative === "" ||
    (!relative.startsWith("..") && !path.isAbsolute(relative))
  );
}

export function isSamePath(left: string, right: string): boolean {
  return normalizeAbsolutePath(left) === normalizeAbsolutePath(right);
}

export function stripRootPath(input: {
  rootPath: string;
  filePath: string;
}): string {
  return relativePath(input.rootPath, input.filePath);
}

export function ensurePathInsideRoot(input: {
  rootPath: string;
  filePath: string;
}): string {
  const rootPath = normalizeAbsolutePath(input.rootPath);
  const filePath = normalizeAbsolutePath(input.filePath);

  if (!isInsidePath({ parentPath: rootPath, childPath: filePath })) {
    throw new Error(`Path is outside project root: ${filePath}`);
  }

  return filePath;
}

export function isLikelySourcePath(filePath: string): boolean {
  const normalized = normalizeRelativePath(filePath);

  return (
    normalized.startsWith("src/") ||
    normalized.startsWith("app/") ||
    normalized.startsWith("pages/") ||
    normalized.startsWith("components/") ||
    normalized.startsWith("lib/") ||
    normalized.startsWith("server/") ||
    normalized.startsWith("client/") ||
    normalized.startsWith("features/")
  );
}

export function isLikelyTestPath(filePath: string): boolean {
  const normalized = normalizeRelativePath(filePath).toLowerCase();

  return (
    normalized.includes("/__tests__/") ||
    normalized.includes("/test/") ||
    normalized.includes("/tests/") ||
    normalized.endsWith(".test.ts") ||
    normalized.endsWith(".test.tsx") ||
    normalized.endsWith(".test.js") ||
    normalized.endsWith(".test.jsx") ||
    normalized.endsWith(".spec.ts") ||
    normalized.endsWith(".spec.tsx") ||
    normalized.endsWith(".spec.js") ||
    normalized.endsWith(".spec.jsx")
  );
}

export function isLikelyConfigPath(filePath: string): boolean {
  const fileName = getBaseName(filePath).toLowerCase();

  return (
    fileName === "package.json" ||
    fileName === "tsconfig.json" ||
    fileName.startsWith("tsconfig.") ||
    fileName === "vite.config.ts" ||
    fileName === "vite.config.js" ||
    fileName === "vitest.config.ts" ||
    fileName === "vitest.config.js" ||
    fileName === "next.config.ts" ||
    fileName === "next.config.js" ||
    fileName === "eslint.config.js" ||
    fileName === "eslint.config.mjs" ||
    fileName === ".eslintrc" ||
    fileName === ".eslintrc.json" ||
    fileName === ".prettierrc" ||
    fileName === ".prettierrc.json" ||
    fileName === "prettier.config.js" ||
    fileName === "tailwind.config.ts" ||
    fileName === "tailwind.config.js" ||
    fileName === "postcss.config.js"
  );
}

export function isLikelyDocumentationPath(filePath: string): boolean {
  const extension = getExtension(filePath);
  const fileName = getBaseName(filePath).toLowerCase();

  return (
    extension === ".md" ||
    extension === ".mdx" ||
    extension === ".txt" ||
    fileName === "readme" ||
    fileName.startsWith("readme.") ||
    fileName === "license" ||
    fileName.startsWith("license.")
  );
}

export function isLikelyAssetPath(filePath: string): boolean {
  return hasExtension(filePath, [
    ".png",
    ".jpg",
    ".jpeg",
    ".gif",
    ".webp",
    ".svg",
    ".ico",
    ".pdf",
    ".woff",
    ".woff2",
    ".ttf",
    ".eot",
    ".mp4",
    ".mp3",
    ".wav",
    ".zip",
  ]);
}

export function isLikelyGeneratedPath(filePath: string): boolean {
  const normalized = normalizeRelativePath(filePath).toLowerCase();

  return (
    normalized.includes("/generated/") ||
    normalized.includes("/__generated__/") ||
    normalized.includes("/.generated/") ||
    normalized.endsWith(".generated.ts") ||
    normalized.endsWith(".generated.tsx") ||
    normalized.endsWith(".generated.js") ||
    normalized.endsWith(".generated.jsx") ||
    normalized.endsWith(".gen.ts") ||
    normalized.endsWith(".gen.tsx") ||
    normalized.endsWith(".gen.js") ||
    normalized.endsWith(".gen.jsx") ||
    normalized.endsWith(".d.ts")
  );
}

export function classifyPathKind(filePath: string): PathKind {
  if (isLikelyGeneratedPath(filePath)) {
    return "generated";
  }

  if (isLikelyTestPath(filePath)) {
    return "test";
  }

  if (isLikelyConfigPath(filePath)) {
    return "config";
  }

  if (isLikelyDocumentationPath(filePath)) {
    return "documentation";
  }

  if (isLikelyAssetPath(filePath)) {
    return "asset";
  }

  if (isLikelySourcePath(filePath)) {
    return "source";
  }

  return "unknown";
}

export function getPathSegments(filePath: string): string[] {
  return normalizeRelativePath(filePath)
    .split("/")
    .map((segment) => segment.trim())
    .filter(Boolean);
}

export function getPathDepth(filePath: string): number {
  return getPathSegments(filePath).length;
}

export function hasPathSegment(filePath: string, segment: string): boolean {
  const target = segment.trim().toLowerCase();

  return getPathSegments(filePath).some(
    (currentSegment) => currentSegment.toLowerCase() === target,
  );
}

export function startsWithPathSegment(
  filePath: string,
  segment: string,
): boolean {
  const [firstSegment] = getPathSegments(filePath);

  return firstSegment?.toLowerCase() === segment.toLowerCase();
}

export function removeExtension(filePath: string): string {
  const extension = path.extname(filePath);

  if (!extension) {
    return filePath;
  }

  return filePath.slice(0, -extension.length);
}

export function replaceExtension(
  filePath: string,
  newExtension: string,
): string {
  return `${removeExtension(filePath)}${normalizeExtension(newExtension)}`;
}

export function stripLeadingDotSlash(filePath: string): string {
  const normalized = toPosixPath(filePath);

  if (normalized.startsWith("./")) {
    return normalized.slice(2);
  }

  return normalized;
}

export function stripTrailingSlash(filePath: string): string {
  const normalized = toPosixPath(filePath);

  if (normalized === "/") {
    return normalized;
  }

  return normalized.replace(/\/+$/, "");
}

export function pathStartsWith(input: {
  filePath: string;
  prefix: string;
}): boolean {
  const filePath = normalizeRelativePath(input.filePath);
  const prefix = normalizeRelativePath(input.prefix);

  return filePath === prefix || filePath.startsWith(`${prefix}/`);
}

export function sortPaths(paths: string[]): string[] {
  return [...paths].sort((left, right) =>
    normalizeRelativePath(left).localeCompare(normalizeRelativePath(right)),
  );
}

export function uniquePaths(paths: string[]): string[] {
  return sortPaths([...new Set(paths.map(normalizeRelativePath))]);
}

export function commonPathPrefix(paths: string[]): string {
  if (paths.length === 0) {
    return "";
  }

  const segmentLists = paths.map(getPathSegments);
  const shortestLength = Math.min(...segmentLists.map((segments) => segments.length));
  const prefix: string[] = [];

  for (let index = 0; index < shortestLength; index += 1) {
    const candidate = segmentLists[0]?.[index];

    if (!candidate) {
      break;
    }

    if (segmentLists.every((segments) => segments[index] === candidate)) {
      prefix.push(candidate);
    } else {
      break;
    }
  }

  return prefix.join("/");
}
