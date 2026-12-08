export function normalizeAuditPath(value: string): string {
  return value
    .replace(/\\/g, "/")
    .replace(/^\.\/+/, "")
    .replace(/^\/+/, "");
}

export function normalizeAuditHeaderKey(value: string): string {
  return value.trim().toLowerCase();
}

export function normalizeProjectPath(input: string): string {
  return input
    .replace(/\\/g, "/")
    .replace(/^\.\/+/, "")
    .replace(/^\/+/, "");
}
