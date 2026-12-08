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

export const u007HeadingHierarchyIsUnclear: UiDetector = {
    id: "U-007",
    name: "Heading hierarchy is unclear",
    detect(context) {
      return activeFiles(context).flatMap((file) => {
        const source = sourceOf(file);

        if (/<h3\b/i.test(source) && !/<h1\b/i.test(source) && !/<h2\b/i.test(source)) {
          return [
            createFinding({
              ruleId: "U-007",
              filePath: pathOf(file),
              source,
              token: "<h3",
              title: "Heading hierarchy skips important levels",
              message:
                "The component starts with a lower-level heading without a visible h1 or h2 hierarchy.",
              recommendation:
                "Use headings in semantic order so users and assistive technologies can understand the page structure.",
            }),
          ];
        }

        return [];
      });
    },
  };
