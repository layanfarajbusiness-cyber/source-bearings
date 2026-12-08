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

export const g005NextJsReactStrictModeDisabled: ConfigurationDetector = {
    id: "G-005",
    name: "Next.js reactStrictMode disabled",
    detect(context) {
      return activeFiles(context)
        .filter((file) => /^next\.config\.(js|mjs|cjs|ts)$/i.test(basename(pathOf(file))))
        .flatMap((file) => {
          const source = sourceOf(file);
          if (!/reactStrictMode\s*:\s*false/.test(source)) return [];

          return [
            createFinding({
              ruleId: "G-005",
              title: "Next.js reactStrictMode is disabled",
              message:
                "next.config disables reactStrictMode, reducing development-time checks for unsafe React patterns.",
              recommendation:
                "Enable reactStrictMode unless there is a documented temporary migration reason.",
              filePath: pathOf(file),
              source,
              token: "reactStrictMode",
            }),
          ];
        });
    },
  };
