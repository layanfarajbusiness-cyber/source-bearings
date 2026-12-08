export type SourcePosition = {
  line: number;
  column: number;
  offset: number;
};

export type SourceRange = {
  start: SourcePosition;
  end: SourcePosition;
};

export type SourceLocation = {
  filePath: string;
  line: number;
  column: number;
  endLine?: number;
  endColumn?: number;
  offset?: number;
  endOffset?: number;
};

export type SourceLine = {
  lineNumber: number;
  startOffset: number;
  endOffset: number;
  text: string;
};

export type SourceLocationLookup = {
  filePath: string;
  source: string;
  lineCount: number;
  lines: SourceLine[];
  getPosition(offset: number): SourcePosition;
  getOffset(line: number, column?: number): number;
  getLocation(input: {
    line?: number;
    column?: number;
    offset?: number;
    endLine?: number;
    endColumn?: number;
    endOffset?: number;
  }): SourceLocation;
  getLine(lineNumber: number): SourceLine | undefined;
  getSnippet(location: SourceLocation, options?: SourceSnippetOptions): SourceSnippet;
};

export type SourceSnippetOptions = {
  contextLines?: number;
  maxLineLength?: number;
  includeLineNumbers?: boolean;
};

export type SourceSnippet = {
  filePath: string;
  startLine: number;
  endLine: number;
  text: string;
  lines: SourceSnippetLine[];
};

export type SourceSnippetLine = {
  lineNumber: number;
  text: string;
  highlighted: boolean;
};

const DEFAULT_CONTEXT_LINES = 2;
const DEFAULT_MAX_LINE_LENGTH = 240;

export function createSourceLocationLookup(
  filePath: string,
  source: string,
): SourceLocationLookup {
  const normalizedFilePath = normalizeSourcePath(filePath);
  const lines = buildSourceLines(source);

  return {
    filePath: normalizedFilePath,
    source,
    lineCount: lines.length,
    lines,

    getPosition(offset: number): SourcePosition {
      return getSourcePosition(source, offset, lines);
    },

    getOffset(line: number, column = 1): number {
      return getSourceOffset(lines, line, column);
    },

    getLocation(input: {
      line?: number;
      column?: number;
      offset?: number;
      endLine?: number;
      endColumn?: number;
      endOffset?: number;
    }): SourceLocation {
      return buildSourceLocation({
        filePath: normalizedFilePath,
        lines,
        ...input,
      });
    },

    getLine(lineNumber: number): SourceLine | undefined {
      return lines.find((line) => line.lineNumber === lineNumber);
    },

    getSnippet(
      location: SourceLocation,
      options: SourceSnippetOptions = {},
    ): SourceSnippet {
      return getSourceSnippet(source, location, options);
    },
  };
}

export function buildSourceLines(source: string): SourceLine[] {
  const normalizedSource = normalizeLineEndings(source);
  const rawLines = normalizedSource.split("\n");
  const lines: SourceLine[] = [];
  let offset = 0;

  for (let index = 0; index < rawLines.length; index += 1) {
    const text = rawLines[index] ?? "";
    const startOffset = offset;
    const endOffset = startOffset + text.length;

    lines.push({
      lineNumber: index + 1,
      startOffset,
      endOffset,
      text,
    });

    offset = endOffset + 1;
  }

  return lines;
}

export function getSourcePosition(
  source: string,
  offset: number,
  precomputedLines?: SourceLine[],
): SourcePosition {
  const lines = precomputedLines ?? buildSourceLines(source);
  const safeOffset = clamp(offset, 0, Math.max(0, normalizeLineEndings(source).length));

  if (lines.length === 0) {
    return {
      line: 1,
      column: 1,
      offset: safeOffset,
    };
  }

  for (const line of lines) {
    if (safeOffset >= line.startOffset && safeOffset <= line.endOffset) {
      return {
        line: line.lineNumber,
        column: safeOffset - line.startOffset + 1,
        offset: safeOffset,
      };
    }

    if (safeOffset === line.endOffset + 1) {
      return {
        line: line.lineNumber + 1,
        column: 1,
        offset: safeOffset,
      };
    }
  }

  const lastLine = lines[lines.length - 1];

  if (!lastLine) {
    return {
      line: 1,
      column: 1,
      offset: safeOffset,
    };
  }

  return {
    line: lastLine.lineNumber,
    column: lastLine.text.length + 1,
    offset: safeOffset,
  };
}

