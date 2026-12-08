export function findBestLine(
  content: string,
  signals: readonly string[],
): number {
  const lines = content.split(/\r?\n/);

  for (const signal of signals) {
    const index = lines.findIndex((line) => line.includes(signal));
    if (index >= 0) return index + 1;
  }

  return 1;
}

export function findRegexLine(
  content: string,
  patterns: readonly RegExp[],
): number {
  const lines = content.split(/\r?\n/);

  for (const pattern of patterns) {
    const index = lines.findIndex((line) => pattern.test(line));
    if (index >= 0) return index + 1;
  }

  return 1;
}
