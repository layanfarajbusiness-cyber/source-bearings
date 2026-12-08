import type { RuleDetector } from "../core/_rule-module-core";
import * as h from "./code-quality-legacy-helpers";
import { shouldSkipCodeQualityFile } from "./code-quality-rule-helpers";

const REPEATED_TEXT = "repeated";
const RULE_SCORE_80 = 80;
const RULE_SCORE_1000 = 1000;

export const c013MagicNumbersInLogic: RuleDetector = h.makeRule("C-013", "Magic numbers in logic", (rule, context) =>
    h.eligibleFiles(context).flatMap((file) => {
      const filePath = h.filePathOf(file);
      if (shouldSkipCodeQualityFile(filePath, context) || isBenchmarkPath(filePath)) return [];

      const source = h.sourceOf(file);
      const magicNumber = findMagicNumber(source);
      if (!magicNumber) return [];

      return [
        {
          ...h.makeFinding(
          rule,
          file,
          "Magic number in logic",
          "Unexplained numeric values make business rules hard to understand and maintain.",
          {
            line: magicNumber.line,
            token: `magic-number-${magicNumber.value}`,
            recommendation:
              "Replace unexplained numbers with named constants that explain the rule.",
          },
          ),
          evidence: [
            magicNumber.kind === REPEATED_TEXT
              ? `Numeric literal ${magicNumber.value} appears ${magicNumber.count} times in executable logic.`
              : `${magicNumber.distinctCount} unexplained numeric literals appear in executable logic; first observed value is ${magicNumber.value}.`,
            "The value is outside the small local counter/index range that is usually harmless.",
            "No nearby all-caps or named threshold constant owns this value.",
          ],
          problem:
            "The same numeric threshold is repeated without a domain name, so readers cannot tell what business rule the number represents.",
          whyItMatters:
            "Unnamed thresholds and limits are easy to change inconsistently and make pricing, eligibility, retry, and paging rules harder to review.",
          recommendation:
            "Extract the repeated value into a named constant close to the domain logic, then reuse that constant at each comparison or calculation site.",
          impactAreas: ["maintainability", "readability", "data-integrity"],
          tags: ["code-quality", "magic-number", "duplication"],
        },
      ];
    }),
  );

function findMagicNumber(source: string): {
  value: string;
  count: number;
  distinctCount: number;
  kind: "repeated" | "cluster";
  line: number;
} | undefined {
  const withoutComments = maskCommentsAndNonExecutableLiterals(source);
  const counts = new Map<string, { count: number; index: number }>();

  for (const match of withoutComments.matchAll(/\b\d+(?:\.\d+)?\b/g)) {
    const value = match[0];
    const index = match.index ?? 0;

    if (isHarmlessNumber(value, withoutComments, index)) {
      continue;
    }

    const current = counts.get(value) ?? { count: 0, index };
    counts.set(value, {
      count: current.count + 1,
      index: current.index,
    });
  }

  const repeated = [...counts.entries()]
    .filter(([, entry]) => entry.count >= 3)
    .sort((left, right) => right[1].count - left[1].count)[0];

  if (repeated) {
    const [value, entry] = repeated;

    return {
      value,
      count: entry.count,
      distinctCount: counts.size,
      kind: REPEATED_TEXT,
      line: withoutComments.slice(0, entry.index).split(/\r?\n/).length,
    };
  }

  const distinct = [...counts.entries()].sort((left, right) => left[1].index - right[1].index);
  if (distinct.length < 2 || !hasLogicNumberContext(withoutComments)) {
    return undefined;
  }

  const [value, entry] = distinct[0];

  return {
    value,
    count: entry.count,
    distinctCount: distinct.length,
    kind: "cluster",
    line: withoutComments.slice(0, entry.index).split(/\r?\n/).length,
  };
}

function isHarmlessNumber(value: string, source: string, index: number): boolean {
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) return true;
  if (Number.isInteger(numericValue) && numericValue >= 0 && numericValue <= 10) return true;

  const before = source.slice(Math.max(0, index - RULE_SCORE_80), index);
  const after = source.slice(index + value.length, index + value.length + RULE_SCORE_80);
  const nearby = `${before}${value}${after}`;

  if (/[A-Z0-9_]+\s*=\s*$/.test(before)) return true;
  if (/\b(port|status|http|rgb|rgba|zIndex|opacity|duration|timeoutMs)\b/i.test(nearby)) {
    return numericValue < RULE_SCORE_1000;
  }

  return false;
}

