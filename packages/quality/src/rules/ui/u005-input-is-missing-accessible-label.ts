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

export const u005InputIsMissingAccessibleLabel: UiDetector = {
    id: "U-005",
    name: "Input is missing accessible label",
    detect(context) {
      return activeFiles(context).flatMap((file) => {
        const source = sourceOf(file);
        const inputTags = source.match(/<input\b[^>]*>/gi) ?? [];

        for (const tag of inputTags) {
          const hasDirectLabel =
            /\baria-label\s*=|\baria-labelledby\s*=|\bid\s*=|\bname\s*=/.test(tag);
          const hasHtmlLabel = /<label\b[\s\S]*?<input\b/i.test(source);

          if (!hasDirectLabel && !hasHtmlLabel) {
            return [
              createFinding({
                ruleId: "U-005",
                filePath: pathOf(file),
                source,
                token: "<input",
                title: "Input is missing a label",
                message:
                  "An input is missing a clear label or aria-label, which makes the form harder to use with assistive technologies.",
                recommendation:
                  "Wrap the input in a label, connect it to a label with htmlFor/id, or add aria-label.",
              }),
            ];
          }
        }

        return [];
      });
    },
  };
