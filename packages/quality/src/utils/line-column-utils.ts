export type SourcePosition = {
  line: number;
  column: number;
};

export type SourceRange = {
  start: SourcePosition;
  end: SourcePosition;
};

export type OffsetRange = {
  startOffset: number;
  endOffset: number;
};

export type LineColumnIndex = {
  source: string;
  lineStarts: number[];
};

export function createLineColumnIndex(source: string): LineColumnIndex {
  const lineStarts = [0];

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];

    if (char === "\n") {
      lineStarts.push(index + 1);
    }
  }

  return {
    source,
    lineStarts,
  };
}

export function offsetToLineColumn(
  sourceOrIndex: string | LineColumnIndex,
  offset: number,
): SourcePosition {
  const index =
    typeof sourceOrIndex === "string"
      ? createLineColumnIndex(sourceOrIndex)
      : sourceOrIndex;

  const safeOffset = clampOffset(offset, index.source.length);
  const lineIndex = findLineIndex(index.lineStarts, safeOffset);
  const lineStartOffset = index.lineStarts[lineIndex] ?? 0;

  return {
    line: lineIndex + 1,
    column: safeOffset - lineStartOffset + 1,
  };
}

export function lineColumnToOffset(
  sourceOrIndex: string | LineColumnIndex,
  position: SourcePosition,
): number {
  const index =
    typeof sourceOrIndex === "string"
      ? createLineColumnIndex(sourceOrIndex)
      : sourceOrIndex;

  const line = Math.max(1, Math.floor(position.line));
  const column = Math.max(1, Math.floor(position.column));

  const lineStartOffset = index.lineStarts[line - 1];

  if (lineStartOffset === undefined) {
    return index.source.length;
  }

  const nextLineStartOffset = index.lineStarts[line] ?? index.source.length + 1;
  const maxColumnOffset = Math.max(lineStartOffset, nextLineStartOffset - 1);

  return Math.min(lineStartOffset + column - 1, maxColumnOffset);
}

export function offsetRangeToSourceRange(
  sourceOrIndex: string | LineColumnIndex,
  range: OffsetRange,
): SourceRange {
  const index =
    typeof sourceOrIndex === "string"
      ? createLineColumnIndex(sourceOrIndex)
      : sourceOrIndex;

  return {
    start: offsetToLineColumn(index, range.startOffset),
    end: offsetToLineColumn(index, range.endOffset),
  };
}

export function sourceRangeToOffsetRange(
  sourceOrIndex: string | LineColumnIndex,
  range: SourceRange,
): OffsetRange {
  const index =
    typeof sourceOrIndex === "string"
      ? createLineColumnIndex(sourceOrIndex)
      : sourceOrIndex;

  const startOffset = lineColumnToOffset(index, range.start);
  const endOffset = lineColumnToOffset(index, range.end);

  return {
    startOffset: Math.min(startOffset, endOffset),
    endOffset: Math.max(startOffset, endOffset),
  };
}

export function getLine(source: string, lineNumber: number): string | undefined {
  const line = Math.floor(lineNumber);

  if (line < 1) {
    return undefined;
  }

  return source.split(/\r?\n/)[line - 1];
}

export function getLines(input: {
  source: string;
  startLine: number;
  endLine: number;
}): string[] {
  const lines = input.source.split(/\r?\n/);
  const startLine = Math.max(1, Math.floor(input.startLine));
  const endLine = Math.max(startLine, Math.floor(input.endLine));

  return lines.slice(startLine - 1, endLine);
}

export function getSourceSnippet(input: {
  source: string;
  startLine: number;
  endLine?: number;
  contextLines?: number;
  maxLines?: number;
}): string {
  const sourceLines = input.source.split(/\r?\n/);

  if (sourceLines.length === 0) {
    return "";
  }

  const contextLines = Math.max(0, input.contextLines ?? 0);
  const maxLines = Math.max(1, input.maxLines ?? 12);

  const requestedStartLine = Math.max(1, Math.floor(input.startLine));
  const requestedEndLine = Math.max(
    requestedStartLine,
    Math.floor(input.endLine ?? requestedStartLine),
  );

  const startLine = Math.max(1, requestedStartLine - contextLines);
  const endLine = Math.min(sourceLines.length, requestedEndLine + contextLines);

  const selectedLines = sourceLines.slice(startLine - 1, endLine);

  return selectedLines
    .slice(0, maxLines)
    .map((line, index) => {
      const lineNumber = startLine + index;
      return `${String(lineNumber).padStart(4, " ")} | ${line}`;
    })
    .join("\n");
}

export function getLineCount(source: string): number {
  if (source.length === 0) {
    return 0;
  }

  return source.split(/\r?\n/).length;
}

export function getColumnCountForLine(
  source: string,
  lineNumber: number,
): number {
  const line = getLine(source, lineNumber);

  if (line === undefined) {
    return 0;
  }

  return line.length + 1;
}

export function normalizeSourcePosition(
  source: string,
  position: Partial<SourcePosition> | undefined,
): SourcePosition {
  const lineCount = Math.max(1, getLineCount(source));
  const line = clampNumber(position?.line ?? 1, 1, lineCount);
  const column = clampNumber(
    position?.column ?? 1,
    1,
    Math.max(1, getColumnCountForLine(source, line)),
  );

  return {
    line,
    column,
  };
}

export function normalizeSourceRange(
  source: string,
  range: Partial<SourceRange> | undefined,
): SourceRange {
  const start = normalizeSourcePosition(source, range?.start);
  const end = normalizeSourcePosition(source, range?.end ?? start);

  if (comparePositions(start, end) <= 0) {
    return {
      start,
      end,
    };
  }

  return {
    start: end,
    end: start,
  };
}

export function comparePositions(
  left: SourcePosition,
  right: SourcePosition,
): number {
  if (left.line !== right.line) {
    return left.line - right.line;
  }

  return left.column - right.column;
}

export function formatSourcePosition(position: SourcePosition): string {
  return `${position.line}:${position.column}`;
}

export function formatSourceRange(range: SourceRange): string {
  const start = formatSourcePosition(range.start);
  const end = formatSourcePosition(range.end);

  if (start === end) {
    return start;
  }

  return `${start}-${end}`;
}

function findLineIndex(lineStarts: number[], offset: number): number {
  let low = 0;
  let high = lineStarts.length - 1;

  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const lineStart = lineStarts[mid] ?? 0;
    const nextLineStart = lineStarts[mid + 1] ?? Number.POSITIVE_INFINITY;

    if (offset >= lineStart && offset < nextLineStart) {
      return mid;
    }

    if (offset < lineStart) {
      high = mid - 1;
    } else {
      low = mid + 1;
    }
  }

  return Math.max(0, lineStarts.length - 1);
}

function clampOffset(offset: number, sourceLength: number): number {
  if (!Number.isFinite(offset)) {
    return 0;
  }

  return clampNumber(Math.floor(offset), 0, sourceLength);
}

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }

  return Math.max(min, Math.min(max, Math.floor(value)));
}
