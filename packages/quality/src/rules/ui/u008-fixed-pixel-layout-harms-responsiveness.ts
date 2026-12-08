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

export const u008FixedPixelLayoutHarmsResponsiveness: UiDetector = {
    id: "U-008",
    name: "Fixed pixel layout harms responsiveness",
    detect(context) {
      return activeFiles(context).flatMap((file) => {
        const source = sourceOf(file);

        if (/style=\{\{[\s\S]*?(width|height)\s*:\s*["']\d{3,}px["']/i.test(source)) {
          return [
            createFinding({
              ruleId: "U-008",
              filePath: pathOf(file),
              source,
              token: "width",
              title: "Fixed pixel layout may not be responsive",
              message:
                "Large fixed px dimensions can break layouts on smaller screens and reduce responsive behavior.",
              recommendation:
                "Use responsive constraints such as max-width, percentages, grid/flex layouts, or design-system spacing tokens.",
            }),
          ];
        }

        return [];
      });
    },
  };
