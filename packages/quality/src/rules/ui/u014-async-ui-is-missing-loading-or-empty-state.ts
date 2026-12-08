import type { Finding } from "../../findings/finding.types";
import {
  createVisibleFindingOrShadowFinding,
  evaluateDetection,
  type DetectionCalibration,
  type DetectionSignal,
} from "../shared/detection-pipeline";
import type { UiDetector } from "./u-rule-helpers";
import { activeFiles, findLocation, pathOf, sourceOf } from "./u-rule-helpers";

const ASYNC_UI_RE =
  /\b(fetch\s*\(|axios\.|\.then\s*\(|await\s+|useEffect\s*\(|useQuery\s*\(|useSWR\s*\(|useInfiniteQuery\s*\()/;
const RENDERED_ASYNC_DATA_RE =
  /\b(data|items|users|results|rows)\s*(?:\.map|\.length|\?\.)|\{\s*(data|items|users|results|rows)\s*\}/i;
const LOADING_RE =
  /\b(isLoading|loading|isPending|pending|isFetching|status\s*===\s*["'`](loading|pending)["'`])\b|<(Spinner|Skeleton|Loader|Loading|Progress)\b|Loading/i;
const EMPTY_RE =
  /\b\w+\.length\s*(?:===|<)\s*(?:0|1)\b|No\s+\w+\s+found|empty\s+state|<Empty(State)?\b/i;
const GOOD_BOUNDARY_RE =
  /\b(use[A-Z][A-Za-z0-9_]*(Data|Query|List|Items)|Suspense\b|fallback\s*=|loading\.tsx|notFound\s*\(|loader\s*=)\b/i;
const SERVER_COMPONENT_RE = /^\s*export\s+default\s+async\s+function\b/m;
const CLIENT_COMPONENT_RE = /["'`]use client["'`]/;

export const u014Calibration: DetectionCalibration = {
  warningThreshold: 82,
  infoThreshold: 62,
  shadowThreshold: 42,
  positiveSignalWeights: {
    async_ui_detected: 26,
    async_data_rendered: 20,
    missing_loading_state: 24,
    missing_empty_state: 18,
    client_component_context: 12,
  },
  negativeSignalWeights: {
    loading_state_present: 30,
    empty_state_present: 22,
    delegated_async_boundary: 26,
    server_component_boundary: 28,
  },
  maxVisiblePerFile: 2,
};

export const u014AsyncUIIsMissingLoadingOrEmptyState: UiDetector = {
  id: "U-014",
  name: "Async UI is missing loading or empty state",
  detect(context) {
    const findings: Finding[] = [];

    for (const file of activeFiles(context)) {
      const source = sourceOf(file);
      const filePath = pathOf(file);

      if (!ASYNC_UI_RE.test(source)) {
        continue;
      }

      const hasLoading = LOADING_RE.test(source);
      const hasEmpty = EMPTY_RE.test(source);

      if (hasLoading && hasEmpty) {
        continue;
      }

      const evaluation = evaluateDetection({
        positiveSignals: collectPositiveSignals(source, hasLoading, hasEmpty),
        negativeSignals: collectNegativeSignals(source, hasLoading, hasEmpty),
        calibration: u014Calibration,
        strongContext: RENDERED_ASYNC_DATA_RE.test(source) && !hasLoading && !hasEmpty,
        baseScore: 8,
      });
      const location = findLocation(source, "fetch");
      const finding = createVisibleFindingOrShadowFinding({
        evaluation,
        ruleId: "U-014",
        ruleName: "Async UI is missing loading or empty state",
        category: "ui",
        severity: "warning",
        confidence: "likely",
        maturity: "stable",
        filePath,
        startLine: location.line,
        startColumn: location.column,
        title: "Async UI lacks a clear loading or empty path",
        problem:
          "This component appears to load or render async data without a complete loading and empty-state path.",
        evidence: [
          `Async UI signal detected: ${String(ASYNC_UI_RE.test(source))}.`,
          `Rendered async data signal detected: ${String(RENDERED_ASYNC_DATA_RE.test(source))}.`,
          `Loading state present: ${String(hasLoading)}.`,
          `Empty state present: ${String(hasEmpty)}.`,
        ],
        whyItMatters:
          "Async UI without loading and empty states can look broken while data is pending or when the result is valid but empty.",
        recommendation:
          "Render an explicit loading/skeleton/pending branch and an empty-state branch before rendering the success list or detail view.",
        impactAreas: ["user-experience", "reliability", "maintainability"],
        dedupeKey: `U-014:${filePath}:${location.line}:${hasLoading}:${hasEmpty}`,
        relatedFiles: [],
        tags: ["ui", "async-ui", "loading-state", "empty-state"],
      });

      if (finding) findings.push(finding);
    }

    return findings;
  },
};

function collectPositiveSignals(
  source: string,
  hasLoading: boolean,
  hasEmpty: boolean,
): DetectionSignal[] {
  const signals: DetectionSignal[] = [
    {
      id: "async_ui_detected",
      evidence: "Component contains async data/effect/query signals.",
    },
  ];

  if (RENDERED_ASYNC_DATA_RE.test(source)) {
    signals.push({
      id: "async_data_rendered",
      evidence: "Rendered JSX appears to depend on async data.",
    });
  }

  if (!hasLoading) {
    signals.push({
      id: "missing_loading_state",
      evidence: "No loading, pending, skeleton, spinner, or fallback state was detected.",
    });
  }

  if (!hasEmpty) {
    signals.push({
      id: "missing_empty_state",
      evidence: "No empty-result branch or empty-state component was detected.",
    });
  }

  if (CLIENT_COMPONENT_RE.test(source)) {
    signals.push({
      id: "client_component_context",
      evidence: "Client component context increases async UI state responsibility.",
    });
  }

  return signals;
}

function collectNegativeSignals(
  source: string,
  hasLoading: boolean,
  hasEmpty: boolean,
): DetectionSignal[] {
  const signals: DetectionSignal[] = [];

  if (hasLoading) {
    signals.push({
      id: "loading_state_present",
      evidence: "A loading/pending/skeleton/fallback state is already present.",
    });
  }

  if (hasEmpty) {
    signals.push({
      id: "empty_state_present",
      evidence: "An empty-state branch is already present.",
    });
  }

  if (GOOD_BOUNDARY_RE.test(source)) {
    signals.push({
      id: "delegated_async_boundary",
      evidence: "Async state appears delegated to a hook, Suspense boundary, loader, or framework fallback.",
    });
  }

  if (SERVER_COMPONENT_RE.test(source) && !CLIENT_COMPONENT_RE.test(source)) {
    signals.push({
      id: "server_component_boundary",
      evidence: "Async work appears in a server component boundary.",
    });
  }

  return signals;
}
