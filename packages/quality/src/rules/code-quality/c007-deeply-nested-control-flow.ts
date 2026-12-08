import type { RuleDetector } from "../core/_rule-module-core";
import * as h from "./code-quality-legacy-helpers";
import { shouldSkipCodeQualityFile } from "./code-quality-rule-helpers";

export const c007DeeplyNestedControlFlow: RuleDetector = h.makeRule("C-007", "Deeply nested control flow", (rule, context) =>
    h.eligibleFiles(context).flatMap((file) => {
      const filePath = h.filePathOf(file);
      if (shouldSkipCodeQualityFile(filePath, context) || isBenchmarkPath(filePath)) return [];

      const source = h.sourceOf(file);
      const ifCount = h.countMatches(source, /\bif\s*\(/g);
      const nestingDepth = calculateControlNestingDepth(source);
      if (ifCount < 4 || nestingDepth < 4) return [];

      return [
        {
          ...h.makeFinding(
          rule,
          file,
          "Deeply nested control flow",
          "Deep nesting increases complexity and makes edge cases harder to reason about.",
          {
            line: h.lineOf(source, /\bif\s*\(/),
            token: "deep-nesting",
            recommendation:
              "Use guard clauses, extracted predicates, or a decision table to reduce nesting.",
          },
          ),
          evidence: [
            `${ifCount} conditional branches were found in the same file.`,
            `Maximum control-flow nesting depth is ${nestingDepth}.`,
            "Nested branches are stacked instead of flattened with guard clauses or extracted predicates.",
          ],
          problem:
            "This function stacks several decisions inside each other, so reviewers have to keep many path assumptions in mind at the same time.",
          whyItMatters:
            "Deep nesting makes edge cases harder to review and increases the chance that a later branch accidentally changes an earlier decision.",
          recommendation:
            "Preserve behavior while replacing nested conditions with guard clauses, named predicates, or a small decision table.",
          impactAreas: ["maintainability", "readability", "testability"],
          tags: ["code-quality", "control-flow", "complexity"],
        },
      ];
    }),
  );

function calculateControlNestingDepth(source: string): number {
  const stack: Array<"control" | "block"> = [];
  let pendingControlBlock = false;
  let maxControlDepth = 0;

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    const next = source[index + 1];

    if (char === "/" && next === "/") {
      index = skipLineComment(source, index + 2);
      continue;
    }

    if (char === "/" && next === "*") {
      index = skipBlockComment(source, index + 2);
      continue;
    }

    if (char === "'" || char === '"' || char === "`") {
      index = skipString(source, index, char);
      continue;
    }

    if (char === "}") {
      stack.pop();
      continue;
    }

    if (isControlKeywordAt(source, index)) {
      const controlDepth = countControlBlocks(stack) + 1;
      maxControlDepth = Math.max(maxControlDepth, controlDepth);
      pendingControlBlock = true;
      continue;
    }

    if (pendingControlBlock && char === ";") {
      pendingControlBlock = false;
      continue;
    }

    if (char === "{") {
      stack.push(pendingControlBlock ? "control" : "block");
      pendingControlBlock = false;
    }
  }

  return maxControlDepth;
}

function countControlBlocks(stack: Array<"control" | "block">): number {
  return stack.filter((block) => block === "control").length;
}

function isControlKeywordAt(source: string, index: number): boolean {
  const match = /^(if|for|while|switch|catch)\b/.exec(source.slice(index));
  if (!match) return false;

  const before = index > 0 ? source[index - 1] : "";
  if (/[A-Za-z0-9_$]/.test(before)) return false;

  const afterKeyword = index + match[0].length;
  return /^\s*\(/.test(source.slice(afterKeyword));
}

function skipLineComment(source: string, index: number): number {
  const newline = source.indexOf("\n", index);
  return newline === -1 ? source.length : newline;
}

function skipBlockComment(source: string, index: number): number {
  const end = source.indexOf("*/", index);
  return end === -1 ? source.length : end + 1;
}

function skipString(source: string, index: number, quote: string): number {
  for (let cursor = index + 1; cursor < source.length; cursor += 1) {
    if (source[cursor] === "\\") {
      cursor += 1;
      continue;
    }

    if (source[cursor] === quote) {
      return cursor;
    }
  }

  return source.length;
}

function isBenchmarkPath(filePath: string): boolean {
  return /(^|\/)(bench|benchmark|benchmarks)\//i.test(filePath.replace(/\\/g, "/"));
}
