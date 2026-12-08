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

const RULE_SCORE_16 = 16;
const RULE_SCORE_18 = 18;
const RULE_SCORE_20 = 20;
const RULE_SCORE_22 = 22;
const RULE_SCORE_24 = 24;
const RULE_SCORE_28 = 28;
const RULE_SCORE_38 = 38;
const RULE_SCORE_56 = 56;
const RULE_SCORE_58 = 58;
const RULE_SCORE_70 = 70;
const RULE_SCORE_90 = 90;

const SNAPSHOT_RE = /\btoMatch(?:Inline)?Snapshot\s*\(/g;
const NON_SNAPSHOT_ASSERTION_RE =
  /\bexpect\s*\([\s\S]*?\)\s*\.\s*(?!toMatchSnapshot|toMatchInlineSnapshot)\w+\s*\(/;
const BEHAVIOR_TEST_RE =
  /\b(userEvent|fireEvent|click|type|submit|findBy|getBy|waitFor|toHaveTextContent|toBeInTheDocument|toHaveAttribute|toHaveValue|toThrow|rejects)\b/i;
const GENERATED_SNAPSHOT_RE = /(^|\/)(__snapshots__|snapshots|visual-regression|generated|__generated__)\//i;
const PRESENTATIONAL_RE = /\b(Card|Badge|Icon|Logo|Avatar|Skeleton|Divider|Spacer)\b/;

export const t007Calibration: DetectionCalibration = {
  warningThreshold: RULE_SCORE_90,
  infoThreshold: RULE_SCORE_58,
  shadowThreshold: RULE_SCORE_38,
  positiveSignalWeights: {
    snapshot_assertion_present: RULE_SCORE_24,
    snapshot_dominates_file: RULE_SCORE_22,
    no_behavior_assertion: RULE_SCORE_28,
    repeated_snapshot_cases: RULE_SCORE_18,
    important_component_or_route: RULE_SCORE_16,
  },
  negativeSignalWeights: {
    behavior_assertion_present: RULE_SCORE_70,
    generated_snapshot_context: RULE_SCORE_56,
    stable_presentational_component: RULE_SCORE_18,
    small_single_snapshot: 8,
  },
  maxVisiblePerFile: 2,
};

export const t007SnapshotOnlyTestDetector: TestingDetector = {
  id: "T-007",
  name: "Snapshot only test",
  detect(context) {
    return testFiles(context).flatMap((file) => {
      const source = sourceOf(file);
      const filePath = pathOf(file);
      const snapshotCount = countMatches(source, SNAPSHOT_RE);

      if (snapshotCount === 0) return [];
      if (NON_SNAPSHOT_ASSERTION_RE.test(source) || BEHAVIOR_TEST_RE.test(source)) return [];

      const evaluation = evaluateDetection({
        positiveSignals: collectPositiveSignals(source, filePath, snapshotCount),
        negativeSignals: collectNegativeSignals(source, filePath, snapshotCount),
        calibration: t007Calibration,
        strongContext: snapshotCount >= 3 || /\/(components|pages|app|routes)\//i.test(filePath),
        baseScore: 6,
      });
      const location = findLocation(source, "toMatch");
      const finding = createVisibleFindingOrShadowFinding({
        evaluation,
        ruleId: "T-007",
        ruleName: "Snapshot only test",
        category: "testing",
        severity: "warning",
        confidence: "possible",
        maturity: "heuristic",
        filePath,
        startLine: location.line,
        startColumn: location.column,
        title: "Snapshot-only test lacks behavior checks",
        problem:
          "This test relies on snapshots without a separate behavior, state, interaction, error, loading, or empty-state assertion.",
        evidence: [
          `Snapshot assertions detected: ${snapshotCount}.`,
          "No non-snapshot behavior assertion was detected.",
        ],
        whyItMatters:
          "Snapshot-only suites can approve accidental output changes without proving the behavior users or callers depend on.",
        recommendation:
          "Keep snapshots only when useful, but add explicit behavior assertions for important states, interactions, routes, or component outcomes.",
        impactAreas: ["testability", "reliability", "developer-experience"],
        dedupeKey: `T-007:${filePath}`,
        relatedFiles: [],
        tags: ["testing", "snapshot", "behavior"],
      });

      return finding ? [finding] : [];
    });
  },
};

export const t007SnapshotOnlyTest: QualityRule = defineTestingRule(t007SnapshotOnlyTestDetector);

function collectPositiveSignals(source: string, filePath: string, snapshotCount: number): DetectionSignal[] {
  const signals: DetectionSignal[] = [
    { id: "snapshot_assertion_present", evidence: "Snapshot assertion is present." },
    { id: "no_behavior_assertion", evidence: "No behavior assertion was found alongside the snapshot." },
  ];

  if (snapshotCount >= 2) {
    signals.push({ id: "snapshot_dominates_file", evidence: `File contains ${snapshotCount} snapshot assertion(s).` });
  }
  if (snapshotCount >= 3) {
    signals.push({ id: "repeated_snapshot_cases", evidence: "Snapshot-only pattern repeats in the file." });
  }
  if (/\/(components|pages|app|routes)\//i.test(filePath) || /\b(route|page|form|checkout|dashboard)\b/i.test(source)) {
    signals.push({ id: "important_component_or_route", evidence: "The tested unit appears UI/page/route-facing." });
  }

  return signals;
}

function collectNegativeSignals(source: string, filePath: string, snapshotCount: number): DetectionSignal[] {
  const signals: DetectionSignal[] = [];
  const normalizedPath = filePath.replace(/\\/g, "/");

  if (NON_SNAPSHOT_ASSERTION_RE.test(source) || BEHAVIOR_TEST_RE.test(source)) {
    signals.push({ id: "behavior_assertion_present", evidence: "Behavior assertion is present." });
  }
  if (GENERATED_SNAPSHOT_RE.test(normalizedPath)) {
    signals.push({ id: "generated_snapshot_context", evidence: "Generated or visual-regression snapshot context is downgraded." });
  }
  if (snapshotCount === 1 && PRESENTATIONAL_RE.test(source)) {
    signals.push({ id: "stable_presentational_component", evidence: "Single snapshot targets a stable presentational component." });
  }
  if (snapshotCount === 1 && source.split(/\r?\n/).length < RULE_SCORE_20) {
    signals.push({ id: "small_single_snapshot", evidence: "Only one small snapshot test was found." });
  }

  return signals;
}
