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

export const u006FormButtonIsMissingExplicitType: UiDetector = {
    id: "U-006",
    name: "Form button is missing explicit type",
    detect(context) {
      return activeFiles(context).flatMap((file) => {
        const source = sourceOf(file);
        const forms = extractTagBlocks(source, "form");

        for (const form of forms) {
          const buttons = form.match(/<button\b[^>]*>/gi) ?? [];

          if (buttons.some((button) => !/\btype\s*=/.test(button))) {
            return [
              createFinding({
                ruleId: "U-006",
                filePath: pathOf(file),
                source,
                token: "<button",
                title: "Form button is missing explicit type",
                message:
                  "A button inside a form has no type attribute, which can cause accidental submit behavior.",
                recommendation:
                  "Set type=\"submit\" for submit actions and type=\"button\" for non-submit actions.",
              }),
            ];
          }
        }

        return [];
      });
    },
  };
