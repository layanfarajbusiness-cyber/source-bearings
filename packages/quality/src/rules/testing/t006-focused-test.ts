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
import { maskStringsAndComments } from "./t005-skipped-test";

export const t006FocusedTestDetector: TestingDetector = {
    id: "T-006",
    name: "Focused test",
    detect(context) {
      return testFiles(context)
        .filter((file) => /\b(test|it|describe)\.only\s*\(/.test(maskStringsAndComments(sourceOf(file))))
        .map((file) =>
          createFinding({
            ruleId: "T-006",
            title: "Focused test committed",
            message: "Focused tests cause the rest of the suite to be skipped.",
            recommendation: "Remove .only before committing.",
            filePath: pathOf(file),
            source: sourceOf(file),
            token: ".only",
          }),
        );
    },
  };

export const t006FocusedTest: QualityRule = defineTestingRule(t006FocusedTestDetector);
