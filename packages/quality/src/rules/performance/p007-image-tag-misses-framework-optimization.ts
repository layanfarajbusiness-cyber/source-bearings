import type { PerformanceDetector } from "./performance-rule-helpers";
import {
  activeFiles,
  countMatches,
  createFinding,
  isClientLike,
  isPerformanceSourcePath,
  pathOf,
  sourceOf,
} from "./performance-rule-helpers";

export const p007ImageTagMissesFrameworkOptimization: PerformanceDetector = {
id: "P-007",
    name: "Image tag misses framework optimization",
    detect(context) {
    if (!isNextProject(context)) {
      return [];
    }

      return activeFiles(context).flatMap((file) => {
        const filePath = pathOf(file);

        if (isQualityRuleImplementationFile(filePath)) {
          return [];
        }

        const source = sourceOf(file);

        if (/<img\b/i.test(source) && !/from\s+["']next\/image["']|<Image\b/.test(source)) {
          return [
            createFinding({
              ruleId: "P-007",
              filePath: pathOf(file),
              source,
              token: "<img",
              title: "Image tag may miss Next.js image optimization",
              message:
                "Raw img tags can miss automatic optimization, lazy loading, and responsive image handling.",
              recommendation:
                "Use next/image where appropriate, or document why raw img is required.",
            }),
          ];
        }

        return [];
      });
    },
};


function isNextProject(context: {
  files?: Array<{
    filePath?: string;
    relativePath?: string;
    path?: string;
    source?: string;
    content?: string;
  }>;
}): boolean {
  const files = Array.isArray(context.files) ? context.files : [];

  return files.some((file) => {
    const filePath = normalizeRulePath(
      file.relativePath ?? file.filePath ?? file.path ?? "",
    );
    const source = String(file.source ?? file.content ?? "");

    return (
      /(^|\/)next\.config\.(js|mjs|ts|cjs)$/i.test(filePath) ||
      /(^|\/)app\/layout\.(tsx|jsx|ts|js)$/i.test(filePath) ||
      /(^|\/)app\/page\.(tsx|jsx|ts|js)$/i.test(filePath) ||
      /(^|\/)pages\/_app\.(tsx|jsx|ts|js)$/i.test(filePath) ||
      /\b["']next["']\s*:/.test(source) ||
      /\bfrom\s+["']next\/image["']/.test(source) ||
      /\bfrom\s+["']next\//.test(source)
    );
  });
}

function normalizeRulePath(value: string): string {
  return value.replace(/\\/g, "/").replace(/^\.\//, "");
}



function isQualityRuleImplementationFile(filePath: string): boolean {
  return /(^|\/)rules\/(api|code-quality|configuration|cross-file|performance|state|structure|testing|typescript|ui)\//i.test(
    filePath.replace(/\\/g, "/"),
  );
}
