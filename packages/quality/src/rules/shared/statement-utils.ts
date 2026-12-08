export type CollectStatementOptions = {
  maxLines?: number;
  stopPatterns?: readonly string[];
};

const DEFAULT_STOP_PATTERNS = [";", ");", "});", "})"];

export function collectStatement(
  lines: readonly string[],
  startIndex: number,
  options: CollectStatementOptions = {},
): string {
  const maxLines = Math.max(1, options.maxLines ?? 12);
  const stopPatterns = options.stopPatterns ?? DEFAULT_STOP_PATTERNS;
  const collected: string[] = [];

  for (
    let index = Math.max(0, startIndex);
    index < Math.min(lines.length, Math.max(0, startIndex) + maxLines);
    index += 1
  ) {
    const line = lines[index] ?? "";
    collected.push(line);

    const trimmed = line.trim();

    if (
      stopPatterns.some((pattern) => line.includes(pattern)) ||
      trimmed === "}" ||
      trimmed.endsWith(")")
    ) {
      break;
    }
  }

  return collected.join("\n");
}
