const THRESHOLD_25 = 25;
const THRESHOLD_100 = 100;
const THRESHOLD_250 = 250;

export type RulePerformanceRating = "fast" | "moderate" | "slow" | "critical";

export type RulePerformanceProfile = {
  ruleId: string;
  ruleName: string;
  category: string;
  durationMs: number;
  findingCount: number;
  ok: boolean;
  error?: string;
  rating: RulePerformanceRating;
};

export type RulePerformanceSummary = {
  totalDurationMs: number;
  profiledRules: number;
  slowRules: number;
  criticalRules: number;
  slowestRules: RulePerformanceProfile[];
};

export type RulePerformanceBudget = {
  moderateMs: number;
  slowMs: number;
  criticalMs: number;
  maxSlowestRules: number;
};

export const DEFAULT_RULE_PERFORMANCE_BUDGET: RulePerformanceBudget = {
  moderateMs: THRESHOLD_25,
  slowMs: THRESHOLD_100,
  criticalMs: THRESHOLD_250,
  maxSlowestRules: 10,
};
