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

export const u002ImageIsMissingAltText: UiDetector = {
    id: "U-002",
    name: "Image is missing alt text",
    detect(context) {
      return activeFiles(context).flatMap((file) => {
        const source = sourceOf(file);
        const imgTags = source.match(/<img\b[^>]*>/gi) ?? [];

        if (imgTags.some((tag) => !/\balt\s*=/.test(tag))) {
          return [
            createFinding({
              ruleId: "U-002",
              filePath: pathOf(file),
              source,
              token: "<img",
              title: "Image is missing alt text",
              message:
                "An img element is missing alt text, which weakens accessibility and screen reader support.",
              recommendation:
                "Add meaningful alt text, or use alt=\"\" only when the image is purely decorative.",
            }),
          ];
        }

        return [];
      });
    },
  };
