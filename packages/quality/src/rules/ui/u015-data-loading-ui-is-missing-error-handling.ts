import type { Finding } from "../../findings/finding.types";
import {
  createVisibleFindingOrShadowFinding,
  evaluateDetection,
  type DetectionCalibration,
  type DetectionSignal,
} from "../shared/detection-pipeline";
import type { UiDetector } from "./u-rule-helpers";
import { activeFiles, findLocation, pathOf, sourceOf } from "./u-rule-helpers";

const ASYNC_DATA_RE =
  /\b(fetch\s*\(|axios\.|\.then\s*\(|await\s+|useEffect\s*\(|useQuery\s*\(|useSWR\s*\(|useInfiniteQuery\s*\()/;
const RENDERED_DATA_RE =
  /\b(data|items|users|results|rows)\s*(?:\.map|\.length|\?\.)|\{\s*(data|items|users|results|rows)\s*\}/i;
const ERROR_STATE_RE =
  /\b(error|isError|hasError|errorMessage|status\s*===\s*["'`]error["'`]|catch\s*\(|\.catch\s*\(|setError)\b|<(Error|ErrorState|Alert|Notice|Banner|Callout)\b|role\s*=\s*["'`]alert["'`]/i;
const GOOD_BOUNDARY_RE =
  /\b(use[A-Z][A-Za-z0-9_]*(Data|Query|List|Items)|ErrorBoundary|error\.tsx|onError|throwOnError|Suspense\b|fallback\s*=)\b/i;
const SERVER_COMPONENT_RE = /^\s*export\s+default\s+async\s+function\b/m;
const CLIENT_COMPONENT_RE = /["'`]use client["'`]/;

export const u015Calibration: DetectionCalibration = {
  warningThreshold: 82,
  infoThreshold: 62,
  shadowThreshold: 42,
  positiveSignalWeights: {
    data_loading_ui: 28,
    async_data_rendered: 20,
    missing_error_state: 26,
    client_component_context: 12,
  },
  negativeSignalWeights: {
    error_state_present: 34,
    delegated_error_boundary: 28,
    server_component_boundary: 24,
  },
  maxVisiblePerFile: 2,
};

export const u015DataLoadingUIIsMissingErrorHandling: UiDetector = {
  id: "U-015",
  name: "Data-loading UI is missing error handling",
  detect(context) {
    const findings: Finding[] = [];

    for (const file of activeFiles(context)) {
      const source = sourceOf(file);
      const filePath = pathOf(file);

      if (!ASYNC_DATA_RE.test(source) || ERROR_STATE_RE.test(source)) {
        continue;
      }

      const evaluation = evaluateDetection({
        positiveSignals: collectPositiveSignals(source),
        negativeSignals: collectNegativeSignals(source),
        calibration: u015Calibration,
        strongContext: RENDERED_DATA_RE.test(source),
        baseScore: 8,
      });
      const location = findLocation(source, "fetch");
      const finding = createVisibleFindingOrShadowFinding({
        evaluation,
        ruleId: "U-015",
        ruleName: "Data-loading UI is missing error handling",
        category: "ui",
        severity: "warning",
        confidence: "likely",
        maturity: "stable",
        filePath,
        startLine: location.line,
        startColumn: location.column,
        title: "Data-loading UI lacks a visible error path",
        problem:
          "This component appears to load or render remote data without a clear error, retry, alert, or recovery UI.",
        evidence: [
          `Data-loading signal detected: ${String(ASYNC_DATA_RE.test(source))}.`,
          `Rendered async data signal detected: ${String(RENDERED_DATA_RE.test(source))}.`,
          "No catch/error/isError/ErrorState/ErrorBoundary path was detected in this component.",
        ],
        whyItMatters:
          "Data-loading UI without an error path can leave users stuck or showing stale success UI when the request fails.",
        recommendation:
          "Render an explicit error/retry branch or delegate failure handling to a data hook, route error boundary, or shared error-state component.",
        impactAreas: ["user-experience", "reliability", "maintainability"],
        dedupeKey: `U-015:${filePath}:${location.line}`,
        relatedFiles: [],
        tags: ["ui", "async-ui", "error-state"],
      });

      if (finding) findings.push(finding);
    }

    return findings;
  },
};

function collectPositiveSignals(source: string): DetectionSignal[] {
  const signals: DetectionSignal[] = [
    {
      id: "data_loading_ui",
      evidence: "Component contains data-loading/effect/query signals.",
    },
    {
      id: "missing_error_state",
      evidence: "No visible error, retry, alert, or recovery state was detected.",
    },
  ];

  if (RENDERED_DATA_RE.test(source)) {
    signals.push({
      id: "async_data_rendered",
      evidence: "Rendered JSX appears to depend on async data.",
    });
  }

  if (CLIENT_COMPONENT_RE.test(source)) {
    signals.push({
      id: "client_component_context",
      evidence: "Client component context increases async UI recovery responsibility.",
    });
  }

  return signals;
}

function collectNegativeSignals(source: string): DetectionSignal[] {
  const signals: DetectionSignal[] = [];

  if (ERROR_STATE_RE.test(source)) {
    signals.push({
      id: "error_state_present",
      evidence: "An error/retry/recovery path is already present.",
    });
  }

  if (GOOD_BOUNDARY_RE.test(source)) {
    signals.push({
      id: "delegated_error_boundary",
      evidence: "Error handling appears delegated to a hook, Suspense/error boundary, or framework fallback.",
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
