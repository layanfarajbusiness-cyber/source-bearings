import type { UiDetector } from "./u-rule-helpers";
import {
  activeFiles,
  countMatches,
  createFinding,
  extractTagBlocks,
  maxJsxDepth,
  pathOf,
  sourceOf,
  stripTags,
} from "./u-rule-helpers";

export const u012JSXStructureIsDeeplyNested: UiDetector = {
    id: "U-012",
    name: "JSX structure is deeply nested",
    detect(context) {
      return activeFiles(context).flatMap((file) => {
        const source = sourceOf(file);

        if (maxJsxDepth(source) >= 7) {
          return [
            createFinding({
              ruleId: "U-012",
              filePath: pathOf(file),
              source,
              token: "<div",
              title: "JSX markup is deeply nested",
              message:
                "Deep JSX nesting makes the component harder to read, test, and split into meaningful UI parts.",
              recommendation:
                "Extract inner markup into smaller components or simplify the layout structure.",
            }),
          ];
        }

        return [];
      });
    },
  };
