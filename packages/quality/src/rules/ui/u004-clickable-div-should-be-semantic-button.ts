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

export const u004ClickableDivShouldBeSemanticButton: UiDetector = {
    id: "U-004",
    name: "Clickable div should be semantic button",
    detect(context) {
      return activeFiles(context).flatMap((file) => {
        const source = sourceOf(file);

        if (/<div\b[^>]*\bonClick\s*=/i.test(source)) {
          return [
            createFinding({
              ruleId: "U-004",
              filePath: pathOf(file),
              source,
              token: "onClick",
              title: "Clickable div is used as a button",
              message:
                "A div with onClick is not keyboard-accessible by default and weakens semantic accessibility.",
              recommendation:
                "Use a semantic button, or add correct role, tabIndex, and keyboard handling when a custom element is unavoidable.",
            }),
          ];
        }

        return [];
      });
    },
  };
