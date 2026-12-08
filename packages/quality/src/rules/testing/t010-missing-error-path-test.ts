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

export const t010MissingErrorPathTestDetector: TestingDetector = {
    id: "T-010",
    name: "Missing error path test",
    detect(context) {
      const files = activeFiles(context);
      const tests = files.filter(isTestFilePath);

      return files
        .filter(isProductionSource)
        .filter((file) => hasProductionErrorBranch(pathOf(file), sourceOf(file)))
        .filter((file) => !hasErrorPathTest(file, tests))
        .map((file) =>
          createFinding({
            ruleId: "T-010",
            title: "Throwing production code is missing error path test",
            message: "This source can throw, but no matching test appears to verify the error path.",
            recommendation: "Add a test using toThrow, rejects.toThrow, or an equivalent error assertion.",
            filePath: pathOf(file),
            source: sourceOf(file),
            token: "throw",
          }),
        );
    },
  };

export const t010MissingErrorPathTest: QualityRule = defineTestingRule(t010MissingErrorPathTestDetector);

function hasProductionErrorBranch(filePath: string, source: string): boolean {
  const normalized = filePath.replace(/\\/g, "/");

  if (/(^|\/)(fixtures?|__fixtures__|mocks?|__mocks__|examples?|demos?|benchmarks?|quality-evaluation)\//i.test(normalized)) {
    return false;
  }

  if (!/throw\s+new\s+Error|throw\s+["'`]/.test(source)) {
    return false;
  }

  if (isCliHelpOrExitScaffolding(source)) {
    return false;
  }

  return /\b(if\s*\(|catch\s*\(|response\.ok|status|parse|validate|schema|config|process\.env|JSON\.parse|await|fetch|readFile|connect|query)\b/i.test(source);
}

function isCliHelpOrExitScaffolding(source: string): boolean {
  return (
    /\b(?:program|command)\.(?:help|exitOverride|showHelpAfterError)\b/.test(source) ||
    /--help|usage:|commander/i.test(source)
  );
}
