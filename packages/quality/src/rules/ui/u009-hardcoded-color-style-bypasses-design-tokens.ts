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

export const u009HardcodedColorStyleBypassesDesignTokens: UiDetector = {
    id: "U-009",
    name: "Hardcoded color style bypasses design tokens",
    detect(context) {
      return activeFiles(context).flatMap((file) => {
        const source = sourceOf(file);

        if (/style=\{\{[\s\S]*?(#[0-9a-f]{3,8}|rgb\s*\()/i.test(source)) {
          return [
            createFinding({
              ruleId: "U-009",
              filePath: pathOf(file),
              source,
              token: "style",
              title: "Hardcoded color style bypasses theme tokens",
              message:
                "Inline hardcoded colors make the UI harder to theme, audit, and keep consistent.",
              recommendation:
                "Use design tokens, CSS variables, theme classes, or shared component variants instead of hardcoded color values.",
            }),
          ];
        }

        return [];
      });
    },
  };
