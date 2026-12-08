import type { Finding } from "../../findings/finding.types";
import type { QualityRule } from "../core/rule.types";
import { applyFindingQualityGate } from "../shared/finding-quality-gate";
import {
  createTestingRuleContext,
  dedupeFindings,
  isTestingSourcePath,
  normalizeTestingRuleContext,
  type TestingDetector,
  type TestingRuleContext,
} from "./testing-rule-helpers";
import { t001MissingTestCoverage, t001MissingTestCoverageDetector } from "./t001-missing-test-coverage";
import { t002PlaceholderTest, t002PlaceholderTestDetector } from "./t002-placeholder-test";
import { t003EmptyTestFile, t003EmptyTestFileDetector } from "./t003-empty-test-file";
import { t004TestWithoutAssertions, t004TestWithoutAssertionsDetector } from "./t004-test-without-assertions";
import { t005SkippedTest, t005SkippedTestDetector } from "./t005-skipped-test";
import { t006FocusedTest, t006FocusedTestDetector } from "./t006-focused-test";
import { t007SnapshotOnlyTest, t007SnapshotOnlyTestDetector } from "./t007-snapshot-only-test";
import { t008ExcessiveMockingInTestFile, t008ExcessiveMockingInTestFileDetector } from "./t008-excessive-mocking-in-test-file";
import { t009BrittleTimingBasedTest, t009BrittleTimingBasedTestDetector } from "./t009-brittle-timing-based-test";
import { t010MissingErrorPathTest, t010MissingErrorPathTestDetector } from "./t010-missing-error-path-test";
import { t011APIRouteWithoutRouteTest, t011APIRouteWithoutRouteTestDetector } from "./t011-api-route-without-route-test";
import { t012PackageJsonMissingTestScript, t012PackageJsonMissingTestScriptDetector } from "./t012-package-json-missing-test-script";

export {
  createTestingRuleContext,
  isTestingSourcePath,
  normalizeTestingRuleContext,
  type TestingRuleContext,
} from "./testing-rule-helpers";

export { t001MissingTestCoverage, t001MissingTestCoverageDetector } from "./t001-missing-test-coverage";
export { t002PlaceholderTest, t002PlaceholderTestDetector } from "./t002-placeholder-test";
export { t003EmptyTestFile, t003EmptyTestFileDetector } from "./t003-empty-test-file";
export { t004TestWithoutAssertions, t004TestWithoutAssertionsDetector } from "./t004-test-without-assertions";
export { t005SkippedTest, t005SkippedTestDetector } from "./t005-skipped-test";
export { t006FocusedTest, t006FocusedTestDetector } from "./t006-focused-test";
export { t007SnapshotOnlyTest, t007SnapshotOnlyTestDetector } from "./t007-snapshot-only-test";
export { t008ExcessiveMockingInTestFile, t008ExcessiveMockingInTestFileDetector } from "./t008-excessive-mocking-in-test-file";
export { t009BrittleTimingBasedTest, t009BrittleTimingBasedTestDetector } from "./t009-brittle-timing-based-test";
export { t010MissingErrorPathTest, t010MissingErrorPathTestDetector } from "./t010-missing-error-path-test";
export { t011APIRouteWithoutRouteTest, t011APIRouteWithoutRouteTestDetector } from "./t011-api-route-without-route-test";
export { t012PackageJsonMissingTestScript, t012PackageJsonMissingTestScriptDetector } from "./t012-package-json-missing-test-script";

export const testingRules: QualityRule[] = [
  t001MissingTestCoverage,
  t002PlaceholderTest,
  t003EmptyTestFile,
  t004TestWithoutAssertions,
  t005SkippedTest,
  t006FocusedTest,
  t007SnapshotOnlyTest,
  t008ExcessiveMockingInTestFile,
  t009BrittleTimingBasedTest,
  t010MissingErrorPathTest,
  t011APIRouteWithoutRouteTest,
  t012PackageJsonMissingTestScript,
];

const testingDetectors: TestingDetector[] = [
  t001MissingTestCoverageDetector,
  t002PlaceholderTestDetector,
  t003EmptyTestFileDetector,
  t004TestWithoutAssertionsDetector,
  t005SkippedTestDetector,
  t006FocusedTestDetector,
  t007SnapshotOnlyTestDetector,
  t008ExcessiveMockingInTestFileDetector,
  t009BrittleTimingBasedTestDetector,
  t010MissingErrorPathTestDetector,
  t011APIRouteWithoutRouteTestDetector,
  t012PackageJsonMissingTestScriptDetector,
];

export const TESTING_QUALITY_RULES: QualityRule[] = testingRules;

