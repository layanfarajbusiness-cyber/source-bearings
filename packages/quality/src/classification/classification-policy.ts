import type { FindingConfidence } from "../findings/finding.types";
import type { FindingScope } from "./finding-risk.types";

export const CONFIDENCE_WEIGHT: Record<FindingConfidence, number> = {
  confirmed: 1,
  likely: 0.7,
  possible: 0.35,
};

export const SCOPE_WEIGHT: Record<FindingScope, number> = {
  local: 1,
  component: 1.15,
  "cross-file": 1.35,
  project: 1.6,
};
