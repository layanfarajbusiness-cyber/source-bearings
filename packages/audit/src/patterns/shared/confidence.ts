export type AuditV2DetectionConfidence = "high" | "medium" | "low";

export type ConfidenceInput = {
  hasKnownDangerousSignal: boolean;
  hasGenericDangerousSignal?: boolean;
  hasPossibleExternalSafety?: boolean;
  isTinyWrapper?: boolean;
  isLikelyPublicRoute?: boolean;
};

export function inferConfidence(
  input: ConfidenceInput,
): AuditV2DetectionConfidence {
  if (input.isTinyWrapper || input.isLikelyPublicRoute) return "low";
  if (input.hasPossibleExternalSafety || input.hasGenericDangerousSignal)
    return "medium";
  if (input.hasKnownDangerousSignal) return "high";

  return "low";
}
