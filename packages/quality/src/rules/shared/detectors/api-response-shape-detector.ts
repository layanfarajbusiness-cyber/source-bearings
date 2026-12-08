import type { DetectionSignal } from "../detection-pipeline";

export type ApiResponseShapeSignals = {
  positiveSignals: DetectionSignal[];
  negativeSignals: DetectionSignal[];
};

const RAW_RESPONSE_RE =
  /\breturn\s+(?:await\s+)?(?:response|res|result)\s*\.\s*json\s*\(|\breturn\s+(?:response|res|result)\b/i;

const MIXED_SUCCESS_SHAPE_RE =
  /\breturn\s+\{[^}]*\b(data|items|payload|result|results)\b[^}]*\}|\breturn\s+\[|\breturn\s+(null|undefined)\b/i;

const MIXED_ENVELOPE_RE =
  /\b(success|ok)\s*:\s*(true|false)\b|\bdata\s*:|\berror\s*:|\bmessage\s*:/i;

const NORMALIZED_RESPONSE_RE =
  /\b(ApiResponse|ApiResult|Result<|ServiceResult|ActionResult|Ok<|Err<|okResponse|errorResponse|successResponse|jsonResponse|normalizeResponse|serialize|serializer|toDto|toDTO|mapper|mapTo[A-Z]|createSuccess|createError)\b/i;

const SHARED_ENVELOPE_RE =
  /\b(ok|success)\s*:\s*(true|false)\b[\s\S]{0,160}\b(data|error)\s*:|\btype\s+Api(Response|Result|Error)\b|\binterface\s+Api(Response|Result|Error)\b/i;

export function detectApiResponseShapeSignals(source: string): ApiResponseShapeSignals {
  const positiveSignals: DetectionSignal[] = [];
  const negativeSignals: DetectionSignal[] = [];

  if (RAW_RESPONSE_RE.test(source)) {
    positiveSignals.push({
      id: "raw_response_passthrough",
      evidence: "Raw response/json data is returned across an API or data boundary.",
    });
  }

  if (MIXED_SUCCESS_SHAPE_RE.test(source)) {
    positiveSignals.push({
      id: "plain_or_nullable_result",
      evidence: "Plain arrays, objects, null, or undefined appear as boundary result shapes.",
    });
  }

  const envelopeShapes = new Set(
    [...source.matchAll(new RegExp(MIXED_ENVELOPE_RE, "gi"))]
      .map((match) => String(match[0]).replace(/\s+/g, " ").toLowerCase()),
  );
  if (envelopeShapes.size >= 3) {
    positiveSignals.push({
      id: "mixed_response_envelopes",
      evidence: "Several success/error envelope fragments appear in the same boundary area.",
    });
  }

  if (NORMALIZED_RESPONSE_RE.test(source)) {
    negativeSignals.push({
      id: "normalized_response_contract",
      evidence: "A DTO, serializer, mapper, Result, or ApiResponse-style helper is present.",
    });
  }

  if (SHARED_ENVELOPE_RE.test(source)) {
    negativeSignals.push({
      id: "shared_response_envelope",
      evidence: "A shared ok/error response envelope is present.",
    });
  }

  return { positiveSignals, negativeSignals };
}
