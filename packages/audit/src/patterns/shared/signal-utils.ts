export function hasAnySignal(
  content: string,
  signals: readonly string[],
): boolean {
  return signals.some((signal) => content.includes(signal));
}

export function findMatchedSignals(
  content: string,
  signals: readonly string[],
): string[] {
  return signals.filter((signal) => content.includes(signal));
}

export function hasRegexSignal(
  content: string,
  patterns: readonly RegExp[],
): boolean {
  return patterns.some((pattern) => pattern.test(content));
}

export function findRegexSignals(
  content: string,
  patterns: readonly RegExp[],
): RegExp[] {
  return patterns.filter((pattern) => pattern.test(content));
}
