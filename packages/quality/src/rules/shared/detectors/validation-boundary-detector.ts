import type { DetectionSignal } from "../detection-pipeline";

export type ValidationBoundarySignals = {
  positiveSignals: DetectionSignal[];
  negativeSignals: DetectionSignal[];
};

const RAW_INPUT_RE =
  /\b(?:request|req)\s*\.\s*(json|formData)\s*\(|\bparams\b|\bsearchParams\b|\bnextUrl\s*\.\s*searchParams\b/i;

const DIRECT_USE_RE =
  /\bconst\s+\w+\s*=\s*await\s+(?:request|req)\.json\s*\(\s*\)|\bbody\.(id|name|email|status|amount|type)\b|\bpayload\.(id|name|email|status|amount|type)\b/i;

const VALIDATION_RE =
  /\b(zod|z\.object|yup|Joi|valibot|arktype)\b|\.\s*(parse|safeParse)\s*\(|\b(validate|parse|assertValid|ensureValid|validateInput|parseInput)[A-Z_a-z0-9]*\s*\(|\b(Schema|Contract|Validator)\b/i;

const DTO_CONVERSION_RE =
  /\b(toDto|toDTO|fromDto|fromDTO|normalize[A-Z]|parse[A-Z].*Dto|create[A-Z].*Dto)\b/i;

export function detectValidationBoundarySignals(source: string): ValidationBoundarySignals {
  const positiveSignals: DetectionSignal[] = [];
  const negativeSignals: DetectionSignal[] = [];

  if (RAW_INPUT_RE.test(source)) {
    positiveSignals.push({
      id: "raw_boundary_input",
      evidence: "Request body, params, form data, or query parameters are read at a boundary.",
    });
  }

  if (DIRECT_USE_RE.test(source)) {
    positiveSignals.push({
      id: "raw_input_used_directly",
      evidence: "Raw boundary input appears to be assigned or dereferenced directly.",
    });
  }

  if (VALIDATION_RE.test(source)) {
    negativeSignals.push({
      id: "schema_or_validation_boundary",
      evidence: "Schema parsing, validation helper, or validation contract is present.",
    });
  }

  if (DTO_CONVERSION_RE.test(source)) {
    negativeSignals.push({
      id: "dto_conversion_boundary",
      evidence: "DTO conversion or normalization is present at the boundary.",
    });
  }

  return { positiveSignals, negativeSignals };
}
