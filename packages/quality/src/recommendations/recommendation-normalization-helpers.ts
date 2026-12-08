const CRITICAL_TEXT = "critical";
type Severity = "critical" | "warning" | "info";
type Effort = "low" | "medium" | "high";
type Impact = "low" | "medium" | "high";

export function normalizeSeverity(value: unknown): Severity {
  return value === CRITICAL_TEXT || value === "warning" || value === "info"
    ? value
    : "warning";
}

export function normalizeEffort(value: unknown): Effort {
  return value === "low" || value === "medium" || value === "high"
    ? value
    : "medium";
}

export function normalizeImpact(value: unknown): Impact {
  return value === "low" || value === "medium" || value === "high"
    ? value
    : "medium";
}

export function effortForSeverity(severity: Severity): Effort {
  if (severity === CRITICAL_TEXT) return "high";
  if (severity === "info") return "low";
  return "medium";
}

export function impactForSeverity(severity: Severity): Impact {
  if (severity === CRITICAL_TEXT) return "high";
  if (severity === "info") return "low";
  return "medium";
}

export function severityRank(severity: Severity): number {
  return severity === CRITICAL_TEXT ? 3 : severity === "warning" ? 2 : 1;
}

export function nonEmpty(value: unknown, fallback: string): string {
  const text = typeof value === "string" ? value.trim() : "";
  return text || fallback;
}

export function safeNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function unique<T>(items: T[]): T[] {
  return [...new Set(items)];
}

export function normalizePath(path: unknown): string {
  return typeof path === "string" ? path.replace(/\\/g, "/").replace(/^\.\//, "") : "";
}

export function stableId(input: string): string {
  let hash = 0;
  for (const char of input) {
    hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  }
  return `rec-${hash.toString(16)}`;
}
