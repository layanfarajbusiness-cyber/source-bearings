import type { RuleDetector } from "../core/_rule-module-core";
import * as h from "./code-quality-legacy-helpers";

export const c009UseEffectWithoutDependencyArray: RuleDetector = h.makeRule("C-009", "useEffect without dependency array", (rule, context) =>
    h.eligibleFiles(context).flatMap((file) => {
      const source = h.sourceOf(file);
      const hasUseEffect = source.includes("useEffect(");
      const hasLikelyMissingDeps =
        /useEffect\s*\(\s*\(\s*\)\s*=>[\s\S]*?\}\s*\);/m.test(source);

      if (!hasUseEffect || !hasLikelyMissingDeps) return [];

      return [
        h.makeFinding(
          rule,
          file,
          "useEffect missing dependency array",
          "A useEffect without a dependency array can run every render and cause unstable behavior.",
          {
            line: h.lineOf(source, /useEffect\s*\(/),
            token: "useeffect-missing-dependencies",
            recommendation:
              "Add an explicit dependency array or refactor the effect so the lifecycle is intentional.",
          },
        ),
      ];
    }),
  );
