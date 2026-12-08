import type { DetectionSignal } from "../detection-pipeline";

export type ApiErrorShapeSignals = {
  positiveSignals: DetectionSignal[];
  negativeSignals: DetectionSignal[];
};

const MIXED_ERROR_RE =
  /throw\s+new\s+Error\s*\(|\breturn\s+\{[^}]*\berror\s*:|\breturn\s+\{[^}]*\bmessage\s*:|\bcatch\s*\([^)]*\)[\s\S]{0,220}\b(error|message|reason|cause)\b/i;

const STRING_ERROR_RE =
  /\berror\s*:\s*["'`]|\bmessage\s*:\s*["'`]|\breturn\s+["'`][^"'`]*(failed|error|invalid|unable)/i;

const GOOD_ERROR_RE =
  /\b(ApiError|ErrorEnvelope|DomainError|Result<|Err<|createError|errorResponse|toApiError|normalizeError|mapError)\b|\b(ok|success)\s*:\s*false\b[\s\S]{0,160}\berror\s*:/i;

export function detectApiErrorShapeSignals(source: string): ApiErrorShapeSignals {
  const positiveSignals: DetectionSignal[] = [];
  const negativeSignals: DetectionSignal[] = [];

  if (MIXED_ERROR_RE.test(source)) {
    positiveSignals.push({
      id: "mixed_error_shapes",
      evidence: "Thrown errors, error objects, or message objects appear in API/data paths.",
    });
  }

  if (STRING_ERROR_RE.test(source)) {
    positiveSignals.push({
      id: "string_error_shape",
      evidence: "String-based error results appear at an API/data boundary.",
    });
  }

  if (GOOD_ERROR_RE.test(source)) {
    negativeSignals.push({
      id: "shared_api_error_shape",
      evidence: "A shared ApiError, error envelope, Result, or error normalization helper is present.",
    });
  }

  return { positiveSignals, negativeSignals };
}
