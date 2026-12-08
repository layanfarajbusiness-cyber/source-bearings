import type { ParsedFunction } from "./parse-js-ts";

export function parseArrowFunctionFallbacks(source: string): ParsedFunction[] {
  const functions: ParsedFunction[] = [];

  const regex =
    /\b(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*(async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/g;

  for (const match of source.matchAll(regex)) {
    const name = match[1] ?? "";
    if (!name) continue;

    const index = match.index ?? 0;
    const before = source.slice(0, index);
    const line = before.split(/\r?\n/).length;
    const lastLineBreak = before.lastIndexOf("\n");
    const column = lastLineBreak === -1 ? index + 1 : index - lastLineBreak;

    functions.push({
      name,
      async: Boolean(match[2]),
      exported: false,
      line,
      column,
    });
  }

  return functions;
}
export function mergeParsedFunctions(
  functions: ParsedFunction[] | undefined,
  source: string,
): ParsedFunction[] {
  const existing = Array.isArray(functions) ? functions : [];
  const seen = new Set(existing.map((item) => item.name).filter(Boolean));
  const fallback = parseArrowFunctionFallbacks(source).filter(
    (item) => !seen.has(item.name),
  );

  return [...existing, ...fallback];
}
