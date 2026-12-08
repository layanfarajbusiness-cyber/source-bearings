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

export const g009PackageNameMissing: ConfigurationDetector = {
    id: "G-009",
    name: "Package name missing",
    detect(context) {
      return activeFiles(context)
        .filter((file) => basename(pathOf(file)) === "package.json")
        .flatMap((file) => {
          const parsed = parseJsonSafe(sourceOf(file));
          if (!parsed.ok) return [];

          const pkg = asRecord(parsed.value);
          if (typeof pkg.name === "string" && pkg.name.trim().length > 0) return [];

          return [
            createFinding({
              ruleId: "G-009",
              title: "package.json is missing package name",
              message:
                "package.json does not define a stable name, which can make tooling, publishing, and reports unclear.",
              recommendation: "Add a clear package name to package.json.",
              filePath: pathOf(file),
              source: sourceOf(file),
              token: "{",
            }),
          ];
        });
    },
  };
