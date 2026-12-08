export function countMatches(source: string | undefined, pattern: RegExp): number {
  return [...String(source ?? "").matchAll(pattern)].length;
}

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function hasAnyPattern(source: string | undefined, patterns: readonly RegExp[]): boolean {
  const value = source ?? "";
  return patterns.some((pattern) => pattern.test(value));
}

export function uniqueStrings(values: readonly string[] | undefined): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const value of values ?? []) {
    const normalized = value.trim();

    if (!normalized || seen.has(normalized)) {
      continue;
    }

    seen.add(normalized);
    result.push(normalized);
  }

  return result;
}
