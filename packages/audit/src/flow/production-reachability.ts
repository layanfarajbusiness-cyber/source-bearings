/**
 * Determines whether a source line is statically excluded from production.
 *
 * This helper intentionally recognizes only high-confidence conditions:
 *
 * - if (false)
 * - if (process.env.NODE_ENV !== "production")
 * - if ("production" !== process.env.NODE_ENV)
 *
 * Runtime-dependent conditions remain production-reachable because the audit
 * engine must not suppress a finding when execution cannot be disproved.
 */
export function isLineExcludedFromProduction(
  content: string,
  targetLineNumber: number,
): boolean {
  if (targetLineNumber < 1) {
    return false;
  }

  const lines = content.split(/\r?\n/);
  const excludedDepths: number[] = [];
  let braceDepth = 0;

  for (const [index, rawLine] of lines.entries()) {
    const lineNumber = index + 1;
    const line = stripLineComment(rawLine);

    while (
      excludedDepths.length > 0 &&
      braceDepth < (excludedDepths.at(-1) ?? 0)
    ) {
      excludedDepths.pop();
    }

    if (lineNumber === targetLineNumber) {
      return excludedDepths.length > 0;
    }

    const openingBraces = countStructuralCharacter(line, "{");
    const closingBraces = countStructuralCharacter(line, "}");

    if (isProductionExcludedCondition(line) && openingBraces > closingBraces) {
      excludedDepths.push(braceDepth + 1);
    }

    braceDepth += openingBraces;
    braceDepth -= closingBraces;

    if (braceDepth < 0) {
      braceDepth = 0;
    }

    while (
      excludedDepths.length > 0 &&
      braceDepth < (excludedDepths.at(-1) ?? 0)
    ) {
      excludedDepths.pop();
    }
  }

  return false;
}

/**
 * Returns false only when the target line is statically proven unreachable
 * in production.
 */
export function isLineProductionReachable(
  content: string,
  targetLineNumber: number,
): boolean {
  return !isLineExcludedFromProduction(content, targetLineNumber);
}

/**
 * Returns true when at least one matching signal exists on a line that may
 * execute in production.
 */
export function hasProductionReachableSignal(
  content: string,
  signals: readonly string[],
): boolean {
  const lines = content.split(/\r?\n/);

  return lines.some((line, index) => {
    if (!signals.some((signal) => line.includes(signal))) {
      return false;
    }

    return isLineProductionReachable(content, index + 1);
  });
}

/**
 * Returns the first matching signal line that may execute in production.
 */
export function findFirstProductionReachableSignalLine(
  content: string,
  signals: readonly string[],
): number | null {
  const lines = content.split(/\r?\n/);

  for (const [index, line] of lines.entries()) {
    if (!signals.some((signal) => line.includes(signal))) {
      continue;
    }

    if (!isLineProductionReachable(content, index + 1)) {
      continue;
    }

    return index + 1;
  }

  return null;
}

function isProductionExcludedCondition(line: string): boolean {
  return (
    /\bif\s*\(\s*false\s*\)\s*\{?/.test(line) ||
    /\bif\s*\(\s*process\.env\.NODE_ENV\s*!={1,2}\s*["'`]production["'`]\s*\)\s*\{?/.test(
      line,
    ) ||
    /\bif\s*\(\s*["'`]production["'`]\s*!={1,2}\s*process\.env\.NODE_ENV\s*\)\s*\{?/.test(
      line,
    )
  );
}

function stripLineComment(line: string): string {
  let quote: "'" | '"' | "`" | null = null;
  let escaped = false;

  for (let index = 0; index < line.length - 1; index += 1) {
    const character = line[index];
    const nextCharacter = line[index + 1];

    if (escaped) {
      escaped = false;
      continue;
    }

    if (character === "\\") {
      escaped = true;
      continue;
    }

    if (quote !== null) {
      if (character === quote) {
        quote = null;
      }

      continue;
    }

    if (character === "'" || character === '"' || character === "`") {
      quote = character;
      continue;
    }

    if (character === "/" && nextCharacter === "/") {
      return line.slice(0, index);
    }
  }

  return line;
}

function countStructuralCharacter(line: string, target: "{" | "}"): number {
  let count = 0;
  let quote: "'" | '"' | "`" | null = null;
  let escaped = false;

  for (const character of line) {
    if (escaped) {
      escaped = false;
      continue;
    }

    if (character === "\\") {
      escaped = true;
      continue;
    }

    if (quote !== null) {
      if (character === quote) {
        quote = null;
      }

      continue;
    }

    if (character === "'" || character === '"' || character === "`") {
      quote = character;
      continue;
    }

    if (character === target) {
      count += 1;
    }
  }

  return count;
}