export function getTestingRules(): QualityRule[] {
  return [...testingRules];
}

export function getTestingRuleById(ruleId: string): QualityRule | undefined {
  return testingRules.find((rule) => rule.id === ruleId);
}

export function requireTestingRuleById(ruleId: string): QualityRule {
  const rule = getTestingRuleById(ruleId);

  if (!rule) {
    throw new Error(`Unknown testing rule id: ${ruleId}`);
  }

  return rule;
}

export function hasTestingRule(ruleId: string): boolean {
  return Boolean(getTestingRuleById(ruleId));
}

export function runTestingRules(input: Partial<TestingRuleContext> = {}): Finding[] {
  const context = normalizeTestingRuleContext(input);
  const enabled = new Set(context.enabledRuleIds ?? []);
  const disabled = new Set(context.disabledRuleIds ?? []);

  const findings = testingDetectors.flatMap((detector) => {
    if (disabled.has(detector.id)) return [];
    if (enabled.size > 0 && !enabled.has(detector.id)) return [];
    return detector.detect(context)
      .map((finding) => {
        if (context.includeGenerated && /(^|\/)(__generated__|generated)\//i.test(finding.filePath.replace(/\\/g, "/"))) {
          return finding;
        }

        return applyFindingQualityGate(finding, {
          ruleId: detector.id,
          ruleName: detector.name,
          category: "testing",
          maturity: "stable",
        }).finding;
      })
      .filter((finding): finding is Finding => Boolean(finding));
  });

  return dedupeFindings(findings).filter((finding) => {
    if (disabled.has(finding.ruleId)) return false;
    if (enabled.size > 0 && !enabled.has(finding.ruleId)) return false;
    return true;
  });
}

export function detectTestingFindings(
  input: Partial<TestingRuleContext> = {},
): Finding[] {
  return runTestingRules(input);
}

export type TestingRuleSummary = {
  totalRules: number;
  enabledRules: number;
  disabledRules: number;
  findingsProduced: number;
  criticalFindings: number;
  warningFindings: number;
  infoFindings: number;
};

export function getTestingRuleSummary(input: {
  rules?: QualityRule[];
  findings?: Finding[];
} = {}): TestingRuleSummary {
  const rules = input.rules ?? testingRules;
  const findings = input.findings ?? [];

  return {
    totalRules: rules.length,
    enabledRules: rules.length,
    disabledRules: 0,
    findingsProduced: findings.length,
    criticalFindings: findings.filter((finding) => finding.severity === "critical").length,
    warningFindings: findings.filter((finding) => finding.severity === "warning").length,
    infoFindings: findings.filter((finding) => finding.severity === "info").length,
  };
}

export function assertTestingRulesAreValid(
  rules: QualityRule[] = testingRules,
): void {
  const seenIds = new Set<string>();

  for (const rule of rules) {
    if (!rule.id.trim()) {
      throw new Error("Testing rule is missing an id.");
    }

    if (seenIds.has(rule.id)) {
      throw new Error(`Duplicate testing rule id: ${rule.id}`);
    }

    seenIds.add(rule.id);

    if (!/^T\d{3}$/.test(rule.id)) {
      throw new Error(`Testing rule ${rule.id} must follow the T-001 id pattern.`);
    }

    if (rule.category !== "testing") {
      throw new Error(
        `Testing rule ${rule.id} must use category "testing", got "${rule.category}".`,
      );
    }

    if (!rule.name.trim()) {
      throw new Error(`Testing rule ${rule.id} is missing a name.`);
    }

    if (typeof rule.detect !== "function") {
      throw new Error(`Testing rule ${rule.id} is missing detect().`);
    }

    if (typeof rule.requiresAst !== "boolean") {
      throw new Error(`Testing rule ${rule.id} requiresAst must be boolean.`);
    }

    if (typeof rule.supportsSingleFile !== "boolean") {
      throw new Error(
        `Testing rule ${rule.id} supportsSingleFile must be boolean.`,
      );
    }

    if (typeof rule.supportsCrossFile !== "boolean") {
      throw new Error(
        `Testing rule ${rule.id} supportsCrossFile must be boolean.`,
      );
    }

    if (!rule.docs.whyItMatters.trim()) {
      throw new Error(`Testing rule ${rule.id} is missing docs.whyItMatters.`);
    }

    if (!rule.docs.goodPattern.trim()) {
      throw new Error(`Testing rule ${rule.id} is missing docs.goodPattern.`);
    }

    if (!rule.docs.badPattern.trim()) {
      throw new Error(`Testing rule ${rule.id} is missing docs.badPattern.`);
    }
  }
}

// assertTestingRulesAreValid(testingRules); // disabled: no top-level validation during import
