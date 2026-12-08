import type { QualityRule } from "../core/rule.types";
import {
  activeFiles,
  basename,
  countMatches,
  createFinding,
  defineTestingRule,
  hasAssertion,
  hasErrorPathTest,
  hasMatchingTest,
  isApiRoutePath,
  isProductionSource,
  isTestFilePath,
  pathOf,
  sourceOf,
  testFiles,
  type TestingDetector,
} from "./testing-rule-helpers";

export const t011APIRouteWithoutRouteTestDetector: TestingDetector = {
    id: "T-011",
    name: "API route without route test",
    detect(context) {
      const files = activeFiles(context);
      const tests = files.filter(isTestFilePath);

      return files
        .filter((file) => isApiRoutePath(pathOf(file)))
        .filter((file) => !hasMatchingTest(file, tests))
        .map((file) =>
          createFinding({
            ruleId: "T-011",
            title: "API route is missing a route test",
            message: "API routes should have route-level tests for status codes and response shape.",
            recommendation: "Add an integration or route handler test for this API route.",
            filePath: pathOf(file),
            source: sourceOf(file),
            token: "route",
          }),
        );
    },
  };

export const t011APIRouteWithoutRouteTest: QualityRule = defineTestingRule(t011APIRouteWithoutRouteTestDetector);
