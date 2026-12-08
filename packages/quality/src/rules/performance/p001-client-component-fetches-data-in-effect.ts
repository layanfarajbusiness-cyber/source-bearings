import {
  createVisibleFindingOrShadowFinding,
  evaluateDetection,
  type DetectionCalibration,
  type DetectionSignal,
} from "../shared/detection-pipeline";
import {
  activeFiles,
  isClientLike,
  pathOf,
  sourceOf,
  type PerformanceDetector,
} from "./performance-rule-helpers";
const RULE_SCORE_16 = 16;
const RULE_SCORE_18 = 18;
const RULE_SCORE_22 = 22;
const RULE_SCORE_30 = 30;
const RULE_SCORE_32 = 32;
const RULE_SCORE_36 = 36;
const RULE_SCORE_40 = 40;
const RULE_SCORE_42 = 42;
const RULE_SCORE_56 = 56;
const RULE_SCORE_60 = 60;
const RULE_SCORE_64 = 64;
const RULE_SCORE_84 = 84;

const PERFORMANCE_TEXT = "performance";

const DATA_CALL_RE = /\b(fetch|axios\.\w+|apiClient\.\w+|request\(|safeFetch\()\s*/;
const EFFECT_WITH_DATA_CALL_RE = /\buseEffect\s*\([\s\S]{0,900}\b(fetch|axios\.\w+|apiClient\.\w+|request\(|safeFetch\()\s*/;
const STATE_RE = /\buseState\s*\(|\bset[A-Z]\w*\s*\(/;
const LOADING_ERROR_DATA_RE = /\b(loading|isLoading|pending|error|setError|setLoading|data|items|users|products)\b/i;
const RENDER_DATA_RE = /\b(data|items|users|products|posts|orders)\s*(?:\.map|\.length|\?\.map|\?\.length)/i;
const EVENT_HANDLER_RE = /\b(onClick|onSubmit|handle[A-Z]\w*)\s*=?\s*(?:async\s*)?\([^)]*\)\s*=>[\s\S]{0,400}\b(fetch|axios|apiClient|request|safeFetch)\b/;
const ANALYTICS_RE = /\b(analytics|track|logEvent|sendBeacon|metrics|telemetry)\b/i;
const BROWSER_ONLY_RE = /\b(localStorage|sessionStorage|navigator\.|window\.|document\.)\b/;
const DATA_HOOK_RE = /\b(useQuery|useSWR|useSuspenseQuery|useMutation|use[A-Z]\w*(?:Query|Data|Users|Products))\s*\(/;
const FRAMEWORK_LOADER_RE = /\b(getServerSideProps|getStaticProps|generateStaticParams|loader\s*=|export\s+async\s+function\s+loader)\b/;
const TEST_STORY_DEMO_RE = /(\.test|\.spec|\.stories)\.(ts|tsx|js|jsx)$|(^|\/)(tests?|stories|demo|examples?|fixtures|__generated__|generated)\//i;

export const p001Calibration: DetectionCalibration = {
  warningThreshold: RULE_SCORE_84,
  infoThreshold: RULE_SCORE_60,
  shadowThreshold: RULE_SCORE_40,
  positiveSignalWeights: {
    client_component_context: RULE_SCORE_22,
    effect_data_call: RULE_SCORE_30,
    stateful_data_storage: RULE_SCORE_22,
    manual_loading_error_data_state: RULE_SCORE_16,
    renders_loaded_data: RULE_SCORE_18,
  },
  negativeSignalWeights: {
    event_triggered_fetch: RULE_SCORE_36,
    analytics_or_logging_effect: RULE_SCORE_42,
    browser_only_effect: RULE_SCORE_32,
    test_story_demo_generated: RULE_SCORE_56,
    data_hook_or_query_layer: RULE_SCORE_64,
    framework_loader_nearby: RULE_SCORE_40,
  },
  maxVisiblePerFile: 2,
};

export const p001ClientComponentFetchesDataInEffect: PerformanceDetector = {
  id: "P-001",
  name: "Client component fetches data in effect",
  detect(context) {
    return activeFiles(context).flatMap((file) => {
      const source = sourceOf(file);
      const filePath = pathOf(file);

      if (!isClientLike(file, source) || !EFFECT_WITH_DATA_CALL_RE.test(source)) return [];

      const evaluation = evaluateDetection({
        positiveSignals: collectPositiveSignals(filePath, source, isClientLike(file, source)),
        negativeSignals: collectNegativeSignals(filePath, source),
        calibration: p001Calibration,
        strongContext: STATE_RE.test(source) && RENDER_DATA_RE.test(source),
        baseScore: 8,
      });
      const finding = createVisibleFindingOrShadowFinding({
        evaluation,
        ruleId: "P-001",
        ruleName: "Client component fetches data in effect",
        category: PERFORMANCE_TEXT,
        severity: "info",
        impact: "low",
        scope: "component",
        confidence: "likely",
        maturity: "heuristic",
        filePath,
        startLine: lineOf(source, "fetch"),
        startColumn: 1,
        title: "Client component performs primary data loading in useEffect",
        problem:
          "This client component appears to load primary render data inside `useEffect`, then stores and renders it locally.",
        evidence: [
          "Client component context was detected.",
          "A data request appears inside useEffect.",
          STATE_RE.test(source) ? "State is used to store request result or request state." : "No result state signal was found.",
        ],
        whyItMatters:
          "Primary data loading in client effects can create render waterfalls and slower user-perceived loading when a framework or query layer could own the data boundary.",
        recommendation:
          "Move primary data loading to a server/framework loader or a cached query hook when possible. Keep event-triggered and browser-only effects local.",
        impactAreas: [PERFORMANCE_TEXT, "user-experience", "maintainability"],
        dedupeKey: `P-001:${filePath}`,
        relatedFiles: [],
        tags: [PERFORMANCE_TEXT, "client-data-loading", "react"],
        riskSource: "rule-threshold",
        riskReasons: [
          "Client-side effect data loading is usually a component performance concern unless correctness or security impact is proven.",
        ],
      });

      return finding ? [finding] : [];
    });
  },
};

function collectPositiveSignals(filePath: string, source: string, clientContext: boolean): DetectionSignal[] {
  const signals: DetectionSignal[] = [];

  if (clientContext || /["']use client["']/.test(source)) {
    signals.push({ id: "client_component_context", evidence: "File is a client-like React component." });
  }
  if (EFFECT_WITH_DATA_CALL_RE.test(source) || DATA_CALL_RE.test(source)) {
    signals.push({ id: "effect_data_call", evidence: "useEffect contains a fetch/API client style call." });
  }
  if (STATE_RE.test(source)) {
    signals.push({ id: "stateful_data_storage", evidence: "useState/setState stores request data or request state." });
  }
  if (LOADING_ERROR_DATA_RE.test(source)) {
    signals.push({ id: "manual_loading_error_data_state", evidence: "Manual loading/error/data state terms are present." });
  }
  if (RENDER_DATA_RE.test(source) || /\breturn\s*\([\s\S]{0,500}\b(users|items|products|data)\b/i.test(source)) {
    signals.push({ id: "renders_loaded_data", evidence: "Loaded data appears to be rendered." });
  }

  return signals;
}

function collectNegativeSignals(filePath: string, source: string): DetectionSignal[] {
  const signals: DetectionSignal[] = [];
  const normalizedPath = filePath.replace(/\\/g, "/");

  if (EVENT_HANDLER_RE.test(source)) {
    signals.push({ id: "event_triggered_fetch", evidence: "Fetch appears event-triggered rather than primary render loading." });
  }
  if (ANALYTICS_RE.test(source)) {
    signals.push({ id: "analytics_or_logging_effect", evidence: "Effect appears related to analytics/logging rather than page data." });
  }
  if (BROWSER_ONLY_RE.test(source) && !RENDER_DATA_RE.test(source)) {
    signals.push({ id: "browser_only_effect", evidence: "Effect appears browser-only and not primary data loading." });
  }
  if (TEST_STORY_DEMO_RE.test(normalizedPath)) {
    signals.push({ id: "test_story_demo_generated", evidence: "Test/story/demo/generated files are downgraded." });
  }
  if (DATA_HOOK_RE.test(source)) {
    signals.push({ id: "data_hook_or_query_layer", evidence: "SWR/TanStack Query/custom data hook pattern is present." });
  }
  if (FRAMEWORK_LOADER_RE.test(source)) {
    signals.push({ id: "framework_loader_nearby", evidence: "Framework/server loader pattern is present nearby." });
  }

  return signals;
}

function lineOf(source: string, token: string): number {
  const index = source.indexOf(token);
  return index < 0 ? 1 : source.slice(0, index).split(/\r?\n/).length;
}
