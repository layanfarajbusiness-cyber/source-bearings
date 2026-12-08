import type { RuleDetector } from "../core/_rule-module-core";
import * as h from "./code-quality-legacy-helpers";

export const c004DebuggerStatement: RuleDetector = h.makeRule("C-004", "Debugger statement", (rule, context) =>
    h.eligibleFiles(context).flatMap((file) => {
      const source = h.sourceOf(file);
      const pattern = /\bdebugger\s*;/;
      if (!pattern.test(source)) return [];

      return [
        h.makeFinding(
          rule,
          file,
          "Debugger statement left in source",
          "Debugger statements stop execution and must not remain in committed source.",
          {
            line: h.lineOf(source, pattern),
            token: "debugger-statement",
            recommendation: "Remove the debugger statement.",
          },
        ),
      ];
    }),
  );
