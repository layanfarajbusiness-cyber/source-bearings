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

export const p901HeavyLocalUIComponentsShouldBeDynamicallyImported: PerformanceDetector = {
id: "P-901",
    name: "Heavy local UI components should be dynamically imported",
    detect(context) {
      return activeFiles(context).flatMap((file) => {
        const source = sourceOf(file);
        const filePath = pathOf(file);

        if (!isPerformanceSourcePath(filePath)) return [];
        if (/dynamic\s*\(|React\.lazy|lazy\s*\(/.test(source)) return [];

        const importsHeavyLocalComponent =
          /import\s+\{?\s*(Chart|DataGrid|RichTextEditor|Editor|Map|Calendar|Graph|Analytics|ReportViewer)\b[\s\S]*?from\s+["'][^"']+["']/m.test(
            source,
          );

        if (!importsHeavyLocalComponent) return [];

        return [
          createFinding({
            ruleId: "P-901",
            filePath,
            source,
            token: "import",
            title: "Heavy UI component is statically imported",
            message:
              "This page statically imports likely heavy UI components such as charts, grids, or rich text editors. This can increase the initial bundle size.",
            recommendation:
              "Load heavy UI components with dynamic import, React.lazy, or a route-level code-splitting boundary.",
          }),
        ];
      });
    },
};
