import type { QualityRule } from "../core/rule.types";
import {
  activeFiles,
  basename,
  countMatches,
  createFinding,
  defineTestingRule,
  hasAssertion,
  hasErrorPathTest,
  hasMatchingTest,
  isApiRoutePath,
  isProductionSource,
  isTestFilePath,
  pathOf,
  sourceOf,
  testFiles,
  type TestingDetector,
} from "./testing-rule-helpers";

const BLOCK_COMMENT_TEXT = "block-comment";
const LINE_COMMENT_TEXT = "line-comment";

export const t005SkippedTestDetector: TestingDetector = {
    id: "T-005",
    name: "Skipped test",
    detect(context) {
      return testFiles(context)
        .filter((file) => /\b(test|it|describe)\.skip\s*\(/.test(maskStringsAndComments(sourceOf(file))))
        .map((file) =>
          createFinding({
            ruleId: "T-005",
            title: "Skipped test committed",
            message: "Skipped tests hide unverified behavior from the test suite.",
            recommendation: "Enable the test or document and track the reason outside the committed suite.",
            filePath: pathOf(file),
            source: sourceOf(file),
            token: ".skip",
          }),
        );
    },
  };

export const t005SkippedTest: QualityRule = defineTestingRule(t005SkippedTestDetector);

export function maskStringsAndComments(source: string): string {
  let output = "";
  let index = 0;
  let state: "code" | "line-comment" | "block-comment" | "single" | "double" | "template" = "code";

  while (index < source.length) {
    const char = source[index] ?? "";
    const next = source[index + 1] ?? "";

    if (state === "code") {
      if (char === "/" && next === "/") {
        output += "  ";
        index += 2;
        state = LINE_COMMENT_TEXT;
        continue;
      }

      if (char === "/" && next === "*") {
        output += "  ";
        index += 2;
        state = BLOCK_COMMENT_TEXT;
        continue;
      }

      if (char === "'") {
        output += " ";
        index += 1;
        state = "single";
        continue;
      }

      if (char === '"') {
        output += " ";
        index += 1;
        state = "double";
        continue;
      }

      if (char === "`") {
        output += " ";
        index += 1;
        state = "template";
        continue;
      }

      output += char;
      index += 1;
      continue;
    }

    if (state === LINE_COMMENT_TEXT) {
      if (char === "\n") {
        output += "\n";
        state = "code";
      } else {
        output += " ";
      }
      index += 1;
      continue;
    }

    if (state === BLOCK_COMMENT_TEXT) {
      if (char === "*" && next === "/") {
        output += "  ";
        index += 2;
        state = "code";
      } else {
        output += char === "\n" ? "\n" : " ";
        index += 1;
      }
      continue;
    }

    const end = state === "single" ? "'" : state === "double" ? '"' : "`";

    if (char === "\\" && index + 1 < source.length) {
      output += "  ";
      index += 2;
      continue;
    }

    if (char === end) {
      output += " ";
      index += 1;
      state = "code";
      continue;
    }

    output += char === "\n" ? "\n" : " ";
    index += 1;
  }

  return output;
}
