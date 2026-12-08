import type {
  RulePerformanceProfile,
  RulePerformanceSummary,
} from "./rule-performance.types";

const EXTRA_LARGE_TEXT = "extra-large";
const THRESHOLD_20 = 20;
const THRESHOLD_35 = 35;
const THRESHOLD_150 = 150;
const THRESHOLD_600 = 600;
const THRESHOLD_750 = 750;

export type ScanSizeClass = "small" | "medium" | "large" | "extra-large";

export type ScanPerformanceBudget = {
  sizeClass: ScanSizeClass;
  maxDurationMs: number;
  maxFiles: number;
  maxLines: number;
  maxSlowRules: number;
  maxCriticalRules: number;
  maxSingleRuleDurationMs: number;
};

export type ScanPerformanceProfileInput = {
  durationMs?: number;
  scannedFiles?: number;
  totalLines?: number;
  rulePerformance?: RulePerformanceSummary;
};

export type ScanPerformanceProfile = {
  sizeClass: ScanSizeClass;
  durationMs: number;
  budgetMs: number;
  scannedFiles: number;
  totalLines: number;
  budgetStatus: "within-budget" | "over-budget";
  slowestRules: RulePerformanceProfile[];
  rulePerformance?: RulePerformanceSummary;
};

export type ScanPerformanceBudgetViolation = {
  code:
    | "SCAN_DURATION_EXCEEDED"
    | "SLOW_RULE_COUNT_EXCEEDED"
    | "CRITICAL_RULE_COUNT_EXCEEDED"
    | "SINGLE_RULE_DURATION_EXCEEDED";
  message: string;
  actual: number;
  limit: number;
  rule?: RulePerformanceProfile;
};

export type ScanPerformanceBudgetResult = {
  ok: boolean;
  profile: ScanPerformanceProfile;
  budget: ScanPerformanceBudget;
  violations: ScanPerformanceBudgetViolation[];
};

export const SCAN_PERFORMANCE_BUDGETS: Record<ScanSizeClass, ScanPerformanceBudget> = {
  small: {
    sizeClass: "small",
    maxFiles: THRESHOLD_150,
    maxLines: 25_000,
    maxDurationMs: 5_000,
    maxSlowRules: 5,
    maxCriticalRules: 0,
    maxSingleRuleDurationMs: THRESHOLD_750,
  },
  medium: {
    sizeClass: "medium",
    maxFiles: THRESHOLD_600,
    maxLines: 120_000,
    maxDurationMs: 15_000,
    maxSlowRules: 10,
    maxCriticalRules: 1,
    maxSingleRuleDurationMs: 1_500,
  },
  large: {
    sizeClass: "large",
    maxFiles: 1_500,
    maxLines: 400_000,
    maxDurationMs: 60_000,
    maxSlowRules: THRESHOLD_20,
    maxCriticalRules: 3,
    maxSingleRuleDurationMs: 3_000,
  },
  [EXTRA_LARGE_TEXT]: {
    sizeClass: EXTRA_LARGE_TEXT,
    maxFiles: Number.POSITIVE_INFINITY,
    maxLines: Number.POSITIVE_INFINITY,
    maxDurationMs: 120_000,
    maxSlowRules: THRESHOLD_35,
    maxCriticalRules: 5,
    maxSingleRuleDurationMs: 5_000,
  },
};

export function classifyScanSize(input: {
  scannedFiles?: number;
  totalLines?: number;
}): ScanSizeClass {
  const scannedFiles = normalizeCount(input.scannedFiles);
  const totalLines = normalizeCount(input.totalLines);

  if (scannedFiles <= SCAN_PERFORMANCE_BUDGETS.small.maxFiles && totalLines <= SCAN_PERFORMANCE_BUDGETS.small.maxLines) {
    return "small";
  }

  if (scannedFiles <= SCAN_PERFORMANCE_BUDGETS.medium.maxFiles && totalLines <= SCAN_PERFORMANCE_BUDGETS.medium.maxLines) {
    return "medium";
  }

  if (scannedFiles <= SCAN_PERFORMANCE_BUDGETS.large.maxFiles && totalLines <= SCAN_PERFORMANCE_BUDGETS.large.maxLines) {
    return "large";
  }

  return EXTRA_LARGE_TEXT;
}

