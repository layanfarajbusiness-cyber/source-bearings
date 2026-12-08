import type {
  RulePerformanceBudget,
  RulePerformanceProfile,
  RulePerformanceRating,
  RulePerformanceSummary,
} from "./rule-performance.types";
import { DEFAULT_RULE_PERFORMANCE_BUDGET } from "./rule-performance.types";

type RuleExecutionLike = {
  ok?: boolean;
  ruleId?: string;
  ruleName?: string;
  category?: string;
  findings?: unknown[];
  error?: string;
  durationMs?: number;
};

export function rateRulePerformance(
  durationMs: number,
  budget: RulePerformanceBudget = DEFAULT_RULE_PERFORMANCE_BUDGET,
): RulePerformanceRating {
  if (durationMs >= budget.criticalMs) return "critical";
  if (durationMs >= budget.slowMs) return "slow";
  if (durationMs >= budget.moderateMs) return "moderate";
  return "fast";
}

export function createRulePerformanceProfile(
  result: RuleExecutionLike,
  budget: RulePerformanceBudget = DEFAULT_RULE_PERFORMANCE_BUDGET,
): RulePerformanceProfile {
  const durationMs = normalizeDuration(result.durationMs);

  return {
    ruleId: normalizeText(result.ruleId, "unknown"),
    ruleName: normalizeText(result.ruleName, normalizeText(result.ruleId, "unknown")),
    category: normalizeText(result.category, "uncategorized"),
    durationMs,
    findingCount: Array.isArray(result.findings) ? result.findings.length : 0,
    ok: result.ok !== false,
    error: normalizeOptionalText(result.error),
    rating: rateRulePerformance(durationMs, budget),
  };
}

export function createRulePerformanceProfiles(
  results: RuleExecutionLike[] = [],
  budget: RulePerformanceBudget = DEFAULT_RULE_PERFORMANCE_BUDGET,
): RulePerformanceProfile[] {
  return results.map((result) => createRulePerformanceProfile(result, budget));
}

export function summarizeRulePerformance(
  profiles: RulePerformanceProfile[] = [],
  budget: RulePerformanceBudget = DEFAULT_RULE_PERFORMANCE_BUDGET,
): RulePerformanceSummary {
  const sorted = [...profiles].sort((a, b) => {
    if (b.durationMs !== a.durationMs) return b.durationMs - a.durationMs;
    return a.ruleId.localeCompare(b.ruleId);
  });

  return {
    totalDurationMs: sorted.reduce((total, profile) => total + profile.durationMs, 0),
    profiledRules: sorted.length,
    slowRules: sorted.filter((profile) => profile.rating === "slow").length,
    criticalRules: sorted.filter((profile) => profile.rating === "critical").length,
    slowestRules: sorted.slice(0, Math.max(0, budget.maxSlowestRules)),
  };
}

function normalizeDuration(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.round(value));
}

function normalizeText(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

function normalizeOptionalText(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}
