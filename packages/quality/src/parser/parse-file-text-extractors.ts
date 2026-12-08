export type ParsedComment = {
  text: string;
  line: number;
  column: number;
};

export type ParsedCallExpression = {
  callee: string;
  line: number;
  column: number;
};

export type ParsedJsxElement = {
  name: string;
  line: number;
  column: number;
};

export function parseIdentifiers(source: string): string[] {
  const identifiers = new Set<string>();

  for (const match of String(source ?? "").matchAll(/\b[A-Za-z_$][\w$]*\b/g)) {
    const value = match[0];
    if (RESERVED_WORDS.has(value)) continue;
    identifiers.add(value);
  }

  return [...identifiers].sort();
}

export function parseComments(source: string): ParsedComment[] {
  const comments: ParsedComment[] = [];
  const text = String(source ?? "");

  for (const match of text.matchAll(/\/\/(.*)/g)) {
    comments.push({
      text: match[1]?.trim() ?? "",
      line: lineFromIndex(text, match.index ?? 0),
      column: columnFromIndex(text, match.index ?? 0),
    });
  }

  for (const match of text.matchAll(/\/\*([\s\S]*?)\*\//g)) {
    comments.push({
      text: match[1]?.trim() ?? "",
      line: lineFromIndex(text, match.index ?? 0),
      column: columnFromIndex(text, match.index ?? 0),
    });
  }

  return comments;
}

export function parseCallExpressions(source: string): ParsedCallExpression[] {
  const calls: ParsedCallExpression[] = [];
  const text = String(source ?? "");

  for (const match of text.matchAll(/\b([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)?)\s*\(/g)) {
    const callee = match[1] ?? "";
    if (!callee || RESERVED_WORDS.has(callee)) continue;

    calls.push({
      callee,
      line: lineFromIndex(text, match.index ?? 0),
      column: columnFromIndex(text, match.index ?? 0),
    });
  }

  return calls;
}

export function parseJsxElements(source: string): ParsedJsxElement[] {
  const elements: ParsedJsxElement[] = [];
  const text = String(source ?? "");

  for (const match of text.matchAll(/<([A-Za-z][A-Za-z0-9_.-]*)(?:\s|>|\/)/g)) {
    elements.push({
      name: match[1] ?? "unknown",
      line: lineFromIndex(text, match.index ?? 0),
      column: columnFromIndex(text, match.index ?? 0),
    });
  }

  return elements;
}

export function lineFromIndex(source: string, index: number): number {
  return source.slice(0, index).split(/\n/).length;
}

export function columnFromIndex(source: string, index: number): number {
  const previousNewline = source.lastIndexOf("\n", index - 1);
  return index - previousNewline;
}

const RESERVED_WORDS = new Set([
  "export",
  "default",
  "function",
  "return",
  "const",
  "let",
  "var",
  "type",
  "interface",
  "class",
  "extends",
  "async",
  "await",
  "import",
  "from",
  "true",
  "false",
  "null",
  "undefined",
]);
