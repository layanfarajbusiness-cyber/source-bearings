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


type MinimalFileForAllowJs = {
  filePath?: string;
  path?: string;
};

function hasJavaScriptProductionFiles(files: MinimalFileForAllowJs[]): boolean {
  return files.some((file) => {
    const filePath = String(file.filePath ?? file.path ?? "").replace(/\\/g, "/");
    return isProductionJavaScriptFile(filePath);
  });
}

function isProductionJavaScriptFile(filePath: string): boolean {
  return (
    /\.(js|jsx)$/i.test(filePath) &&
    !/(\.config\.(js|cjs|mjs)$|(^|\/)(next\.config|eslint\.config|postcss\.config|tailwind\.config)\.)/i.test(filePath) &&
    !/(^|\/)(node_modules|dist|build|coverage|\.next|\.turbo|\.cache)\//i.test(filePath) &&
    !/(\.test|\.spec)\.(js|jsx)$/i.test(filePath)
  );
}

export const g002TypeScriptAllowJsIsEnabled: ConfigurationDetector = {
    id: "G-002",
    name: "TypeScript allowJs is enabled",
    detect(context) {
      const files = activeFiles(context);

      return files
        .filter((file) => basename(pathOf(file)) === "tsconfig.json")
        .flatMap((file) => {
          const parsed = parseJsonSafe(sourceOf(file));
          if (!parsed.ok) return [];

          const compilerOptions = asRecord(parsed.value.compilerOptions);
          if (compilerOptions.allowJs !== true) return [];

          // Next.js TypeScript scaffolds commonly include allowJs without
          // actual production JavaScript files. Treat allowJs as a warning
          // only when mixed JS/TS production source is actually present.
          if (!hasJavaScriptProductionFiles(files)) return [];

          return [
            createFinding({
              ruleId: "G-002",
              title: "TypeScript allowJs is enabled",
              message:
                "allowJs is enabled in tsconfig.json, which can weaken type coverage in a TypeScript project.",
              recommendation:
                "Disable allowJs unless JavaScript migration is intentional and tracked.",
              filePath: pathOf(file),
              source: sourceOf(file),
              token: "allowJs",
            }),
          ];
        });
    },
  };
