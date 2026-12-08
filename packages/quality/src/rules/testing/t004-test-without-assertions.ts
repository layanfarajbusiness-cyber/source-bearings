import type { QualityRule } from "../core/rule.types";
import {
  createVisibleFindingOrShadowFinding,
  evaluateDetection,
  type DetectionCalibration,
  type DetectionSignal,
} from "../shared/detection-pipeline";
import {
  defineTestingRule,
  findLocation,
  hasAssertion,
  pathOf,
  sourceOf,
  testFiles,
  type TestingDetector,
} from "./testing-rule-helpers";
const RULE_SCORE_20 = 20;
const RULE_SCORE_22 = 22;
const RULE_SCORE_34 = 34;
const RULE_SCORE_40 = 40;
const RULE_SCORE_50 = 50;
const RULE_SCORE_56 = 56;
const RULE_SCORE_60 = 60;
const RULE_SCORE_70 = 70;
const RULE_SCORE_84 = 84;

const T004_TEST_WITHOUT_18_THRESHOLD = 18;

const ASSERTION_HELPER_RE =
  /\b(expect|assert|should|screen\.findBy|screen\.getBy|findBy|getBy|waitFor|toThrow|rejects|resolves|throws|supertest|request\()[\s\S]{0,180}\b(toBe|toEqual|toContain|toThrow|toHave|status|expect)/i;
const TEST_CASE_RE = /\b(?:test|it)\s*(?:\.\s*(?:skip|todo|only|each))?\s*\(/g;
const SKIP_TODO_RE = /\b(?:test|it|describe)\s*\.\s*(?:skip|todo)\s*\(/g;
const RENDER_ONLY_RE = /\brender\s*\([^)]*\)\s*;?\s*$/im;
const SETUP_HELPER_RE = /(^|\/)(setup|helper|helpers|fixture|fixtures|test-utils?)\.(ts|tsx|js|jsx)$/i;

export const t004Calibration: DetectionCalibration = {
  warningThreshold: RULE_SCORE_84,
  infoThreshold: RULE_SCORE_60,
  shadowThreshold: RULE_SCORE_40,
  positiveSignalWeights: {
    test_case_present: RULE_SCORE_20,
    no_assertion_found: RULE_SCORE_34,
    behavior_executed_without_check: T004_TEST_WITHOUT_18_THRESHOLD,
    function_called_without_check: T004_TEST_WITHOUT_18_THRESHOLD,
    render_without_check: T004_TEST_WITHOUT_18_THRESHOLD,
    skipped_or_todo_only: RULE_SCORE_22,
  },
  negativeSignalWeights: {
    assertion_helper_present: RULE_SCORE_70,
    rejection_or_throw_assertion: RULE_SCORE_70,
    async_dom_assertion: RULE_SCORE_56,
    setup_helper_file: RULE_SCORE_50,
  },
  maxVisiblePerFile: 3,
};

export const t004TestWithoutAssertionsDetector: TestingDetector = {
  id: "T-004",
  name: "Test without assertions",
  detect(context) {
    return testFiles(context).flatMap((file) => {
      const source = sourceOf(file);
      const filePath = pathOf(file);
      const testCount = countMatches(source, TEST_CASE_RE);

      if (testCount === 0) return [];
      if (hasAssertion(source) || ASSERTION_HELPER_RE.test(source)) return [];

      const evaluation = evaluateDetection({
        positiveSignals: collectPositiveSignals(source, testCount),
        negativeSignals: collectNegativeSignals(source, filePath),
        calibration: t004Calibration,
        strongContext: testCount >= 2 || /\b(render|parse|create|submit|click|fireEvent|userEvent)\b/.test(source),
        baseScore: 8,
      });
      const location = findLocation(source, "test");
      const finding = createVisibleFindingOrShadowFinding({
        evaluation,
        ruleId: "T-004",
        ruleName: "Test without assertions",
        category: "testing",
        severity: "info",
        impact: "low",
        scope: "project",
        confidence: "likely",
        maturity: "heuristic",
        filePath,
        startLine: location.line,
        startColumn: location.column,
        title: "Test runs code without verifying behavior",
        problem:
          "This test appears to execute code but does not check an expected result, state, thrown error, rejected promise, or rendered output.",
        evidence: [
          `Test cases detected: ${testCount}.`,
          "No assertion or framework assertion helper was detected.",
        ],
        whyItMatters:
          "Assertion-free tests can pass while the behavior they exercise is broken, creating false confidence in the test suite.",
        recommendation:
          "Assert the observable behavior the test is meant to protect, such as a return value, thrown error, rendered state, request result, or async outcome.",
        impactAreas: ["testability", "reliability", "developer-experience"],
        dedupeKey: `T-004:${filePath}`,
        relatedFiles: [],
        tags: ["testing", "assertions", "low-noise"],
        riskSource: "rule-threshold",
        riskReasons: [
          "Assertion-free tests reduce suite trust but do not prove production behavior is broken.",
        ],
      });

      return finding ? [finding] : [];
    });
  },
};

export const t004TestWithoutAssertions: QualityRule = defineTestingRule(t004TestWithoutAssertionsDetector);

function collectPositiveSignals(source: string, testCount: number): DetectionSignal[] {
  const signals: DetectionSignal[] = [
    { id: "test_case_present", evidence: `File contains ${testCount} test case(s).` },
    { id: "no_assertion_found", evidence: "No explicit assertion was found in the test file." },
  ];

  if (/\b\w+\s*\([^)]*\)\s*;/.test(source)) {
    signals.push({ id: "behavior_executed_without_check", evidence: "The test body appears to execute behavior without checking the outcome." });
    signals.push({ id: "function_called_without_check", evidence: "A function call appears without a checked result." });
  }
  if (RENDER_ONLY_RE.test(source) || /\brender\s*\(/.test(source)) {
    signals.push({ id: "render_without_check", evidence: "The test renders UI without a meaningful assertion." });
  }
  if (countMatches(source, SKIP_TODO_RE) >= testCount) {
    signals.push({ id: "skipped_or_todo_only", evidence: "The file appears to contain only skipped or todo tests." });
  }

  return signals;
}

function collectNegativeSignals(source: string, filePath: string): DetectionSignal[] {
  const signals: DetectionSignal[] = [];

  if (SETUP_HELPER_RE.test(filePath.replace(/\\/g, "/"))) {
    signals.push({ id: "setup_helper_file", evidence: "Setup/helper test files are not behavior tests." });
  }
  if (/\b(rejects|resolves)\s*\.\s*toThrow|\btoThrow\s*\(|\bassert\.throws\b/i.test(source)) {
    signals.push({ id: "rejection_or_throw_assertion", evidence: "Throw/rejection assertion pattern is present." });
  }
  if (/\b(await\s+)?(screen\.)?(findBy|getBy|waitFor)\b/i.test(source)) {
    signals.push({ id: "async_dom_assertion", evidence: "DOM/async testing helper suggests meaningful assertion behavior." });
  }
  if (ASSERTION_HELPER_RE.test(source)) {
    signals.push({ id: "assertion_helper_present", evidence: "Framework assertion helper is present." });
  }

  return signals;
}

function countMatches(source: string, regex: RegExp): number {
  return [...source.matchAll(new RegExp(regex.source, regex.flags.includes("g") ? regex.flags : `${regex.flags}g`))].length;
}
