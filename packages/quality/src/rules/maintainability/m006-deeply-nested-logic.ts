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

export const m006DeeplyNestedLogic: MaintainabilityDetector = {
    id: "M-006",
    defaultConfidence: "possible",
    maturity: "heuristic",
    name: "Deeply nested logic",
    detect(context) {
      return activeFiles(context)
        .filter((file) => maxBraceDepth(sourceOf(file)) >= 5)
        .map((file) =>
          createFinding({
            ruleId: "M-006",
            filePath: pathOf(file),
            source: sourceOf(file),
            confidence: "possible",
              maturity: "heuristic",
              title: "Logic is deeply nested",
            message:
              "Deep nesting makes the flow harder to follow and increases maintenance risk.",
            recommendation:
              "Use early returns, extracted functions, and flatter control flow.",
            token: "if",
          }),
        );
    },
  };