export function getSourceOffset(
  lines: SourceLine[],
  line: number,
  column = 1,
): number {
  const lineNumber = Math.max(1, Math.floor(line));
  const columnNumber = Math.max(1, Math.floor(column));
  const sourceLine = lines.find((item) => item.lineNumber === lineNumber);

  if (!sourceLine) {
    const lastLine = lines[lines.length - 1];

    if (!lastLine) {
      return 0;
    }

    return lastLine.endOffset;
  }

  return clamp(
    sourceLine.startOffset + columnNumber - 1,
    sourceLine.startOffset,
    sourceLine.endOffset,
  );
}

export function buildSourceLocation(input: {
  filePath: string;
  lines: SourceLine[];
  line?: number;
  column?: number;
  offset?: number;
  endLine?: number;
  endColumn?: number;
  endOffset?: number;
}): SourceLocation {
  const filePath = normalizeSourcePath(input.filePath);

  const start =
    typeof input.offset === "number"
      ? getPositionFromLines(input.lines, input.offset)
      : {
          line: normalizePositiveInteger(input.line, 1),
          column: normalizePositiveInteger(input.column, 1),
          offset: getSourceOffset(
            input.lines,
            normalizePositiveInteger(input.line, 1),
            normalizePositiveInteger(input.column, 1),
          ),
        };

  const end =
    typeof input.endOffset === "number"
      ? getPositionFromLines(input.lines, input.endOffset)
      : input.endLine || input.endColumn
        ? {
            line: normalizePositiveInteger(input.endLine, start.line),
            column: normalizePositiveInteger(input.endColumn, start.column),
            offset: getSourceOffset(
              input.lines,
              normalizePositiveInteger(input.endLine, start.line),
              normalizePositiveInteger(input.endColumn, start.column),
            ),
          }
        : undefined;

  return {
    filePath,
    line: start.line,
    column: start.column,
    endLine: end?.line,
    endColumn: end?.column,
    offset: start.offset,
    endOffset: end?.offset,
  };
}

export function getSourceSnippet(
  source: string,
  location: SourceLocation,
  options: SourceSnippetOptions = {},
): SourceSnippet {
  const contextLines = options.contextLines ?? DEFAULT_CONTEXT_LINES;
  const maxLineLength = options.maxLineLength ?? DEFAULT_MAX_LINE_LENGTH;
  const includeLineNumbers = options.includeLineNumbers !== false;
  const lines = buildSourceLines(source);

  const startLine = Math.max(1, location.line - contextLines);
  const endLine = Math.min(
    lines.length,
    (location.endLine ?? location.line) + contextLines,
  );

  const snippetLines = lines
    .filter((line) => line.lineNumber >= startLine && line.lineNumber <= endLine)
    .map((line) => {
      const highlighted =
        line.lineNumber >= location.line &&
        line.lineNumber <= (location.endLine ?? location.line);

      return {
        lineNumber: line.lineNumber,
        text: truncateLine(line.text, maxLineLength),
        highlighted,
      };
    });

  const text = snippetLines
    .map((line) => {
      const prefix = includeLineNumbers
        ? `${String(line.lineNumber).padStart(String(endLine).length, " ")} | `
        : "";

      const marker = line.highlighted ? "> " : "  ";

      return `${marker}${prefix}${line.text}`;
    })
    .join("\n");

  return {
    filePath: normalizeSourcePath(location.filePath),
    startLine,
    endLine,
    text,
    lines: snippetLines,
  };
}

export function findFirstSourceLocation(
  filePath: string,
  source: string,
  pattern: string | RegExp,
): SourceLocation | undefined {
  const normalizedSource = normalizeLineEndings(source);
  const matcher = typeof pattern === "string" ? escapeRegex(pattern) : pattern.source;
  const flags = typeof pattern === "string" ? "" : pattern.flags;
  const regex = new RegExp(matcher, flags);
  const match = regex.exec(normalizedSource);

  if (!match?.[0] || typeof match.index !== "number") {
    return undefined;
  }

  return createSourceLocationLookup(filePath, normalizedSource).getLocation({
    offset: match.index,
    endOffset: match.index + match[0].length,
  });
}

