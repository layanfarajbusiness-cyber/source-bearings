import type { PerformanceDetector } from "./performance-rule-helpers";
import {
  activeFiles,
  isReactRenderSurface,
  countMatches,
  createFinding,
  isClientLike,
  isPerformanceSourcePath,
  pathOf,
  sourceOf,
} from "./performance-rule-helpers";

export const p003UnboundedListRendering: PerformanceDetector = {
id: "P-003",
    name: "Unbounded list rendering",
    detect(context) {
      return activeFiles(context).flatMap((file) => {
        const source = sourceOf(file);

        if (!isReactRenderSurface(file, source)) {
          return [];
        }

        if (
          /\.map\s*\(/.test(source) &&
          !/\.slice\s*\(|pagination|virtuali[sz]e|limit|take\(|pageSize/i.test(source)
        ) {
          return [
            createFinding({
              ruleId: "P-003",
              filePath: pathOf(file),
              source,
              token: ".map",
              title: "List rendering appears unbounded",
              message:
                "Rendering an unbounded list can hurt runtime performance as the data set grows.",
              recommendation:
                "Add pagination, slicing, windowing, virtualization, or an explicit item limit.",
            }),
          ];
        }

        return [];
      });
    },
};
