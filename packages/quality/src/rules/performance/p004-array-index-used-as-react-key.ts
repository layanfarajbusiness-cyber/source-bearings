import type { PerformanceDetector } from "./performance-rule-helpers";
import {
  activeFiles,
  countMatches,
  createFinding,
  isClientLike,
  isPerformanceSourcePath,
  pathOf,
  sourceOf,
} from "./performance-rule-helpers";

export const p004ArrayIndexUsedAsReactKey: PerformanceDetector = {
id: "P-004",
    name: "Array index used as React key",
    detect(context) {
      return activeFiles(context).flatMap((file) => {
        const source = sourceOf(file);

        if (/\bkey\s*=\{\s*(index|i)\s*\}/.test(source)) {
          return [
            createFinding({
              ruleId: "P-004",
              filePath: pathOf(file),
              source,
              token: "key",
              title: "Array index is used as a React key",
              message:
                "Array index keys can cause inefficient reconciliation and incorrect UI state when list order changes.",
              recommendation:
                "Use a stable domain identifier such as id, slug, or another durable unique value.",
            }),
          ];
        }

        return [];
      });
    },
};
