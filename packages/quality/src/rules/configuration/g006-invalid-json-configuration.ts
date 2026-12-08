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

export const g006InvalidJSONConfiguration: ConfigurationDetector = {
    id: "G-006",
    name: "Invalid JSON configuration",
    detect(context) {
      return activeFiles(context)
        .filter((file) => /\.(json|jsonc)$/i.test(pathOf(file)))
        .flatMap((file) => {
          const parsed = parseJsonSafe(sourceOf(file));
          if (parsed.ok) return [];

          return [
            createFinding({
              ruleId: "G-006",
              title: "Invalid JSON configuration",
              message:
                "The JSON configuration file cannot be parsed, so tools may fail or silently ignore settings.",
              recommendation: "Fix the JSON syntax and rerun validation.",
              filePath: pathOf(file),
              source: sourceOf(file),
              token: "{",
            }),
          ];
        });
    },
  };
