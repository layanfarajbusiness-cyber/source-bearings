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

export const u010ExcessiveInlineStyleObject: UiDetector = {
    id: "U-010",
    name: "Excessive inline style object",
    detect(context) {
      return activeFiles(context).flatMap((file) => {
        const source = sourceOf(file);
        const styleObjects = source.match(/style=\{\{[\s\S]*?\}\}/g) ?? [];

        if (styleObjects.some((style) => countMatches(style, /:\s*["'{\d]/g) >= 5)) {
          return [
            createFinding({
              ruleId: "U-010",
              filePath: pathOf(file),
              source,
              token: "style",
              title: "Large inline style object should move to the design system",
              message:
                "A large inline style object makes styling harder to reuse, test, and maintain.",
              recommendation:
                "Move repeated visual rules to className, CSS modules, theme tokens, or a shared component variant.",
            }),
          ];
        }

        return [];
      });
    },
  };
