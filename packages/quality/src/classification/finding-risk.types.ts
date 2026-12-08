import type {
  FindingConfidence,
  FindingEvidenceStrength,
  FindingSeverity,
  FindingVisibility,
} from "../findings/finding-vocabulary";

export type FindingImpact = "critical" | "high" | "medium" | "low";

export type FindingScope = "local" | "component" | "cross-file" | "project";

export type FindingPriority = "P0" | "P1" | "P2" | "P3";

export type FindingRiskSource =
  | "rule-default"
  | "rule-threshold"
  | "external-alias"
  | "config-override";

export type FindingRiskClassification = {
  version: 2;
  impact: FindingImpact;
  confidence: FindingConfidence;
  evidenceStrength: FindingEvidenceStrength;
  scope: FindingScope;
  priority: FindingPriority;
  source: FindingRiskSource;
  reasons: string[];
};

export type PriorityInput = {
  impact: FindingImpact;
  confidence: FindingConfidence;
  evidenceStrength?: FindingEvidenceStrength;
  scope: FindingScope;
};

export type ClassifyFindingRiskInput = {
  impact: FindingImpact;
  confidence: FindingConfidence;
  evidenceStrength?: FindingEvidenceStrength;
  scope?: FindingScope;
  source?: FindingRiskSource;
  reasons?: string[];
  legacySeverity?: FindingSeverity;
  visibility?: FindingVisibility;
};

export type ExternalClassificationAliasResult = {
  impact: FindingImpact;
  confidence: FindingConfidence;
  evidenceStrength: FindingEvidenceStrength;
  scope: FindingScope;
  visibility: FindingVisibility;
  source: "external-alias";
  reasons: string[];
  warnings: string[];
};
