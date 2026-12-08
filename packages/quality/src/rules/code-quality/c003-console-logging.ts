import type { RuleDetector } from "../core/_rule-module-core";
import * as h from "./code-quality-legacy-helpers";

export const c003ConsoleLogging: RuleDetector = h.makeRule("C-003", "Console logging in source files", (rule, context) =>
    h.eligibleFiles(context).flatMap((file) => {
      const source = h.sourceOf(file);
      const pattern = /console\.(log|warn|error|debug|info)\s*\(/;
      if (!pattern.test(source)) return [];

      return [
        h.makeFinding(
          rule,
          file,
          "Console logging left in source",
          "Debug logging should not leak into normal source code without an intentional logging strategy.",
          {
            line: h.lineOf(source, pattern),
            token: "console-logging",
            recommendation:
              "Remove console logging or replace it with structured diagnostics.",
          },
        ),
      ];
    }),
  );
