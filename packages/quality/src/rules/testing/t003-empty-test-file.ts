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

export const t003EmptyTestFileDetector: TestingDetector = {
    id: "T-003",
    name: "Empty test file",
    detect(context) {
      return testFiles(context)
        .filter((file) => file.isEmpty || sourceOf(file).trim().length === 0)
        .map((file) =>
          createFinding({
            ruleId: "T-003",
            title: "Empty test file",
            message: "This test file is empty and does not verify any behavior.",
            recommendation: "Remove the empty file or add meaningful test cases.",
            filePath: pathOf(file),
            source: sourceOf(file),
          }),
        );
    },
  };

export const t003EmptyTestFile: QualityRule = defineTestingRule(t003EmptyTestFileDetector);
