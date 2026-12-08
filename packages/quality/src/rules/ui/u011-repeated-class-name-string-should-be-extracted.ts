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

export const u011RepeatedClassNameStringShouldBeExtracted: UiDetector = {
    id: "U-011",
    name: "Repeated className string should be extracted",
    detect(context) {
      return activeFiles(context).flatMap((file) => {
        const source = sourceOf(file);
        const classes = [...source.matchAll(/className=["']([^"']+)["']/g)].map(
          (match) => match[1],
        );
        const repeated = classes.find(
          (value) => classes.filter((item) => item === value).length >= 3,
        );

        if (repeated) {
          return [
            createFinding({
              ruleId: "U-011",
              filePath: pathOf(file),
              source,
              token: repeated,
              title: "Repeated className string should be extracted",
              message:
                "The same className string is repeated several times, which creates duplication and styling drift.",
              recommendation:
                "Extract the repeated styling into a component, constant, utility function, or design-system variant.",
            }),
          ];
        }

        return [];
      });
    },
  };
