import type { QualityRule } from "../core/rule.types";
import {
  createVisibleFindingOrShadowFinding,
  evaluateDetection,
  type DetectionCalibration,
  type DetectionSignal,
} from "../shared/detection-pipeline";
import {
  countMatches,
  defineTestingRule,
  findLocation,
  pathOf,
  sourceOf,
  testFiles,
  type TestingDetector,
} from "./testing-rule-helpers";

const RULE_SCORE_18 = 18;
const RULE_SCORE_24 = 24;
const RULE_SCORE_26 = 26;
const RULE_SCORE_28 = 28;
const RULE_SCORE_30 = 30;
const RULE_SCORE_34 = 34;
const RULE_SCORE_42 = 42;
const RULE_SCORE_62 = 62;
const RULE_SCORE_86 = 86;

const MOCK_RE = /\b(?:vi|jest)\.mock\s*\(\s*["']([^"']+)["']/g;
const MOCKED_FN_RE = /\b(?:vi|jest)\.(?:fn|spyOn)\s*\(/g;
const EXTERNAL_BOUNDARY_RE = /\/?(db|database|prisma|supabase|redis|email|mail|payment|stripe|queue|logger|analytics|network|fetch|http|client)s?\b/i;
const CONTRACT_ASSERTION_RE = /\b(expect|assert|request|supertest|toHaveBeenCalledWith|toEqual|toMatchObject|status)\b/i;
const FIXTURE_BUILDER_RE = /\b(factory|builder|fixture|make[A-Z]|create[A-Z].*Fixture)\b/;

export const t008Calibration: DetectionCalibration = {
  warningThreshold: RULE_SCORE_86,
  infoThreshold: RULE_SCORE_62,
  shadowThreshold: RULE_SCORE_42,
  positiveSignalWeights: {
    many_module_mocks: RULE_SCORE_26,
    many_function_mocks: RULE_SCORE_18,
    same_subject_mocked: RULE_SCORE_30,
    core_behavior_replaced: RULE_SCORE_24,
    weak_contract_assertion: RULE_SCORE_18,
  },
  negativeSignalWeights: {
    external_boundary_mocks: RULE_SCORE_34,
    contract_assertions_present: RULE_SCORE_28,
    fixture_builder_pattern: RULE_SCORE_24,
    normal_mock_count: RULE_SCORE_26,
  },
  maxVisiblePerFile: 2,
};

export const t008ExcessiveMockingInTestFileDetector: TestingDetector = {
  id: "T-008",
  name: "Excessive mocking in test file",
  detect(context) {
    return testFiles(context).flatMap((file) => {
      const source = sourceOf(file);
      const filePath = pathOf(file);
      const mockedModules = collectMockedModules(source);
      const moduleMockCount = mockedModules.length;
      const functionMockCount = countMatches(source, MOCKED_FN_RE);

      if (moduleMockCount + functionMockCount < 3) return [];

      const evaluation = evaluateDetection({
        positiveSignals: collectPositiveSignals(source, filePath, mockedModules, functionMockCount),
        negativeSignals: collectNegativeSignals(source, mockedModules, functionMockCount),
        calibration: t008Calibration,
        strongContext: moduleMockCount >= 4 || mocksSubjectUnderTest(filePath, mockedModules),
        baseScore: 8,
      });
      const location = findLocation(source, "mock");
      const finding = createVisibleFindingOrShadowFinding({
        evaluation,
        ruleId: "T-008",
        ruleName: "Excessive mocking in test file",
        category: "testing",
        severity: "info",
        impact: "low",
        scope: "project",
        confidence: "possible",
        maturity: "heuristic",
        filePath,
        startLine: location.line,
        startColumn: location.column,
        title: "Mocks may hide the behavior under test",
        problem:
          "This test file uses enough mocks that the behavior it claims to verify may be replaced rather than exercised.",
        evidence: [
          `Module mocks detected: ${moduleMockCount}.`,
          `Function mocks/spies detected: ${functionMockCount}.`,
          `Mocked modules: ${mockedModules.slice(0, 8).join(", ") || "none"}.`,
        ],
        whyItMatters:
          "Over-mocked tests can pass even when the real integration between collaborators is broken.",
        recommendation:
          "Keep mocks at true external boundaries and add a contract, integration, or public-behavior assertion that exercises the subject under test.",
        impactAreas: ["testability", "reliability", "maintainability"],
        dedupeKey: `T-008:${filePath}`,
        relatedFiles: [],
        tags: ["testing", "mocking", "contract"],
        riskSource: "rule-threshold",
        riskReasons: [
          "Excessive mocking can weaken test confidence, but it is not direct evidence of production failure.",
        ],
      });

      return finding ? [finding] : [];
    });
  },
};

export const t008ExcessiveMockingInTestFile: QualityRule = defineTestingRule(t008ExcessiveMockingInTestFileDetector);

function collectPositiveSignals(
  source: string,
  filePath: string,
  mockedModules: string[],
  functionMockCount: number,
): DetectionSignal[] {
  const signals: DetectionSignal[] = [];

  if (mockedModules.length >= 4) {
    signals.push({ id: "many_module_mocks", evidence: `File mocks ${mockedModules.length} module(s).` });
  }
  if (functionMockCount >= 4) {
    signals.push({ id: "many_function_mocks", evidence: `File creates ${functionMockCount} mock function/spies.` });
  }
  if (mocksSubjectUnderTest(filePath, mockedModules)) {
    signals.push({ id: "same_subject_mocked", evidence: "The test appears to mock the same subject it is named after." });
  }
  if (/\bmock(?:Resolved|Rejected|Return)Value\b|\bmockImplementation\b/.test(source) && mockedModules.length >= 2) {
    signals.push({ id: "core_behavior_replaced", evidence: "Mocks replace behavior with canned implementation or return values." });
  }
  if (!CONTRACT_ASSERTION_RE.test(source) || /\bexpect\s*\(\s*true\s*\)\s*\.\s*toBe\s*\(\s*true\s*\)/.test(source)) {
    signals.push({ id: "weak_contract_assertion", evidence: "No strong contract/public-behavior assertion was detected." });
  }

  return signals.length > 0 ? signals : [{ id: "many_module_mocks", evidence: "Mock count crossed the review threshold." }];
}

function collectNegativeSignals(source: string, mockedModules: string[], functionMockCount: number): DetectionSignal[] {
  const signals: DetectionSignal[] = [];

  if (mockedModules.length > 0 && mockedModules.every((moduleName) => EXTERNAL_BOUNDARY_RE.test(moduleName))) {
    signals.push({ id: "external_boundary_mocks", evidence: "Mocks target external boundaries such as data, network, email, or payment adapters." });
  }
  if (CONTRACT_ASSERTION_RE.test(source) && !/\bexpect\s*\(\s*true\s*\)\s*\.\s*toBe\s*\(\s*true\s*\)/.test(source)) {
    signals.push({ id: "contract_assertions_present", evidence: "Contract or public-behavior assertions are present." });
  }
  if (FIXTURE_BUILDER_RE.test(source)) {
    signals.push({ id: "fixture_builder_pattern", evidence: "Fixture builder/test-double pattern is present." });
  }
  if (mockedModules.length <= 3 && functionMockCount <= 2) {
    signals.push({ id: "normal_mock_count", evidence: "Mock count is within a normal unit-test range." });
  }

  return signals;
}

function collectMockedModules(source: string): string[] {
  return [...source.matchAll(MOCK_RE)].map((match) => match[1] ?? "").filter(Boolean);
}

function mocksSubjectUnderTest(filePath: string, mockedModules: string[]): boolean {
  const normalized = filePath.replace(/\\/g, "/").toLowerCase();
  const subject = normalized
    .split("/")
    .pop()
    ?.replace(/\.(test|spec)\.(ts|tsx|js|jsx)$/i, "")
    .replace(/-test$/, "");

  if (!subject) return false;
  return mockedModules.some((moduleName) => moduleName.toLowerCase().includes(subject));
}
