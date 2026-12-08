import type { FindingConfidence, FindingEvidenceStrength } from "../findings/finding.types";

export function isFindingConfidence(value: unknown): value is FindingConfidence {
  return value === "confirmed" || value === "likely" || value === "possible";
}

export function assertFindingConfidence(value: unknown): asserts value is FindingConfidence {
  if (!isFindingConfidence(value)) {
    throw new Error(`Invalid finding confidence: ${String(value)}`);
  }
}

export function isFindingEvidenceStrength(value: unknown): value is FindingEvidenceStrength {
  return value === "strong" || value === "medium" || value === "weak";
}

export function assertFindingEvidenceStrength(value: unknown): asserts value is FindingEvidenceStrength {
  if (!isFindingEvidenceStrength(value)) {
    throw new Error(`Invalid finding evidence strength: ${String(value)}`);
  }
}
