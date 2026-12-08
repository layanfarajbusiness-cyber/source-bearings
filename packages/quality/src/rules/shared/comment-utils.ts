export function stripLineComment(line: string): string {
  const commentIndex = line.indexOf("//");

  if (commentIndex === -1) {
    return line;
  }

  return line.slice(0, commentIndex);
}

export function stripBlockComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "");
}

export function countCommentLines(source: string): number {
  return source.split(/\r?\n/).filter((line) => {
    const trimmed = line.trim();

    return (
      trimmed.startsWith("//") ||
      trimmed.startsWith("/*") ||
      trimmed.startsWith("*") ||
      trimmed.endsWith("*/")
    );
  }).length;
}

export function calculateCommentRatio(source: string): number {
  const nonEmptyLines = source
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0).length;

  if (nonEmptyLines === 0) {
    return 0;
  }

  return round(countCommentLines(source) / nonEmptyLines, 4);
}

export function round(value: number, digits: number): number {
  const factor = 10 ** digits;

  return Math.round(value * factor) / factor;
}
