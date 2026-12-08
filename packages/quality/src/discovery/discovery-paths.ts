import path from "node:path";

export function normalizeDiscoveryPath(filePath: string): string {
  return String(filePath ?? "")
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\.\//, "")
    .trim();
}

export function toNativeDiscoveryPath(filePath: string): string {
  return filePath.split("/").join(path.sep);
}

export function getDiscoveryFileExtension(filePath: string): string {
  const basename = normalizeDiscoveryPath(filePath).split("/").pop() ?? "";
  if (basename.endsWith(".d.ts")) return ".d.ts";
  return path.extname(basename).toLowerCase();
}

// Cross-platform path limits. A single component over 255 bytes exceeds most
// filesystems' NAME_MAX, and a full path over 4096 exceeds Linux PATH_MAX; such
// paths break downstream tooling (and other OSes) even when the current OS
// tolerated them, so discovery skips them rather than emitting a fragile entry.
export const MAX_PATH_SEGMENT_LENGTH = 255;
export const MAX_PATH_LENGTH = 4096;

export function hasExcessivePathLength(filePath: string): boolean {
  const normalized = normalizeDiscoveryPath(filePath);

  if (normalized.length > MAX_PATH_LENGTH) {
    return true;
  }

  return normalized
    .split("/")
    .some((segment) => segment.length > MAX_PATH_SEGMENT_LENGTH);
}

export function isDiscoveryTestFilePath(filePath: string): boolean {
  const normalized = normalizeDiscoveryPath(filePath);
  return (
    normalized.startsWith("tests/") ||
    normalized.includes("/tests/") ||
    normalized.includes("__tests__/") ||
    /\.(test|spec)\.[cm]?[jt]sx?$/i.test(normalized)
  );
}
