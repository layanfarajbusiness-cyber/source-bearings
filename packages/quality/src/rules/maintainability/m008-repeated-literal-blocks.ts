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

export const m008RepeatedLiteralBlocks: MaintainabilityDetector = {
    id: "M-008",
    defaultConfidence: "possible",
    maturity: "heuristic",
    name: "Repeated literal blocks",
    detect(context) {
      return activeFiles(context)
        .filter((file) => repeatedStringLiteral(sourceOf(file)) !== undefined)
        .map((file) =>
          createFinding({
            ruleId: "M-008",
            filePath: pathOf(file),
            source: sourceOf(file),
            confidence: "possible",
              maturity: "heuristic",
              title: "Repeated literal should become a constant",
            message:
              "The same literal value appears repeatedly and should be named to avoid drift.",
            recommendation:
              "Extract repeated literal blocks into constants or shared configuration.",
            token: repeatedStringLiteral(sourceOf(file)) ?? '"',
          }),
        );
    },
  };
