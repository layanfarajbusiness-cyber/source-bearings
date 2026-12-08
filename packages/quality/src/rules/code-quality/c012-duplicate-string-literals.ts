import type { RuleDetector } from "../core/_rule-module-core";
import * as h from "./code-quality-legacy-helpers";
import { shouldSkipCodeQualityFile } from "./code-quality-rule-helpers";

export const c012DuplicateStringLiterals: RuleDetector = h.makeRule("C-012", "Duplicate string literals", (rule, context) =>
    h.eligibleFiles(context).flatMap((file) => {
      const filePath = h.filePathOf(file);
      if (shouldSkipCodeQualityFile(filePath, context) || isBenchmarkPath(filePath)) return [];

      const source = h.sourceOf(file);
      // Count occurrences over a comment-blanked copy so repeated strings inside
      // JSDoc `@example` blocks and line comments do not register as duplication.
      const literal = findRepeatedDomainStringLiteral(blankComments(source), 3);
      if (!literal) return [];

      return [
        {
          ...h.makeFinding(
          rule,
          file,
          "Duplicate string literal",
          "Repeated literals make changes error-prone and should usually become named constants.",
          {
            line: h.lineOf(source, literal),
            token: `duplicate-string-${literal}`,
            recommendation:
              "Extract the repeated literal into a named constant or shared message definition.",
          },
          ),
          evidence: [
            `String literal "${literal}" appears at least 3 times.`,
            "The repeated value is long enough to represent a domain status, label, message, or route fragment rather than a harmless tiny token.",
            "No shared named constant was found in this local file for the repeated value.",
          ],
          problem:
            "The same meaningful string is repeated across behavior paths, so a future status or message change can easily update only some call sites.",
          whyItMatters:
            "Repeated domain strings drift over time and make behavior harder to audit because the intended single concept is not named in one place.",
          recommendation:
            "Extract the repeated literal into a named constant, enum-like union, or shared message definition near the owning domain code.",
          impactAreas: ["maintainability", "readability", "data-integrity"],
          tags: ["code-quality", "duplication", "magic-string"],
        },
      ];
    }),
  );

function isBenchmarkPath(filePath: string): boolean {
  return /(^|\/)(bench|benchmark|benchmarks)\//i.test(filePath.replace(/\\/g, "/"));
}

function findRepeatedDomainStringLiteral(source: string, min = 3): string | undefined {
  const counts = new Map<string, number>();

  for (const literal of collectMeaningfulStringLiterals(source)) {
    counts.set(literal.value, (counts.get(literal.value) ?? 0) + 1);

    if ((counts.get(literal.value) ?? 0) >= min) {
      return literal.value;
    }
  }

  return undefined;
}

function collectMeaningfulStringLiterals(source: string): Array<{ value: string }> {
  const literals: Array<{ value: string }> = [];
  const regex = /(["'`])((?:\\.|(?!\1)[^\\\n]){8,})\1/g;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(source)) !== null) {
    const value = String(match[2] ?? "").trim();

    if (!value || shouldIgnoreRepeatedStringLiteral(source, match.index, value)) {
      continue;
    }

    literals.push({ value });
  }

  return literals;
}

function shouldIgnoreRepeatedStringLiteral(
  source: string,
  literalStart: number,
  value: string,
): boolean {
  const line = getLineAtIndex(source, literalStart).trim();

  return (
    isImportOrExportSpecifier(line) ||
    isTypeofPrimitiveOperand(line, value) ||
    isRegexOrCodeFragmentLiteral(value) ||
    isDecorativeSeparator(value)
  );
}

const TYPEOF_PRIMITIVE_VALUES = new Set([
  "undefined",
  "function",
  "object",
  "string",
  "number",
  "boolean",
  "symbol",
  "bigint",
]);

// `typeof x === 'function'` is a language idiom, not a domain magic string, so a
// repeated primitive-type operand on a `typeof` line should not count as
// duplication (e.g. constants files full of `typeof globalThis.X === 'function'`).
function isTypeofPrimitiveOperand(line: string, value: string): boolean {
  return TYPEOF_PRIMITIVE_VALUES.has(value) && /\btypeof\b/.test(line);
}

// Replace line and block comment regions with spaces (preserving newlines and
// offsets) while leaving string/template literals intact, so literal counting
// only sees real code.
function blankComments(source: string): string {
  const out = source.split("");
  let i = 0;
  const n = source.length;
  let state: "code" | "line" | "block" | "string" = "code";
  let quote = "";

  while (i < n) {
    const ch = source[i];
    const next = i + 1 < n ? source[i + 1] : "";

    if (state === "code") {
      if (ch === "/" && next === "/") {
        state = "line";
        out[i] = " ";
        out[i + 1] = " ";
        i += 2;
        continue;
      }
      if (ch === "/" && next === "*") {
        state = "block";
        out[i] = " ";
        out[i + 1] = " ";
        i += 2;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === "`") {
        state = "string";
        quote = ch;
        i += 1;
        continue;
      }
      i += 1;
      continue;
    }

    if (state === "string") {
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (ch === quote || (quote !== "`" && ch === "\n")) {
        state = "code";
        quote = "";
      }
      i += 1;
      continue;
    }

    if (state === "line") {
      if (ch === "\n") {
        state = "code";
      } else {
        out[i] = " ";
      }
      i += 1;
      continue;
    }

    // block comment
    if (ch === "*" && next === "/") {
      out[i] = " ";
      out[i + 1] = " ";
      state = "code";
      i += 2;
      continue;
    }
    if (ch !== "\n") {
      out[i] = " ";
    }
    i += 1;
  }

  return out.join("");
}

function getLineAtIndex(source: string, index: number): string {
  const lineStart = source.lastIndexOf("\n", index) + 1;
  const nextLineBreak = source.indexOf("\n", index);
  const lineEnd = nextLineBreak === -1 ? source.length : nextLineBreak;

  return source.slice(lineStart, lineEnd);
}

function isImportOrExportSpecifier(line: string): boolean {
  return (
    /^\s*import\b/.test(line) ||
    /^\s*export\b.*\bfrom\s*["'`]/.test(line) ||
    /^\s*export\s+\*\s+from\s*["'`]/.test(line)
  );
}

function isRegexOrCodeFragmentLiteral(value: string): boolean {
  const regexMetaCharacters = (value.match(/[\\[\]{}^$*+?|]/g) ?? []).length;
  const hasCodeOperators = /(?:===|!==|=>|\|\||&&|\bcharacter\s*===|\bchar\s*===)/.test(value);
  const hasRegexCharacterClass = /\\[bBdDsSwW]|\[[^\]]+\]|\(\?:?/.test(value);

  return hasCodeOperators || hasRegexCharacterClass || regexMetaCharacters >= 4;
}

function isDecorativeSeparator(value: string): boolean {
  const compact = value.replace(/\s+/g, "");
  if (compact.length < 8) return false;

  const decorativeCharacters = compact.replace(/[A-Za-z0-9]/g, "");
  return decorativeCharacters.length === compact.length;
}
