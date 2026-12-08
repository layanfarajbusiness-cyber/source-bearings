import type { DetectionSignal } from "../detection-pipeline";

export type ApiClientUsageSignals = {
  positiveSignals: DetectionSignal[];
  negativeSignals: DetectionSignal[];
};

const INLINE_CLIENT_RE =
  /\bfetch\s*\([^)]*(method|headers|body|JSON\.stringify|credentials)\s*:|\bheaders\s*:\s*\{[\s\S]{0,220}(Content-Type|Authorization|Accept)\b|\b(?:response|res)\s*\.\s*json\s*\(\s*\)|\b(?:response|res)\s*\.\s*(ok|status|statusText)\b/i;

const REPEATED_BASE_RE =
  /\b(process\.env\.[A-Z0-9_]*(URL|ENDPOINT|HOST|BASE)|baseUrl|baseURL|apiUrl|apiURL|URLSearchParams)\b/i;

const CENTRAL_CLIENT_RE =
  /\b(apiClient|httpClient|requestClient|safeFetch|requestJson|jsonRequest|fetcher|serviceLayer|withTimeout|client\.request)\b/i;

export function detectApiClientUsageSignals(source: string): ApiClientUsageSignals {
  const positiveSignals: DetectionSignal[] = [];
  const negativeSignals: DetectionSignal[] = [];

  if (INLINE_CLIENT_RE.test(source)) {
    positiveSignals.push({
      id: "inline_api_client_logic",
      evidence: "Request setup, status handling, or JSON parsing appears inline.",
    });
  }

  if (REPEATED_BASE_RE.test(source)) {
    positiveSignals.push({
      id: "inline_base_or_query_logic",
      evidence: "Base URL or query-string construction appears inline.",
    });
  }

  if (CENTRAL_CLIENT_RE.test(source)) {
    negativeSignals.push({
      id: "central_api_client",
      evidence: "A central API client, safeFetch, request helper, or service boundary is present.",
    });
  }

  return { positiveSignals, negativeSignals };
}
