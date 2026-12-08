import type {
  RulePerformanceProfile,
  RulePerformanceSummary,
} from "./rule-performance.types";

export type PerformanceBudgetGateInput = {
  summary: RulePerformanceSummary;
  maxTotalDurationMs?: number;
  maxCriticalRules?: number;
  maxSlowRules?: number;
  maxSingleRuleDurationMs?: number;
};

export type PerformanceBudgetGateViolation = {
  code:
    | "TOTAL_DURATION_EXCEEDED"
    | "CRITICAL_RULE_COUNT_EXCEEDED"
    | "SLOW_RULE_COUNT_EXCEEDED"
    | "SINGLE_RULE_DURATION_EXCEEDED";
  message: string;
  actual: number;
  limit: number;
  rule?: RulePerformanceProfile;
};

export type PerformanceBudgetGateResult = {
  ok: boolean;
  violations: PerformanceBudgetGateViolation[];
};

export function checkPerformanceBudget(
  input: PerformanceBudgetGateInput,
): PerformanceBudgetGateResult {
  const maxTotalDurationMs = normalizeLimit(input.maxTotalDurationMs, 10_000);
  const maxCriticalRules = normalizeLimit(input.maxCriticalRules, 10);
  const maxSlowRules = normalizeLimit(input.maxSlowRules, 20);
  const maxSingleRuleDurationMs = normalizeLimit(
    input.maxSingleRuleDurationMs,
    2_000,
  );

  const violations: PerformanceBudgetGateViolation[] = [];

  if (input.summary.totalDurationMs > maxTotalDurationMs) {
    violations.push({
      code: "TOTAL_DURATION_EXCEEDED",
      message: `Rule execution took ${input.summary.totalDurationMs}ms, above the ${maxTotalDurationMs}ms budget.`,
      actual: input.summary.totalDurationMs,
      limit: maxTotalDurationMs,
    });
  }

  if (input.summary.criticalRules > maxCriticalRules) {
    violations.push({
      code: "CRITICAL_RULE_COUNT_EXCEEDED",
      message: `There are ${input.summary.criticalRules} critical-speed rules, above the ${maxCriticalRules} rule budget.`,
      actual: input.summary.criticalRules,
      limit: maxCriticalRules,
    });
  }

  if (input.summary.slowRules > maxSlowRules) {
    violations.push({
      code: "SLOW_RULE_COUNT_EXCEEDED",
      message: `There are ${input.summary.slowRules} slow or critical rules, above the ${maxSlowRules} rule budget.`,
      actual: input.summary.slowRules,
      limit: maxSlowRules,
    });
  }

  for (const rule of input.summary.slowestRules) {
    if (rule.durationMs > maxSingleRuleDurationMs) {
      violations.push({
        code: "SINGLE_RULE_DURATION_EXCEEDED",
        message: `Rule ${rule.ruleId} took ${rule.durationMs}ms, above the ${maxSingleRuleDurationMs}ms single-rule budget.`,
        actual: rule.durationMs,
        limit: maxSingleRuleDurationMs,
        rule,
      });
    }
  }

  return {
    ok: violations.length === 0,
    violations,
  };
}

function normalizeLimit(value: number | undefined, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return fallback;
  }

  return Math.floor(value);
}