export function getScanPerformanceBudget(sizeClass: ScanSizeClass): ScanPerformanceBudget {
  return SCAN_PERFORMANCE_BUDGETS[sizeClass] ?? SCAN_PERFORMANCE_BUDGETS.medium;
}

export function createScanPerformanceProfile(
  input: ScanPerformanceProfileInput,
): ScanPerformanceProfile {
  const durationMs = normalizeDuration(input.durationMs);
  const scannedFiles = normalizeCount(input.scannedFiles);
  const totalLines = normalizeCount(input.totalLines);
  const sizeClass = classifyScanSize({ scannedFiles, totalLines });
  const budget = getScanPerformanceBudget(sizeClass);

  return {
    sizeClass,
    durationMs,
    budgetMs: budget.maxDurationMs,
    scannedFiles,
    totalLines,
    budgetStatus: durationMs > budget.maxDurationMs ? "over-budget" : "within-budget",
    slowestRules: input.rulePerformance?.slowestRules ?? [],
    rulePerformance: input.rulePerformance,
  };
}

export function checkScanPerformanceBudget(
  input: ScanPerformanceProfileInput,
): ScanPerformanceBudgetResult {
  const profile = createScanPerformanceProfile(input);
  const budget = getScanPerformanceBudget(profile.sizeClass);
  const violations: ScanPerformanceBudgetViolation[] = [];

  if (profile.durationMs > budget.maxDurationMs) {
    violations.push({
      code: "SCAN_DURATION_EXCEEDED",
      message: `Quality scan took ${profile.durationMs}ms for a ${profile.sizeClass} repo, above the ${budget.maxDurationMs}ms budget.`,
      actual: profile.durationMs,
      limit: budget.maxDurationMs,
    });
  }

  const rulePerformance = input.rulePerformance;

  if (rulePerformance) {
    if (rulePerformance.slowRules > budget.maxSlowRules) {
      violations.push({
        code: "SLOW_RULE_COUNT_EXCEEDED",
        message: `Quality scan had ${rulePerformance.slowRules} slow rules, above the ${budget.maxSlowRules} rule budget for a ${profile.sizeClass} repo.`,
        actual: rulePerformance.slowRules,
        limit: budget.maxSlowRules,
      });
    }

    if (rulePerformance.criticalRules > budget.maxCriticalRules) {
      violations.push({
        code: "CRITICAL_RULE_COUNT_EXCEEDED",
        message: `Quality scan had ${rulePerformance.criticalRules} critical-speed rules, above the ${budget.maxCriticalRules} rule budget for a ${profile.sizeClass} repo.`,
        actual: rulePerformance.criticalRules,
        limit: budget.maxCriticalRules,
      });
    }

    for (const rule of rulePerformance.slowestRules) {
      if (rule.durationMs > budget.maxSingleRuleDurationMs) {
        violations.push({
          code: "SINGLE_RULE_DURATION_EXCEEDED",
          message: `Rule ${rule.ruleId} took ${rule.durationMs}ms, above the ${budget.maxSingleRuleDurationMs}ms single-rule budget for a ${profile.sizeClass} repo.`,
          actual: rule.durationMs,
          limit: budget.maxSingleRuleDurationMs,
          rule,
        });
      }
    }
  }

  return {
    ok: violations.length === 0,
    profile,
    budget,
    violations,
  };
}

function normalizeDuration(value: unknown): number {
  return normalizeCount(value);
}

function normalizeCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return 0;
  return Math.floor(value);
}
