import type { DetectionSignal } from "../detection-pipeline";

export type UiAsyncStateSignals = {
  positiveSignals: DetectionSignal[];
  negativeSignals: DetectionSignal[];
};

const ASYNC_UI_RE =
  /\b(fetch\s*\(|axios\.|useQuery\s*\(|useMutation\s*\(|useSWR\s*\(|useInfiniteQuery\s*\(|\.then\s*\(|await\s+)/i;

const RENDERED_DATA_RE =
  /return\s*\(|<([A-Z][A-Za-z0-9_]*|div|section|main|ul|table)\b|\.map\s*\([^)]*=>\s*</i;

const LOADING_RE =
  /\b(isLoading|loading|isPending|pending|isFetching|status\s*===\s*["'`](loading|pending)["'`])\b|<(Spinner|Skeleton|Loader|Loading|Progress)\b|<Suspense\b[^>]*\bfallback\s*=/i;

const ERROR_RE =
  /\b(error|isError|hasError|catch\s*\(|status\s*===\s*["'`]error["'`])\b|<Error\b|ErrorState|ErrorMessage|errorElement|error\.tsx/i;

const PROPS_ONLY_RE =
  /function\s+[A-Z][A-Za-z0-9_]*\s*\(\s*\{\s*[A-Za-z0-9_,\s]+\s*\}\s*:\s*\w*Props\s*\)|type\s+\w*Props\s*=/i;

const STATIC_COMPONENT_RE =
  /^\s*export\s+(default\s+)?function\s+[A-Z][A-Za-z0-9_]*\s*\([^)]*\)\s*\{[\s\S]*return\s*\([\s\S]*\);\s*\}\s*$/m;

export function detectUiAsyncStateSignals(source: string): UiAsyncStateSignals {
  const positiveSignals: DetectionSignal[] = [];
  const negativeSignals: DetectionSignal[] = [];

  if (ASYNC_UI_RE.test(source)) {
    positiveSignals.push({
      id: "component_uses_async_data",
      evidence: "The component/page uses fetch, a query hook, a mutation hook, a promise, or await.",
    });
  }

  if (RENDERED_DATA_RE.test(source) && ASYNC_UI_RE.test(source)) {
    positiveSignals.push({
      id: "async_data_rendered",
      evidence: "The async data path appears connected to rendered JSX.",
    });
  }

  if (LOADING_RE.test(source)) {
    negativeSignals.push({
      id: "loading_state_present",
      evidence: "Loading, pending, skeleton, spinner, or Suspense fallback handling is present.",
    });
  }

  if (ERROR_RE.test(source)) {
    negativeSignals.push({
      id: "error_state_present",
      evidence: "Error, catch, isError, or error component handling is present.",
    });
  }

  if (!ASYNC_UI_RE.test(source) && (PROPS_ONLY_RE.test(source) || STATIC_COMPONENT_RE.test(source))) {
    negativeSignals.push({
      id: "static_or_props_only_component",
      evidence: "The component appears static or props-only, with no direct async data source.",
    });
  }

  return { positiveSignals, negativeSignals };
}
