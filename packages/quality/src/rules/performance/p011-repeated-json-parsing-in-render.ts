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
const RULE_SCORE_30 = 30;
const RULE_SCORE_32 = 32;
const RULE_SCORE_36 = 36;
const RULE_SCORE_42 = 42;
const RULE_SCORE_44 = 44;
const RULE_SCORE_54 = 54;
const RULE_SCORE_56 = 56;
const RULE_SCORE_62 = 62;
const RULE_SCORE_86 = 86;

const PERFORMANCE_TEXT = "performance";

const JSON_PARSE_RE = /\bJSON\.parse\s*\(/g;
const LIST_PARSE_RE = /\.(map|flatMap)\s*\([\s\S]{0,900}\bJSON\.parse\s*\(/;
const RENDER_USE_RE = /\breturn\s*\([\s\S]{0,900}\bJSON\.parse\s*\(|\{[\s\S]{0,120}JSON\.parse\s*\(/;
const MEMO_PARSE_RE = /\buseMemo\s*\([\s\S]{0,500}\bJSON\.parse\s*\(/;
const LOADER_OR_API_RE = /\b(loader|GET|POST|getServerSideProps|getStaticProps|Response\.json|export\s+async\s+function)\b[\s\S]{0,700}\bJSON\.parse\s*\(/;
const EVENT_HANDLER_RE = /\b(onClick|onSubmit|handle[A-Z]\w*)\s*=?\s*(?:async\s*)?\([^)]*\)\s*=>[\s\S]{0,500}\bJSON\.parse\s*\(/;
const VALIDATION_WRAPPER_RE = /\btry\s*\{[\s\S]{0,300}\bJSON\.parse\s*\(|\b(schema|safeParse|parseConfig|validate|zod|valibot|yup)\b/i;
const TEST_STORY_DEMO_RE = /(\.test|\.spec|\.stories)\.(ts|tsx|js|jsx)$|(^|\/)(tests?|stories|demo|examples?|fixtures|__generated__|generated)\//i;

export const p011Calibration: DetectionCalibration = {
  warningThreshold: RULE_SCORE_86,
  infoThreshold: RULE_SCORE_62,
  shadowThreshold: RULE_SCORE_42,
  positiveSignalWeights: {
    json_parse_in_render_file: RULE_SCORE_22,
    list_render_parse: RULE_SCORE_30,
    repeated_json_parse: RULE_SCORE_24,
    parsed_value_rendered: RULE_SCORE_18,
    no_memo_or_boundary: RULE_SCORE_18,
  },
  negativeSignalWeights: {
    memoized_parse: RULE_SCORE_54,
    loader_or_api_boundary: RULE_SCORE_44,
    event_handler_parse: RULE_SCORE_36,
    validation_wrapper: RULE_SCORE_32,
    test_story_demo_generated: RULE_SCORE_56,
  },
  maxVisiblePerFile: 2,
};

export const p011RepeatedJSONParsingInRender: PerformanceDetector = {
  id: "P-011",
  name: "Repeated JSON parsing in render",
  detect(context) {
    return activeFiles(context).flatMap((file) => {
      const source = sourceOf(file);
      const filePath = pathOf(file);
      const parseCount = countMatches(source, JSON_PARSE_RE);

      if (!isReactRenderSurface(file, source) || parseCount === 0) return [];
      if (parseCount < 2 && !LIST_PARSE_RE.test(source) && !RENDER_USE_RE.test(source)) return [];

      const evaluation = evaluateDetection({
        positiveSignals: collectPositiveSignals(source, parseCount),
        negativeSignals: collectNegativeSignals(filePath, source),
        calibration: p011Calibration,
        strongContext: (LIST_PARSE_RE.test(source) || parseCount >= 2) && !MEMO_PARSE_RE.test(source),
        baseScore: 8,
      });
      const finding = createVisibleFindingOrShadowFinding({
        evaluation,
        ruleId: "P-011",
        ruleName: "Repeated JSON parsing in render",
        category: PERFORMANCE_TEXT,
        severity: "info",
        impact: "low",
        scope: "component",
        confidence: "possible",
        maturity: "heuristic",
        filePath,
        startLine: lineOf(source, "JSON.parse"),
        startColumn: 1,
        title: "JSON parsing repeats during render",
        problem:
          "This render path parses JSON directly, including repeated or list-render parsing without a clear memoization or data-boundary parse.",
        evidence: [
          `JSON.parse calls detected: ${parseCount}.`,
          LIST_PARSE_RE.test(source) ? "JSON.parse appears inside mapped/list rendering." : "JSON.parse appears in a render-capable file.",
        ],
        whyItMatters:
          "Repeated JSON parsing during render wastes CPU and can surface parse failures in UI rendering instead of at a data boundary.",
        recommendation:
          "Parse once in a loader/API/data layer, memoize render-local parsing, or validate before rendering parsed values.",
        impactAreas: [PERFORMANCE_TEXT, "reliability", "maintainability"],
        dedupeKey: `P-011:${filePath}`,
        relatedFiles: [],
        tags: [PERFORMANCE_TEXT, "json-parse", "render"],
        riskSource: "rule-threshold",
        riskReasons: [
          "Repeated JSON parsing in render is a component performance/reliability concern unless data-boundary failure is proven.",
        ],
      });

      return finding ? [finding] : [];
    });
  },
};

function collectPositiveSignals(source: string, parseCount: number): DetectionSignal[] {
  const signals: DetectionSignal[] = [
    { id: "json_parse_in_render_file", evidence: "JSON.parse appears in a React render-capable file." },
  ];

  if (LIST_PARSE_RE.test(source)) {
    signals.push({ id: "list_render_parse", evidence: "JSON.parse appears inside mapped/list rendering." });
  }
  if (parseCount >= 2) {
    signals.push({ id: "repeated_json_parse", evidence: `JSON.parse appears ${parseCount} time(s).` });
  }
  if (RENDER_USE_RE.test(source)) {
    signals.push({ id: "parsed_value_rendered", evidence: "Parsed value appears to feed rendered JSX." });
  }
  if (!MEMO_PARSE_RE.test(source) && !LOADER_OR_API_RE.test(source)) {
    signals.push({ id: "no_memo_or_boundary", evidence: "No memoized parse or data-boundary parse signal was found." });
  }

  return signals;
}

function collectNegativeSignals(filePath: string, source: string): DetectionSignal[] {
  const signals: DetectionSignal[] = [];
  const normalizedPath = filePath.replace(/\\/g, "/");

  if (MEMO_PARSE_RE.test(source)) {
    signals.push({ id: "memoized_parse", evidence: "JSON.parse is wrapped in useMemo." });
  }
  if (LOADER_OR_API_RE.test(source) && !LIST_PARSE_RE.test(source)) {
    signals.push({ id: "loader_or_api_boundary", evidence: "JSON.parse appears in loader/API/data boundary code." });
  }
  if (EVENT_HANDLER_RE.test(source)) {
    signals.push({ id: "event_handler_parse", evidence: "JSON.parse appears in an event handler rather than render." });
  }
  if (VALIDATION_WRAPPER_RE.test(source)) {
    signals.push({ id: "validation_wrapper", evidence: "Parsing appears wrapped by try/catch or validation/parser helpers." });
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
