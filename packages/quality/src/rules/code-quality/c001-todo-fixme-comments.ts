import type { RuleDetector } from "../core/_rule-module-core";
import * as h from "./code-quality-legacy-helpers";

export const c001TodoFixmeComments: RuleDetector = h.makeRule(
    "C-001",
    "TODO and FIXME comments",
    (rule, context) =>
      h.eligibleFiles(context).flatMap((file) => {
        const source = h.sourceOf(file);
        if (!/\b(TODO|FIXME)\b/i.test(source)) return [];

        return [
          h.makeFinding(
            rule,
            file,
            "TODO/FIXME comment left in source",
            "TODO or FIXME comments should be resolved or tracked outside the code.",
            {
              line: h.lineOf(source, /\b(TODO|FIXME)\b/i),
              token: "todo-fixme-comment",
              recommendation:
                "Resolve the TODO/FIXME or move it to an issue with clear ownership.",
            },
          ),
        ];
      }),
    "info",
  );
