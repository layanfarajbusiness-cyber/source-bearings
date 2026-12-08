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

export const u003AnchorIsMissingHref: UiDetector = {
    id: "U-003",
    name: "Anchor is missing href",
    detect(context) {
      return activeFiles(context).flatMap((file) => {
        const source = sourceOf(file);

        if (/<a\b(?![^>]*\bhref\s*=)[^>]*>/i.test(source)) {
          return [
            createFinding({
              ruleId: "U-003",
              filePath: pathOf(file),
              source,
              token: "<a",
              title: "Anchor link is missing href",
              message:
                "An anchor element is used without an href, so it is not a reliable semantic navigation link.",
              recommendation:
                "Use an href for navigation, or replace the anchor with a button for actions.",
            }),
          ];
        }

        return [];
      });
    },
  };
