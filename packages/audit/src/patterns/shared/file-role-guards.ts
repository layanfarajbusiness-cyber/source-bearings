import { FileRole, type ClassifiedFile } from "../../types/file-role";

export function hasAuditRole(file: ClassifiedFile, role: FileRole): boolean {
  return file.roles.includes(role);
}

export function hasAnyAuditRole(
  file: ClassifiedFile,
  roles: readonly FileRole[],
): boolean {
  return roles.some((role) => file.roles.includes(role));
}

export function isLikelyPublicRoute(path: string): boolean {
  const normalized = path.toLowerCase();

  return (
    normalized.includes("/public/") ||
    normalized.includes("/health") ||
    normalized.includes("/ping") ||
    normalized.includes("/status") ||
    normalized.includes("/marketing") ||
    normalized.includes("/landing")
  );
}

export function isTinyWrapper(content: string): boolean {
  const meaningfulLines = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("//"));

  return meaningfulLines.length <= 5;
}
