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

export const m010BarrelFileExportsTooMuch: MaintainabilityDetector = {
    id: "M-010",
    name: "Barrel file exports too much",
    detect(context) {
      return activeFiles(context)
        .filter((file) => {
          const path = pathOf(file);
          const source = sourceOf(file);
          return /(^|\/)index\.(ts|tsx|js|jsx)$/i.test(path) &&
            (countMatches(source, /\bexport\s+(?:\*|\{)/g) >= 15 ||
              (file.metrics?.exportCount ?? 0) >= 15);
        })
        .map((file) =>
          createFinding({
            ruleId: "M-010",
            filePath: pathOf(file),
            source: sourceOf(file),
            title: "Barrel file exports too much",
            message:
              "This barrel file exposes many modules, which can create unclear dependencies and accidental coupling.",
            recommendation:
              "Split the barrel by feature or import directly from focused modules.",
            token: "export",
          }),
        );
    },
  };
