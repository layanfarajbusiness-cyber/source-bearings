export type SourceLocation = {
  line: number;
  column: number;
};

export function countLines(source: string | undefined): number {
  const value = source ?? "";

  if (value.length === 0) {
    return 1;
  }

  return value.split(/\r?\n/).length;
}

export function findLocation(
  source: string | undefined,
  token: string | undefined,
): SourceLocation {
  const value = source ?? "";
  const needle = token ?? "";

  if (needle.length === 0) {
    return { line: 1, column: 1 };
  }

  const index = value.indexOf(needle);

  if (index < 0) {
    return { line: 1, column: 1 };
  }

  const before = value.slice(0, index);
  const lines = before.split(/\r?\n/);

  return {
    line: Math.max(1, lines.length),
    column: Math.max(1, lines[lines.length - 1].length + 1),
  };
}

export function getLineText(source: string | undefined, line: number): string {
  if (!Number.isInteger(line) || line < 1) {
    return "";
  }

  return (source ?? "").split(/\r?\n/)[line - 1] ?? "";
}
