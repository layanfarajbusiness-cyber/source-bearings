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

export const p008HeavyClientImportCouldBeDynamic: PerformanceDetector = {
id: "P-008",
    name: "Heavy client import could be dynamic",
    detect(context) {
      return activeFiles(context).flatMap((file) => {
        const source = sourceOf(file);

        if (/\bdynamic\s*\(/.test(source)) return [];

        if (
          isClientLike(file, source) &&
          /from\s+["'](chart\.js|recharts|monaco-editor|mapbox-gl|three|@react-pdf\/renderer|framer-motion|@react-three\/fiber|leaflet|react-leaflet|d3|echarts|ag-grid-react|@mui\/x-data-grid|react-markdown|@uiw\/react-codemirror)["']/.test(
            source,
          )
        ) {
          return [
            createFinding({
              ruleId: "P-008",
              filePath: pathOf(file),
              source,
              token: "import",
              title: "Heavy client dependency could be dynamically imported",
              message:
                "A heavy client-only dependency is imported eagerly, which can increase the initial bundle.",
              recommendation:
                "Load heavy client-only components with dynamic import or split them behind user interaction.",
            }),
          ];
        }

        return [];
      });
    },
};
