import {
  createVisibleFindingOrShadowFinding,
  evaluateDetection,
  type DetectionCalibration,
  type DetectionSignal,
} from "../shared/detection-pipeline";
import {
  activeFiles,
  countMatches,
  isClientLike,
  pathOf,
  sourceOf,
  type PerformanceDetector,
} from "./performance-rule-helpers";
const RULE_SCORE_18 = 18;
const RULE_SCORE_20 = 20;
const RULE_SCORE_24 = 24;
const RULE_SCORE_30 = 30;
const RULE_SCORE_40 = 40;
const RULE_SCORE_44 = 44;
const RULE_SCORE_56 = 56;
const RULE_SCORE_60 = 60;
const RULE_SCORE_70 = 70;
const RULE_SCORE_82 = 82;

const PERFORMANCE_TEXT = "performance";

const FETCH_RE = /\bfetch\s*\(/g;
const CACHE_STRATEGY_RE = /\b(cache\s*:\s*["'](?:force-cache|no-store|no-cache|reload)|next\s*:\s*\{[\s\S]{0,120}\brevalidate\s*:|revalidate\s*:|dynamic\s*=\s*["']force-dynamic|fetchCache\s*=)/i;
const SERVER_CONTEXT_RE = /(^|\/)(app|pages|routes|api|server|services|data|loaders)(\/|$)|\.(server|route)\.(ts|tsx|js|jsx)$/i;
const PAGE_DATA_RE = /\b(export\s+default\s+async\s+function|Response\.json|\.json\s*\(|products|users|orders|posts|dashboard|page)\b/i;
const ROUTE_DYNAMIC_RE = /\b(request\.|cookies\s*\(|headers\s*\(|searchParams|POST\s*\(|PUT\s*\(|PATCH\s*\(|DELETE\s*\()/;
const TEST_STORY_DEMO_RE = /(\.test|\.spec|\.stories)\.(ts|tsx|js|jsx)$|(^|\/)(tests?|stories|demo|examples?|fixtures|__generated__|generated)\//i;

export const p009Calibration: DetectionCalibration = {
  warningThreshold: RULE_SCORE_82,
  infoThreshold: RULE_SCORE_60,
  shadowThreshold: RULE_SCORE_40,
  positiveSignalWeights: {
    server_fetch_context: RULE_SCORE_24,
    fetch_without_cache_strategy: RULE_SCORE_30,
    repeated_server_fetch: RULE_SCORE_18,
    page_or_api_data_fetch: RULE_SCORE_20,
  },
  negativeSignalWeights: {
    explicit_cache_strategy: RULE_SCORE_70,
    explicit_dynamic_intent: RULE_SCORE_44,
    client_fetch_context: RULE_SCORE_60,
    test_story_demo_generated: RULE_SCORE_56,
  },
  maxVisiblePerFile: 2,
};

export const p009ServerFetchLacksCacheStrategy: PerformanceDetector = {
  id: "P-009",
  name: "Server fetch lacks cache strategy",
  detect(context) {
    return activeFiles(context).flatMap((file) => {
      const source = sourceOf(file);
      const filePath = pathOf(file);
      const fetchCount = countMatches(source, FETCH_RE);

      if (fetchCount === 0) return [];
      if (!isRuntimeServerFetchFile(filePath) || isClientLike(file, source)) return [];

      const evaluation = evaluateDetection({
        positiveSignals: collectPositiveSignals(source, filePath, fetchCount),
        negativeSignals: collectNegativeSignals(source, filePath, file.isClientFile === true),
        calibration: p009Calibration,
        strongContext: PAGE_DATA_RE.test(source) && !CACHE_STRATEGY_RE.test(source),
        baseScore: 8,
      });
      const finding = createVisibleFindingOrShadowFinding({
        evaluation,
        ruleId: "P-009",
        ruleName: "Server fetch lacks cache strategy",
        category: PERFORMANCE_TEXT,
        severity: "warning",
        confidence: "likely",
        maturity: "heuristic",
        filePath,
        startLine: lineOf(source, "fetch"),
        startColumn: 1,
        title: "Server fetch has no explicit cache strategy",
        problem:
          "This server-side data loading path calls `fetch` without an explicit cache, revalidate, no-store, or dynamic strategy.",
        evidence: [
          `Server fetch calls detected: ${fetchCount}.`,
          CACHE_STRATEGY_RE.test(source) ? "A cache strategy exists." : "No explicit cache strategy was detected.",
        ],
        whyItMatters:
          "Unclear server fetch cache behavior makes freshness and performance harder to reason about across pages, routes, and deployments.",
        recommendation:
          "Declare the intended freshness behavior with `cache`, `next.revalidate`, `no-store`, or a framework dynamic setting. Do not force one style when dynamic data is intentional.",
        impactAreas: [PERFORMANCE_TEXT, "runtime", "developer-experience"],
        dedupeKey: `P-009:${filePath}`,
        relatedFiles: [],
        tags: [PERFORMANCE_TEXT, "server-fetch", "cache-strategy"],
      });

      return finding ? [finding] : [];
    });
  },
};

function collectPositiveSignals(source: string, filePath: string, fetchCount: number): DetectionSignal[] {
  const signals: DetectionSignal[] = [
    { id: "server_fetch_context", evidence: "File path suggests server/page/API/data loading context." },
    { id: "fetch_without_cache_strategy", evidence: "fetch call has no explicit cache/revalidate/no-store strategy." },
  ];

  if (fetchCount >= 2) {
    signals.push({ id: "repeated_server_fetch", evidence: `File has ${fetchCount} server fetch call(s).` });
  }
  if (PAGE_DATA_RE.test(source) || /\/(app|pages|api|routes)\//i.test(filePath)) {
    signals.push({ id: "page_or_api_data_fetch", evidence: "Fetch appears to load page/API data." });
  }

  return signals;
}

function collectNegativeSignals(source: string, filePath: string, clientContext: boolean): DetectionSignal[] {
  const signals: DetectionSignal[] = [];
  const normalizedPath = filePath.replace(/\\/g, "/");

  if (CACHE_STRATEGY_RE.test(source)) {
    signals.push({ id: "explicit_cache_strategy", evidence: "Explicit cache/revalidate/no-store/dynamic strategy is present." });
  }
  if (ROUTE_DYNAMIC_RE.test(source)) {
    signals.push({ id: "explicit_dynamic_intent", evidence: "Route appears to depend on request/cookie/header/search-param dynamic data." });
  }
  if (clientContext || /["']use client["']/.test(source)) {
    signals.push({ id: "client_fetch_context", evidence: "Client fetch context is out of scope for server cache strategy." });
  }
  if (TEST_STORY_DEMO_RE.test(normalizedPath)) {
    signals.push({ id: "test_story_demo_generated", evidence: "Test/story/demo/generated files are downgraded." });
  }

  return signals;
}

function isRuntimeServerFetchFile(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/");

  if (/(^|\/)(tests?|__tests__|fixtures?|mocks?|__mocks__|dist|build|coverage|node_modules)(\/|$)/i.test(normalized)) {
    return false;
  }

  if (/(^|\/)(?:src\/quality\/)?(rules|detectors|parser|renderers|scoring|profiler|classifier|config|context|findings|graphs|ignore|runtime|utils)(\/|$)/i.test(normalized)) {
    return false;
  }

  return SERVER_CONTEXT_RE.test(normalized);
}

function lineOf(source: string, token: string): number {
  const index = source.indexOf(token);
  return index < 0 ? 1 : source.slice(0, index).split(/\r?\n/).length;
}
