import type { ConfigurationDetector } from "./configuration-rule-helpers";
import {
  activeFiles,
  asRecord,
  basename,
  createFinding,
  parseJsonSafe,
  pathOf,
  sourceOf,
} from "./configuration-rule-helpers";

export const g003SkipLibCheckDisabled: ConfigurationDetector = {
    id: "G-003",
    name: "skipLibCheck disabled",
    detect(context) {
      return activeFiles(context)
        .filter((file) => basename(pathOf(file)) === "tsconfig.json")
        .flatMap((file) => {
          const parsed = parseJsonSafe(sourceOf(file));
          if (!parsed.ok) return [];

          const compilerOptions = asRecord(parsed.value.compilerOptions);
          if (compilerOptions.skipLibCheck !== false) return [];

          return [
            createFinding({
              ruleId: "G-003",
              title: "skipLibCheck is disabled",
              message:
                "skipLibCheck is set to false, which can make validation slower and noisier in dependency-heavy projects.",
              recommendation:
                "Consider enabling skipLibCheck if dependency type checking creates avoidable build friction.",
              filePath: pathOf(file),
              source: sourceOf(file),
              token: "skipLibCheck",
            }),
          ];
        });
    },
  };
