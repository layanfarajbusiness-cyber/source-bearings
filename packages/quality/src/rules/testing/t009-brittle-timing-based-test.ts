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
const RULE_SCORE_22 = 22;
const RULE_SCORE_24 = 24;
const RULE_SCORE_30 = 30;
const RULE_SCORE_34 = 34;
const RULE_SCORE_36 = 36;
const RULE_SCORE_40 = 40;
const RULE_SCORE_60 = 60;
const RULE_SCORE_86 = 86;

const ARBITRARY_WAIT_RE = /\bsetTimeout\s*\(|\bsetInterval\s*\(|\bwaitForTimeout\s*\(|\bnew Promise\s*\([^)]*setTimeout/i;
const SLEEP_HELPER_RE = /\b(?:sleep|delay|wait)\s*\(\s*\d{2,}/i;
const UNAWAITED_ASYNC_RE = /(^|[^\w])(?:userEvent\.\w+|fireEvent\.\w+|waitFor\s*\(|screen\.findBy\w+\s*\()/g;
const PROPER_AWAIT_RE = /\bawait\s+(?:userEvent\.|fireEvent\.|waitFor\s*\(|screen\.findBy|[^;\n]*(?:resolves|rejects))/i;
const FAKE_TIMER_RE = /\b(?:vi|jest)\.(?:useFakeTimers|advanceTimersByTime|runAllTimers|runOnlyPendingTimers)\s*\(/i;
const POLLING_WITH_ASSERTION_RE = /\bwaitFor\s*\([\s\S]{0,240}\bexpect\s*\(/i;

export const t009Calibration: DetectionCalibration = {
  warningThreshold: RULE_SCORE_86,
  infoThreshold: RULE_SCORE_60,
  shadowThreshold: RULE_SCORE_40,
  positiveSignalWeights: {
    arbitrary_wait: RULE_SCORE_34,
    sleep_helper: RULE_SCORE_22,
    repeated_timing_waits: RULE_SCORE_22,
    unawaited_async_interaction: RULE_SCORE_24,
    assertion_after_delay: RULE_SCORE_18,
  },
  negativeSignalWeights: {
    fake_timers_controlled: RULE_SCORE_36,
    proper_await_pattern: RULE_SCORE_34,
    polling_with_assertion: RULE_SCORE_30,
  },
  maxVisiblePerFile: 2,
};

export const t009BrittleTimingBasedTestDetector: TestingDetector = {
  id: "T-009",
  name: "Brittle timing based test",
  detect(context) {
    return testFiles(context).flatMap((file) => {
      const source = sourceOf(file);
      const filePath = pathOf(file);
      const timingSignalCount =
        countMatches(source, /\bsetTimeout\s*\(|\bsetInterval\s*\(|\bwaitForTimeout\s*\(/g) +
        countMatches(source, /\b(?:sleep|delay|wait)\s*\(\s*\d{2,}/g);

      if (!ARBITRARY_WAIT_RE.test(source) && !SLEEP_HELPER_RE.test(source) && !hasUnawaitedAsync(source)) return [];

      const evaluation = evaluateDetection({
        positiveSignals: collectPositiveSignals(source, timingSignalCount),
        negativeSignals: collectNegativeSignals(source),
        calibration: t009Calibration,
        strongContext: timingSignalCount >= 2 || hasUnawaitedAsync(source),
        baseScore: 8,
      });
      const location = findLocation(source, "setTimeout");
      const finding = createVisibleFindingOrShadowFinding({
        evaluation,
        ruleId: "T-009",
        ruleName: "Brittle timing based test",
        category: "testing",
        severity: "warning",
        confidence: "possible",
        maturity: "heuristic",
        filePath,
        startLine: location.line,
        startColumn: location.column,
        title: "Timing-based test may be flaky",
        problem:
          "This test appears to wait on time instead of waiting for an observable outcome, controlled timer advance, or awaited async assertion.",
        evidence: [
          `Timing wait signals detected: ${timingSignalCount}.`,
          hasUnawaitedAsync(source) ? "Potential unawaited async interaction/assertion was detected." : "Arbitrary timing wait was detected.",
        ],
        whyItMatters:
          "Timing-based tests can pass or fail depending on machine speed, scheduler timing, or unrelated async work.",
        recommendation:
          "Wait for an observable outcome with await/findBy/waitFor, or use fake timers with explicit timer advancement and assertions.",
        impactAreas: ["testability", "reliability", "developer-experience"],
        dedupeKey: `T-009:${filePath}`,
        relatedFiles: [],
        tags: ["testing", "flaky-test", "async"],
      });

      return finding ? [finding] : [];
    });
  },
};

export const t009BrittleTimingBasedTest: QualityRule = defineTestingRule(t009BrittleTimingBasedTestDetector);

function collectPositiveSignals(source: string, timingSignalCount: number): DetectionSignal[] {
  const signals: DetectionSignal[] = [];

  if (ARBITRARY_WAIT_RE.test(source)) {
    signals.push({ id: "arbitrary_wait", evidence: "Test uses setTimeout/setInterval/waitForTimeout style waiting." });
  }
  if (SLEEP_HELPER_RE.test(source)) {
    signals.push({ id: "sleep_helper", evidence: "Test uses a sleep/delay helper with a fixed duration." });
  }
  if (timingSignalCount >= 2) {
    signals.push({ id: "repeated_timing_waits", evidence: `File has ${timingSignalCount} timing wait signal(s).` });
  }
  if (hasUnawaitedAsync(source)) {
    signals.push({ id: "unawaited_async_interaction", evidence: "Async test helper appears without await." });
  }
  if (/\bsetTimeout[\s\S]{0,220}\bexpect\s*\(/i.test(source)) {
    signals.push({ id: "assertion_after_delay", evidence: "Assertion appears inside or after a timer delay." });
  }

  return signals;
}

function collectNegativeSignals(source: string): DetectionSignal[] {
  const signals: DetectionSignal[] = [];

  if (FAKE_TIMER_RE.test(source)) {
    signals.push({ id: "fake_timers_controlled", evidence: "Fake timers are used to control time explicitly." });
  }
  if (PROPER_AWAIT_RE.test(source)) {
    signals.push({ id: "proper_await_pattern", evidence: "Async helper or assertion is awaited." });
  }
  if (POLLING_WITH_ASSERTION_RE.test(source)) {
    signals.push({ id: "polling_with_assertion", evidence: "waitFor wraps an assertion rather than an arbitrary sleep." });
  }

  return signals;
}

function hasUnawaitedAsync(source: string): boolean {
  const stripped = source.replace(/\bawait\s+(?:userEvent\.|fireEvent\.|waitFor\s*\(|screen\.findBy)/g, "awaitedAsync(");
  return UNAWAITED_ASYNC_RE.test(stripped);
}
