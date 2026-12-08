import {
  activeFiles,
  countMatches,
  createFinding,
  isJsxPath,
  lineCount,
  maxBraceDepth,
  nonEmptyLineCount,
  pathOf,
  repeatedStringLiteral,
  sourceOf,
  type MaintainabilityDetector,
} from "./maintainability-rule-helpers";

export const m009BooleanFlagArgumentPattern: MaintainabilityDetector = {
    id: "M-009",
    defaultConfidence: "possible",
    maturity: "heuristic",
    name: "Boolean flag argument pattern",
    detect(context) {
      return activeFiles(context)
        .filter((file) =>
          /\bfunction\s+\w+\s*\([^)]*\b(is[A-Z]\w*|has[A-Z]\w*|should[A-Z]\w*|enable[A-Z]\w*|include[A-Z]\w*|flag)\s*:\s*boolean/.test(
            sourceOf(file),
          ) ||
          /\b\w+\([^)]*(true|false)[^)]*\)/.test(sourceOf(file)),
        )
        .map((file) =>
          createFinding({
            ruleId: "M-009",
            filePath: pathOf(file),
            source: sourceOf(file),
            confidence: "possible",
              maturity: "heuristic",
              title: "Boolean flag argument makes behavior unclear",
            message:
              "Boolean flags can hide multiple behaviors inside one function and make call sites unclear.",
            recommendation:
              "Use explicit function names, an options object, or separate functions for separate behaviors.",
            token: "boolean",
          }),
        );
    },
  };
