import {
  createVisibleFindingOrShadowFinding,
  evaluateDetection,
  type DetectionCalibration,
  type DetectionSignal,
} from "../shared/detection-pipeline";
import {
  activeFiles,
  countMatches,
  isReactRenderSurface,
  pathOf,
  sourceOf,
  type PerformanceDetector,
} from "./performance-rule-helpers";
const RULE_SCORE_18 = 18;
const RULE_SCORE_22 = 22;
const RULE_SCORE_24 = 24;
const RULE_SCORE_28 = 28;
const RULE_SCORE_30 = 30;
const RULE_SCORE_34 = 34;
const RULE_SCORE_42 = 42;
const RULE_SCORE_48 = 48;
const RULE_SCORE_56 = 56;
const RULE_SCORE_62 = 62;
const RULE_SCORE_86 = 86;

const PERFORMANCE_TEXT = "performance";

const DATE_INTL_RE = /\b(?:new\s+Date\s*\(|new\s+Intl\.\w+\s*\(|Intl\.\w+\s*\()/g;
const LIST_RENDER_RE = /\.(map|flatMap)\s*\([\s\S]{0,900}\b(?:new\s+Date|Intl\.)/;
const FORMAT_RE = /\b(format|formatToParts|toLocaleString|toLocaleDateString|toLocaleTimeString)\s*\(/;
const MEMO_OR_HELPER_RE = /\b(useMemo|formatDate|formatCurrency|dateFormatter|intlFormatter|formatter\s*=|const\s+\w*Formatter\s*=)\b/;
const EVENT_OR_LOADER_RE = /\b(onClick|onSubmit|handle[A-Z]\w*|loader|GET|POST|async\s+function\s+\w+Loader)\b[\s\S]{0,500}\b(?:new\s+Date|Intl\.)/;
const TEST_STORY_DEMO_RE = /(\.test|\.spec|\.stories)\.(ts|tsx|js|jsx)$|(^|\/)(tests?|stories|demo|examples?|fixtures|__generated__|generated)\//i;

export const p010Calibration: DetectionCalibration = {
  warningThreshold: RULE_SCORE_86,
  infoThreshold: RULE_SCORE_62,
  shadowThreshold: RULE_SCORE_42,
  positiveSignalWeights: {
    render_allocation: RULE_SCORE_24,
    list_render_allocation: RULE_SCORE_30,
    repeated_allocation: RULE_SCORE_22,
    formatting_per_item: RULE_SCORE_18,
    no_memo_or_helper: RULE_SCORE_18,
  },
  negativeSignalWeights: {
    memo_or_helper_extraction: RULE_SCORE_48,
    one_off_timestamp: RULE_SCORE_34,
    server_or_loader_formatting: RULE_SCORE_28,
    test_story_demo_generated: RULE_SCORE_56,
  },
  maxVisiblePerFile: 2,
};

export const p010RepeatedDateOrIntlAllocationInRender: PerformanceDetector = {
  id: "P-010",
  name: "Repeated Date or Intl allocation in render",
  detect(context) {
    return activeFiles(context).flatMap((file) => {
      const source = sourceOf(file);
      const filePath = pathOf(file);
      const allocationCount = countMatches(source, DATE_INTL_RE);

      if (!isReactRenderSurface(file, source) || allocationCount === 0) return [];
      if (allocationCount < 2 && !LIST_RENDER_RE.test(source)) return [];

      const evaluation = evaluateDetection({
        positiveSignals: collectPositiveSignals(source, allocationCount),
        negativeSignals: collectNegativeSignals(filePath, source, allocationCount),
        calibration: p010Calibration,
        strongContext: LIST_RENDER_RE.test(source) && !MEMO_OR_HELPER_RE.test(source),
        baseScore: 8,
      });
      const finding = createVisibleFindingOrShadowFinding({
        evaluation,
        ruleId: "P-010",
        ruleName: "Repeated Date or Intl allocation in render",
        category: PERFORMANCE_TEXT,
        severity: "info",
        impact: "low",
        scope: "component",
        confidence: "possible",
        maturity: "heuristic",
        filePath,
        startLine: lineOf(source, "Intl") || lineOf(source, "Date"),
        startColumn: 1,
        title: "Date or Intl allocation repeats during render",
        problem:
          "This render path repeatedly creates Date or Intl formatting objects, especially in a list or repeated formatting path.",
        evidence: [
          `Date/Intl allocation signals: ${allocationCount}.`,
          LIST_RENDER_RE.test(source) ? "Allocation appears inside mapped/list rendering." : "Allocation appears during render.",
        ],
        whyItMatters:
          "Repeated Date/Intl allocation during render can add avoidable CPU cost in large lists or frequently updating components.",
        recommendation:
          "Move stable formatters to a helper/module scope or memoize render-specific formatting when it depends on props.",
        impactAreas: [PERFORMANCE_TEXT, "user-experience", "maintainability"],
        dedupeKey: `P-010:${filePath}`,
        relatedFiles: [],
        tags: [PERFORMANCE_TEXT, "render", "date-intl"],
        riskSource: "rule-threshold",
        riskReasons: [
          "Repeated Date/Intl allocation is a component-level performance concern whose impact depends on render frequency and list size.",
        ],
      });

      return finding ? [finding] : [];
    });
  },
};

function collectPositiveSignals(source: string, allocationCount: number): DetectionSignal[] {
  const signals: DetectionSignal[] = [
    { id: "render_allocation", evidence: "Date/Intl allocation appears in a render-capable file." },
  ];

  if (LIST_RENDER_RE.test(source)) {
    signals.push({ id: "list_render_allocation", evidence: "Date/Intl allocation appears inside mapped/list rendering." });
  }
  if (allocationCount >= 2) {
    signals.push({ id: "repeated_allocation", evidence: `Date/Intl allocation appears ${allocationCount} time(s).` });
  }
  if (FORMAT_RE.test(source)) {
    signals.push({ id: "formatting_per_item", evidence: "Formatting method is called near render allocation." });
  }
  if (!MEMO_OR_HELPER_RE.test(source)) {
    signals.push({ id: "no_memo_or_helper", evidence: "No memoized formatter/helper extraction signal was found." });
  }

  return signals;
}

function collectNegativeSignals(filePath: string, source: string, allocationCount: number): DetectionSignal[] {
  const signals: DetectionSignal[] = [];
  const normalizedPath = filePath.replace(/\\/g, "/");

  if (MEMO_OR_HELPER_RE.test(source)) {
    signals.push({ id: "memo_or_helper_extraction", evidence: "useMemo or formatter/helper extraction is present." });
  }
  if (allocationCount === 1 && !LIST_RENDER_RE.test(source)) {
    signals.push({ id: "one_off_timestamp", evidence: "Only one Date/Intl allocation was found outside a list." });
  }
  if (EVENT_OR_LOADER_RE.test(source) && !LIST_RENDER_RE.test(source)) {
    signals.push({ id: "server_or_loader_formatting", evidence: "Allocation appears in event/loader/server-style code rather than a repeated render path." });
  }
  if (TEST_STORY_DEMO_RE.test(normalizedPath)) {
    signals.push({ id: "test_story_demo_generated", evidence: "Test/story/demo/generated files are downgraded." });
  }

  return signals;
}

function lineOf(source: string, token: string): number {
  const index = source.indexOf(token);
  return index < 0 ? 1 : source.slice(0, index).split(/\r?\n/).length;
}
