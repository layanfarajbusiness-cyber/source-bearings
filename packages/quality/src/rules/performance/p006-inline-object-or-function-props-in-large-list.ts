import {
  createVisibleFindingOrShadowFinding,
  evaluateDetection,
  type DetectionCalibration,
  type DetectionSignal,
} from "../shared/detection-pipeline";
import {
  activeFiles,
  isReactRenderSurface,
  pathOf,
  sourceOf,
  type PerformanceDetector,
} from "./performance-rule-helpers";
const RULE_SCORE_26 = 26;
const RULE_SCORE_28 = 28;
const RULE_SCORE_34 = 34;
const RULE_SCORE_42 = 42;
const RULE_SCORE_44 = 44;
const RULE_SCORE_56 = 56;
const RULE_SCORE_62 = 62;
const RULE_SCORE_86 = 86;

const P006_INLINE_OBJECT_18_THRESHOLD = 18;
const PERFORMANCE_TEXT = "performance";

const MAP_RENDER_RE = /\.(map|flatMap)\s*\(\s*(?:\([^)]*\)|\w+)\s*=>[\s\S]{0,900}</;
const INLINE_PROP_RE =
  /\w+=\{\s*\{[^}]*\}\s*\}|(?:on[A-Z]\w*|\w+)=\{\s*(?:async\s*)?\([^)]*\)\s*=>|(?:on[A-Z]\w*|\w+)=\{\s*\w+\s*=>/;
const LIST_SCALE_RE = /\b(users|items|rows|products|orders|results|records|messages|comments)\b|<(?:Table|DataGrid|Grid|List|Virtual|Row|Item)\b/i;
const MEMO_RE = /\b(useMemo|useCallback|memo\s*\(|React\.memo)\b/;
const SMALL_STATIC_RE = /\[(?:\s*["'`\w]+\s*,?){1,5}\]\s*\.map\s*\(/;
const TEST_STORY_DEMO_RE = /(\.test|\.spec|\.stories)\.(ts|tsx|js|jsx)$|(^|\/)(tests?|stories|demo|examples?|fixtures|__generated__|generated)\//i;

export const p006Calibration: DetectionCalibration = {
  warningThreshold: RULE_SCORE_86,
  infoThreshold: RULE_SCORE_62,
  shadowThreshold: RULE_SCORE_42,
  positiveSignalWeights: {
    mapped_list_render: RULE_SCORE_26,
    inline_object_or_function_prop: RULE_SCORE_28,
    repeated_item_component: P006_INLINE_OBJECT_18_THRESHOLD,
    large_list_signal: P006_INLINE_OBJECT_18_THRESHOLD,
    no_memoization_or_extraction: P006_INLINE_OBJECT_18_THRESHOLD,
  },
  negativeSignalWeights: {
    small_static_list: RULE_SCORE_44,
    memoized_or_callback_pattern: RULE_SCORE_34,
    extracted_memo_child: RULE_SCORE_28,
    test_story_demo_generated: RULE_SCORE_56,
  },
  maxVisiblePerFile: 2,
};

export const p006InlineObjectOrFunctionPropsInLargeList: PerformanceDetector = {
  id: "P-006",
  name: "Inline object or function props in large list",
  detect(context) {
    return activeFiles(context).flatMap((file) => {
      const source = sourceOf(file);
      const filePath = pathOf(file);

      if (!isReactRenderSurface(file, source)) return [];
      if (!MAP_RENDER_RE.test(source) || !INLINE_PROP_RE.test(source)) return [];

      const evaluation = evaluateDetection({
        positiveSignals: collectPositiveSignals(source),
        negativeSignals: collectNegativeSignals(filePath, source),
        calibration: p006Calibration,
        strongContext: LIST_SCALE_RE.test(source) && /<[A-Z]\w+/.test(source) && !MEMO_RE.test(source),
        baseScore: 8,
      });
      const finding = createVisibleFindingOrShadowFinding({
        evaluation,
        ruleId: "P-006",
        ruleName: "Inline object or function props in large list",
        category: PERFORMANCE_TEXT,
        severity: "info",
        impact: "low",
        scope: "component",
        confidence: "likely",
        maturity: "heuristic",
        filePath,
        startLine: lineOf(source, ".map"),
        startColumn: 1,
        title: "Inline props are created inside repeated list rendering",
        problem:
          "This list rendering path creates object or function props inline for repeated child items without a clear memoization or extraction boundary.",
        evidence: [
          "Mapped/list rendering was detected.",
          "Inline object or function props are passed inside the list item render path.",
        ],
        whyItMatters:
          "Inline props in large repeated lists can defeat memoized children and create avoidable rerenders when list size grows.",
        recommendation:
          "Extract stable item components, memoize handlers/objects, or pass stable identifiers and let the child own local callbacks when the list is large.",
        impactAreas: [PERFORMANCE_TEXT, "user-experience", "maintainability"],
        dedupeKey: `P-006:${filePath}`,
        relatedFiles: [],
        tags: [PERFORMANCE_TEXT, "react", "list-rendering"],
        riskSource: "rule-threshold",
        riskReasons: [
          "Inline props in repeated renders are a component performance concern unless runtime scale or user impact is demonstrated.",
        ],
      });

      return finding ? [finding] : [];
    });
  },
};

function collectPositiveSignals(source: string): DetectionSignal[] {
  const signals: DetectionSignal[] = [
    { id: "mapped_list_render", evidence: "A mapped/list render path was detected." },
    { id: "inline_object_or_function_prop", evidence: "Inline object or function prop appears inside the list render path." },
  ];

  if (/<[A-Z]\w+[\s\S]{0,400}(?:\w+=\{\{|on[A-Z]\w+=\{)/.test(source)) {
    signals.push({ id: "repeated_item_component", evidence: "Inline props are passed to a repeated child component." });
  }
  if (LIST_SCALE_RE.test(source)) {
    signals.push({ id: "large_list_signal", evidence: "List/table/grid/data-array naming suggests potentially large repeated rendering." });
  }
  if (!MEMO_RE.test(source)) {
    signals.push({ id: "no_memoization_or_extraction", evidence: "No useMemo/useCallback/React.memo signal was found." });
  }

  return signals;
}

function collectNegativeSignals(filePath: string, source: string): DetectionSignal[] {
  const signals: DetectionSignal[] = [];
  const normalizedPath = filePath.replace(/\\/g, "/");

  if (SMALL_STATIC_RE.test(source)) {
    signals.push({ id: "small_static_list", evidence: "List appears to be a small static array." });
  }
  if (MEMO_RE.test(source)) {
    signals.push({ id: "memoized_or_callback_pattern", evidence: "Memoization/callback pattern is present." });
  }
  if (/\bconst\s+\w+Row\s*=\s*(?:memo|React\.memo)\s*\(/.test(source)) {
    signals.push({ id: "extracted_memo_child", evidence: "Repeated child component appears memoized/extracted." });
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
