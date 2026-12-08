import type { Finding } from "../findings/finding.types";
import type { GroupedFinding } from "../findings/finding.types";
import type { QualityScanContext } from "../context/quality-scan-context";
import type {
  RuleConfidence,
  RuleCategory,
  RuleMaturity,
  Severity,
} from "../rules/core/rule.types";

export type QualityGrade = "A" | "B" | "C" | "D" | "F";

export type QualitySubscoreName =
  | "architecture"
  | "typeSafety"
  | "maintainability"
  | "testing"
  | "uiQuality"
  | "dataApiQuality"
  | "performance"
  | "configuration";

export type QualitySubscores = Record<QualitySubscoreName, number>;

export type SeverityWeightMap = Record<Severity, number>;

export type RuleConfidenceWeightMap = Record<RuleConfidence, number>;

export type MaturityWeightMap = Record<RuleMaturity, number>;

export type CategoryWeightMap = Record<RuleCategory, number>;

export type SubscoreCategoryMap = Record<QualitySubscoreName, RuleCategory[]>;

export type SubscoreBasePenaltyMap = Record<QualitySubscoreName, number>;

export type ScoringProfile = {
  severityWeight: SeverityWeightMap;
  confidenceWeight: RuleConfidenceWeightMap;
  maturityWeight: MaturityWeightMap;
  categoryWeight: CategoryWeightMap;
  subscoreCategoryMap: SubscoreCategoryMap;
  subscoreBasePenalty: SubscoreBasePenaltyMap;
  overallBasePenalty: number;
};

export type ScoringInput = {
  findings: Finding[];
  groupedFindings: GroupedFinding[];
  context: QualityScanContext;
};

export type FindingImpact = {
  findingId: string;
  ruleId: string;
  category: RuleCategory;
  severity: Severity;
  confidence: RuleConfidence;
  maturity: RuleMaturity;
  rawImpact: number;
  normalizedImpact: number;
  factors: {
    severityWeight: number;
    confidenceWeight: number;
    maturityWeight: number;
    categoryWeight: number;
    blastRadiusWeight: number;
  };
};

export type HealthScoreResult = {
  overallScore: number;
  grade: QualityGrade;
  subscores: QualitySubscores;
  details: {
    totalImpact: number;
    adjustedImpact: number;
    groupedNoiseReduction: number;
    projectSizeFactor: number;
    findingImpacts: FindingImpact[];
  };
};

export type SubscoreCalculationInput = {
  name: QualitySubscoreName;
  findings: Finding[];
  categories: RuleCategory[];
  profile: ScoringProfile;
  projectSizeFactor: number;
  basePenalty: number;
};

export type SubscoreCalculationResult = {
  name: QualitySubscoreName;
  score: number;
  categories: RuleCategory[];
  findingsConsidered: number;
  totalImpact: number;
  findingImpacts: FindingImpact[];
};
