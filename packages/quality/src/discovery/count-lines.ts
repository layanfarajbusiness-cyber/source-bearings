export type LineCountResult = {
  lineCount: number;
  nonEmptyLineCount: number;
  blankLineCount: number;
  commentLineCount: number;
  codeLineCount: number;
  maxLineLength: number;
  averageLineLength: number;
  hasTrailingNewline: boolean;
};

export type CountLinesOptions = {
  countCommentLines?: boolean;
  language?: string;
};

export function countLines(
  source: string,
  options: CountLinesOptions = {},
): LineCountResult {
  const normalizedSource = normalizeSourceText(source);
  const lines = splitSourceLines(normalizedSource);
  const hasTrailingNewline =
    normalizedSource.endsWith("\n") && normalizedSource.length > 0;

  let nonEmptyLineCount = 0;
  let blankLineCount = 0;
  let commentLineCount = 0;
  let maxLineLength = 0;
  let totalLineLength = 0;

  for (const line of lines) {
    const trimmed = line.trim();

    maxLineLength = Math.max(maxLineLength, line.length);
    totalLineLength += line.length;

    if (trimmed.length === 0) {
      blankLineCount += 1;
      continue;
    }

    nonEmptyLineCount += 1;

    if (options.countCommentLines !== false && isCommentLine(trimmed, options.language)) {
      commentLineCount += 1;
    }
  }

  const codeLineCount = Math.max(0, nonEmptyLineCount - commentLineCount);

  return {
    lineCount: lines.length,
    nonEmptyLineCount,
    blankLineCount,
    commentLineCount,
    codeLineCount,
    maxLineLength,
    averageLineLength:
      lines.length === 0 ? 0 : Number((totalLineLength / lines.length).toFixed(2)),
    hasTrailingNewline,
  };
}

export function countNonEmptyLines(source: string): number {
  return countLines(source).nonEmptyLineCount;
}

export function countCodeLines(
  source: string,
  options: CountLinesOptions = {},
): number {
  return countLines(source, options).codeLineCount;
}

export function countBlankLines(source: string): number {
  return countLines(source).blankLineCount;
}

export function getLineCount(source: string): number {
  return countLines(source).lineCount;
}

export function getSourceLines(source: string): string[] {
  return splitSourceLines(normalizeSourceText(source));
}

export function getLineAt(
  source: string,
  lineNumber: number,
): string | undefined {
  const lines = getSourceLines(source);
  const index = Math.floor(lineNumber) - 1;

  if (index < 0 || index >= lines.length) {
    return undefined;
  }

  return lines[index];
}

export function getLineRange(
  source: string,
  startLine: number,
  endLine: number,
): string[] {
  const lines = getSourceLines(source);
  const startIndex = Math.max(0, Math.floor(startLine) - 1);
  const endIndex = Math.min(lines.length, Math.floor(endLine));

  if (startIndex >= endIndex) {
    return [];
  }

  return lines.slice(startIndex, endIndex);
}

export function getLineLengthStats(source: string): {
  maxLineLength: number;
  averageLineLength: number;
  longLineCount: number;
} {
  const lines = getSourceLines(source);
  const maxLineLength = lines.reduce(
    (maxLength, line) => Math.max(maxLength, line.length),
    0,
  );

  const totalLength = lines.reduce((total, line) => total + line.length, 0);

  return {
    maxLineLength,
    averageLineLength:
      lines.length === 0 ? 0 : Number((totalLength / lines.length).toFixed(2)),
    longLineCount: lines.filter((line) => line.length > 120).length,
  };
}

export function hasOnlyWhitespace(source: string): boolean {
  return normalizeSourceText(source).trim().length === 0;
}

export function hasTrailingNewline(source: string): boolean {
  const normalizedSource = normalizeSourceText(source);

  return normalizedSource.endsWith("\n") && normalizedSource.length > 0;
}

export function normalizeSourceText(source: string): string {
  return source
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
}

function splitSourceLines(source: string): string[] {
  if (source.length === 0) {
    return [];
  }

  const lines = source.split("\n");

  if (source.endsWith("\n")) {
    return lines.slice(0, -1);
  }

  return lines;
}

function isCommentLine(trimmedLine: string, language?: string): boolean {
  const normalizedLanguage = language?.toLowerCase() ?? "";

  if (trimmedLine.startsWith("//")) {
    return true;
  }

  if (trimmedLine.startsWith("/*") || trimmedLine.startsWith("*")) {
    return true;
  }

  if (trimmedLine.startsWith("<!--") || trimmedLine.startsWith("-->")) {
    return true;
  }

  if (trimmedLine.startsWith("#")) {
    return [
      "python",
      "ruby",
      "shell",
      "bash",
      "sh",
      "yaml",
      "yml",
      "toml",
      "",
    ].includes(normalizedLanguage);
  }

  return false;
}