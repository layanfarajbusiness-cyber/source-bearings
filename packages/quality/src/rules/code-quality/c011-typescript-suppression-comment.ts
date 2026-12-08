import type { RuleDetector } from "../core/_rule-module-core";
import * as h from "./code-quality-legacy-helpers";

export const c011TypescriptSuppressionComment: RuleDetector = h.makeRule("C-011", "TypeScript suppression comment", (rule, context) =>
    h.eligibleFiles(context).flatMap((file) => {
      const source = h.sourceOf(file);
      const pattern = /@ts-ignore|@ts-expect-error/;
      if (!pattern.test(source)) return [];

      return [
        h.makeFinding(
          rule,
          file,
          "TypeScript suppression comment",
          "Suppression comments can hide real type errors and should be rare.",
          {
            line: h.lineOf(source, pattern),
            token: "typescript-suppression",
            recommendation:
              "Remove the suppression or add a narrow, justified fix with a safer type.",
          },
        ),
      ];
    }),
  );