export function findAllSourceLocations(
  filePath: string,
  source: string,
  pattern: string | RegExp,
): SourceLocation[] {
  const normalizedSource = normalizeLineEndings(source);
  const matcher = typeof pattern === "string" ? escapeRegex(pattern) : pattern.source;
  const flags =
    typeof pattern === "string"
      ? "g"
      : pattern.flags.includes("g")
        ? pattern.flags
        : `${pattern.flags}g`;

  const regex = new RegExp(matcher, flags);
  const lookup = createSourceLocationLookup(filePath, normalizedSource);
  const locations: SourceLocation[] = [];

  for (const match of normalizedSource.matchAll(regex)) {
    if (!match[0] || typeof match.index !== "number") {
      continue;
    }

    locations.push(
      lookup.getLocation({
        offset: match.index,
        endOffset: match.index + match[0].length,
      }),
    );
  }

  return locations;
}

export function formatSourceLocation(location: SourceLocation): string {
  const base = `${location.filePath}:${location.line}:${location.column}`;

  if (location.endLine && location.endColumn) {
    return `${base}-${location.endLine}:${location.endColumn}`;
  }

  return base;
}

export function normalizeSourceLocation(
  location: Partial<SourceLocation> & {
    filePath: string;
  },
): SourceLocation {
  return {
    filePath: normalizeSourcePath(location.filePath),
    line: normalizePositiveInteger(location.line, 1),
    column: normalizePositiveInteger(location.column, 1),
    endLine: normalizeOptionalPositiveInteger(location.endLine),
    endColumn: normalizeOptionalPositiveInteger(location.endColumn),
    offset: normalizeOptionalNonNegativeInteger(location.offset),
    endOffset: normalizeOptionalNonNegativeInteger(location.endOffset),
  };
}

export function compareSourceLocations(
  left: SourceLocation,
  right: SourceLocation,
): number {
  return (
    left.filePath.localeCompare(right.filePath) ||
    left.line - right.line ||
    left.column - right.column ||
    (left.endLine ?? left.line) - (right.endLine ?? right.line) ||
    (left.endColumn ?? left.column) - (right.endColumn ?? right.column)
  );
}

function getPositionFromLines(
  lines: SourceLine[],
  offset: number,
): SourcePosition {
  const lastLine = lines[lines.length - 1];
  const maxOffset = lastLine ? lastLine.endOffset : 0;
  const safeOffset = clamp(offset, 0, maxOffset);

  for (const line of lines) {
    if (safeOffset >= line.startOffset && safeOffset <= line.endOffset) {
      return {
        line: line.lineNumber,
        column: safeOffset - line.startOffset + 1,
        offset: safeOffset,
      };
    }
  }

  if (!lastLine) {
    return {
      line: 1,
      column: 1,
      offset: safeOffset,
    };
  }

  return {
    line: lastLine.lineNumber,
    column: lastLine.text.length + 1,
    offset: safeOffset,
  };
}

function normalizeLineEndings(source: string): string {
  return source.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

function truncateLine(value: string, maxLength: number): string {
  if (value.length <= maxLength) {
    return value;
  }

  return `${value.slice(0, Math.max(0, maxLength - 1))}…`;
}

function normalizePositiveInteger(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }

  const normalized = Math.floor(value);

  return normalized > 0 ? normalized : fallback;
}

function normalizeOptionalPositiveInteger(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return undefined;
  }

  const normalized = Math.floor(value);

  return normalized > 0 ? normalized : undefined;
}

function normalizeOptionalNonNegativeInteger(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return undefined;
  }

  const normalized = Math.floor(value);

  return normalized >= 0 ? normalized : undefined;
}

function normalizeSourcePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "").trim();
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function escapeRegex(value: string): string {
  return value.replace(/[|\\{}()[\]^$+*?.]/g, "\\$&");
}