function hasLogicNumberContext(source: string): boolean {
  return /[<>]=?|===|!==|\?|[+\-*/%]/.test(source);
}

function isBenchmarkPath(filePath: string): boolean {
  return /(^|\/)(bench|benchmark|benchmarks)\//i.test(filePath.replace(/\\/g, "/"));
}

function maskCommentsAndNonExecutableLiterals(source: string): string {
  let output = "";
  let index = 0;

  while (index < source.length) {
    const char = source[index] ?? "";
    const next = source[index + 1] ?? "";

    if (char === "/" && next === "/") {
      const result = maskUntilLineEnd(source, index);
      output += result.text;
      index = result.index;
      continue;
    }

    if (char === "/" && next === "*") {
      const result = maskBlockComment(source, index);
      output += result.text;
      index = result.index;
      continue;
    }

    if (char === "'" || char === '"' || char === "`") {
      const result = maskQuotedLiteral(source, index, char);
      output += result.text;
      index = result.index;
      continue;
    }

    if (char === "/" && isLikelyRegexLiteralStart(source, index)) {
      const result = maskRegexLiteral(source, index);
      output += result.text;
      index = result.index;
      continue;
    }

    output += char;
    index += 1;
  }

  return output;
}

function maskUntilLineEnd(source: string, startIndex: number): {
  text: string;
  index: number;
} {
  let index = startIndex;
  let text = "";

  while (index < source.length && source[index] !== "\n") {
    text += " ";
    index += 1;
  }

  return {
    text,
    index,
  };
}

function maskBlockComment(source: string, startIndex: number): {
  text: string;
  index: number;
} {
  let index = startIndex;
  let text = "";

  while (index < source.length) {
    const char = source[index] ?? "";
    const next = source[index + 1] ?? "";

    text += char === "\n" ? "\n" : " ";
    index += 1;

    if (char === "*" && next === "/") {
      text += " ";
      index += 1;
      break;
    }
  }

  return {
    text,
    index,
  };
}

function maskQuotedLiteral(
  source: string,
  startIndex: number,
  quote: string,
): {
  text: string;
  index: number;
} {
  let index = startIndex + 1;
  let text = " ";

  while (index < source.length) {
    const char = source[index] ?? "";

    text += char === "\n" ? "\n" : " ";
    index += 1;

    if (char === "\\") {
      const escaped = source[index] ?? "";
      text += escaped === "\n" ? "\n" : " ";
      index += 1;
      continue;
    }

    if (char === quote) {
      break;
    }
  }

  return {
    text,
    index,
  };
}

function maskRegexLiteral(source: string, startIndex: number): {
  text: string;
  index: number;
} {
  let index = startIndex + 1;
  let text = " ";
  let inCharacterClass = false;

  while (index < source.length) {
    const char = source[index] ?? "";

    text += char === "\n" ? "\n" : " ";
    index += 1;

    if (char === "\\") {
      const escaped = source[index] ?? "";
      text += escaped === "\n" ? "\n" : " ";
      index += 1;
      continue;
    }

    if (char === "[") {
      inCharacterClass = true;
      continue;
    }

    if (char === "]") {
      inCharacterClass = false;
      continue;
    }

    if (char === "/" && !inCharacterClass) {
      while (/[a-z]/i.test(source[index] ?? "")) {
        text += " ";
        index += 1;
      }

      break;
    }
  }

  return {
    text,
    index,
  };
}

function isLikelyRegexLiteralStart(source: string, index: number): boolean {
  const previous = previousSignificantToken(source, index);

  return (
    previous === "" ||
    /^(?:return|case|throw|yield|=>|\(|\[|\{|=|:|,|!|\?|&&|\|\|)$/.test(previous)
  );
}

function previousSignificantToken(source: string, index: number): string {
  let cursor = index - 1;

  while (cursor >= 0 && /\s/.test(source[cursor] ?? "")) {
    cursor -= 1;
  }

  if (cursor < 0) return "";

  const char = source[cursor] ?? "";
  const twoChar = source.slice(Math.max(0, cursor - 1), cursor + 1);

  if (twoChar === "=>" || twoChar === "&&" || twoChar === "||") {
    return twoChar;
  }

  if (/[\(\[\{=:,!?\+\-\*%]/.test(char)) {
    return char;
  }

  const wordMatch = /[A-Za-z_$][\w$]*$/.exec(source.slice(0, cursor + 1));
  return wordMatch?.[0] ?? char;
}
