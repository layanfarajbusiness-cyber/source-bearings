import type { RuleDetector } from "../core/_rule-module-core";
import * as h from "./code-quality-legacy-helpers";

export const c002CommentedOutCode: RuleDetector = h.makeRule("C-002", "Commented-out code", (rule, context) =>
    h.eligibleFiles(context).flatMap((file) => {
      const source = h.sourceOf(file);
      const pattern = /^\s*\/\/\s*(const|let|var|function|return|if|import|export)\b/m;
      if (!pattern.test(source)) return [];

      return [
        h.makeFinding(
          rule,
          file,
          "Commented-out code detected",
          "Commented-out code becomes stale and makes the real implementation harder to review.",
          {
            line: h.lineOf(source, pattern),
            token: "commented-out-code",
            recommendation: "Delete the old code or restore it as a real implementation.",
          },
        ),
      ];
    }),
  );
