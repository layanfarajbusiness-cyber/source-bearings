import type { RuleDetector } from "../core/_rule-module-core";
import * as h from "./code-quality-legacy-helpers";

const RULE_SCORE_160 = 160;
const RULE_SCORE_180 = 180;
const RULE_SCORE_10000 = 10000;

export const c005OversizedComponent: RuleDetector = h.makeRule("C-005", "Oversized component", (rule, context) =>
    h.eligibleFiles(context).flatMap((file) => {
      const metrics = file.metrics ?? {};
      const isComponent = (metrics.componentCount ?? 0) > 0;
      const tooLarge =
        isComponent &&
        ((metrics.lineCount ?? 0) >= RULE_SCORE_180 ||
          (metrics.nonEmptyLineCount ?? 0) >= RULE_SCORE_160 ||
          (metrics.sizeBytes ?? 0) >= RULE_SCORE_10000 ||
          (metrics.hookCount ?? 0) >= 7);

      if (!tooLarge) return [];

      return [
        h.makeFinding(
          rule,
          file,
          "Oversized component",
          "This component appears too large or responsibility-heavy.",
          {
            token: "oversized-component",
            recommendation:
              "Split the component into smaller presentational pieces, custom hooks, or feature modules.",
          },
        ),
      ];
    }),
  );
