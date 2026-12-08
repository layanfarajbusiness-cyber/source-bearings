import type {
  FindingImpact,
  FindingPriority,
  FindingRiskClassification,
  FindingRiskSource,
  FindingScope,
} from "../classification/finding-risk.types";
import type {
  FindingConfidence,
  FindingEvidenceStrength,
  FindingMaturity,
  FindingSeverity,
  FindingVisibility,
} from "./finding-vocabulary";

export type {
  FindingConfidence,
  FindingEvidenceStrength,
  FindingMaturity,
  FindingSeverity,
  FindingVisibility,
} from "./finding-vocabulary";






export type FindingCategory =
  | "api"
  | "code-quality"
  | "components"
  | "configuration"
  | "cross-file"
  | "maintainability"
  | "performance"
  | "state"
  | "structure"
  | "testing"
  | "typescript";

export type FindingImpactArea =
  | "accessibility"
  | "architecture"
  | "bundle-hygiene"
  | "component-architecture"
  | "content-consistency"
  | "data-integrity"
  | "design-consistency"
  | "developer-experience"
  | "localization"
  | "maintainability"
  | "performance"
  | "quality"
  | "readability"
  | "refactoring"
  | "reliability"
  | "runtime"
  | "security"
  | "separation-of-concerns"
  | "testability"
  | "type-safety"
  | "ui-consistency"
  | "user-experience";

export type TrustedFindingEvidence = {
  pattern: string;
  reason: string;
  affectedRole: string;
  recommendation: string;
  location?: {
    filePath?: string;
    line?: number;
    column?: number;
  };
  snippet?: string;
};

export type FindingEvidence =
  | string
  | {
      kind?: string;
      message?: string;
      description?: string;
      value?: string;
      filePath?: string;
      path?: string;
      line?: number;
      column?: number;
      pattern?: string;
      detectedPattern?: string;
      reason?: string;
      affectedRole?: string;
      role?: string;
      recommendation?: string;
      suggestion?: string;
      fix?: string;
      snippet?: string;
      text?: string;
      source?: string;
    }
  | TrustedFindingEvidence;

export type FindingLocation = {
  filePath: string;
  startLine?: number;
  endLine?: number;
  startColumn?: number;
  endColumn?: number;
};

export type FindingDocs = {
  whyItMatters: string;
  recommendation: string;
};

export type Finding = {
  id: string;
  ruleId: string;
  ruleName: string;
  category: FindingCategory | string;
  severity: FindingSeverity;
  confidence: FindingConfidence;
  maturity: FindingMaturity;
  filePath: string;
  startLine?: number;
  endLine?: number;
  startColumn?: number;
  endColumn?: number;
  title: string;
  problem: string;
  evidence: FindingEvidence[];
  whyItMatters: string;
  recommendation: string;
  impactAreas: FindingImpactArea[] | string[];
  relatedFiles: string[];
  tags: string[];
  dedupeKey: string;
  visibility?: FindingVisibility;
  detectionScore?: number;
  evidenceStrength?: FindingEvidenceStrength;
  risk?: FindingRiskClassification;
  reasonShadowed?: string;
  reasonSuppressed?: string;
};

export type CreateFindingInput = {
  ruleId: string;
  ruleName: string;
  category: FindingCategory | string;
  severity: FindingSeverity;
  confidence: FindingConfidence;
  maturity: FindingMaturity;
  filePath: string;
  startLine?: number;
  endLine?: number;
  startColumn?: number;
  endColumn?: number;
  title: string;
  problem: string;
  evidence: FindingEvidence[] | FindingEvidence | string;
  whyItMatters: string;
  recommendation: string;
  impactAreas?: FindingImpactArea[] | string[];
  relatedFiles?: string[];
  tags?: string[];
  dedupeKey?: string;
  visibility?: FindingVisibility;
  detectionScore?: number;
  evidenceStrength?: FindingEvidenceStrength;
  impact?: FindingImpact;
  scope?: FindingScope;
  risk?: FindingRiskClassification;
  riskSource?: FindingRiskSource;
  riskReasons?: string[];
  reasonShadowed?: string;
  reasonSuppressed?: string;
};

export type FindingSummary = {
  total: number;
  bySeverity: Record<FindingSeverity, number>;
  byImpact: Record<FindingImpact, number>;
  byPriority: Record<FindingPriority, number>;
  byConfidence: Record<FindingConfidence, number>;
  byCategory: Record<string, number>;
  byRuleId: Record<string, number>;
};

export type FindingGroup = {
  key: string;
  title: string;
  findings: Finding[];
  severity: FindingSeverity;
  count: number;
};

export type FindingSortMode =
  | "severity"
  | "confidence"
  | "file"
  | "rule"
  | "category";

export type FindingFilter = {
  severities?: FindingSeverity[];
  confidences?: FindingConfidence[];
  categories?: string[];
  ruleIds?: string[];
  filePaths?: string[];
  tags?: string[];
};
export type GroupedFinding = {
  key: string;
  title: string;
  category?: string;
  severity?: FindingSeverity;
  reason?: string;
  relatedFindingIds: string[];
  findings: Finding[];
  count: number;
};
