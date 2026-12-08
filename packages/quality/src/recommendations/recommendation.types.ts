import type { Finding } from "../findings/finding.types";
import type { QualitySubscoreName } from "../scoring/scoring.types";

const MAINTAINABILITY_TEXT = "maintainability";
const CONFIGURATION_TEXT = "configuration";
const ARCHITECTURE_TEXT = "architecture";
const PERFORMANCE_TEXT = "performance";

export type Recommendation = {
  priority: number;
  title: string;
  reason: string;
  relatedFindingIds: string[];
};

export type RecommendationSeverity =
  | "urgent"
  | "high"
  | "medium"
  | "low";

export type RecommendationArea =
  | "architecture"
  | "testing"
  | "type-safety"
  | "ui-quality"
  | "data-api-quality"
  | "performance"
  | "configuration"
  | "maintainability"
  | "cleanup";

export type RecommendationActionType =
  | "fix"
  | "review"
  | "add-tests"
  | "refactor"
  | "document"
  | "standardize"
  | "defer";

export type DetailedRecommendation = Recommendation & {
  area: RecommendationArea;
  severity: RecommendationSeverity;
  actionType: RecommendationActionType;
  expectedBenefit: string;
  suggestedFirstStep: string;
};

export type RecommendationContext = {
  score: number;
  weakSubscores: QualitySubscoreName[];
  hasCriticalFindings: boolean;
  hasBaseline?: boolean;
};

export type BuildRecommendationFromFindingsInput = {
  title: string;
  reason: string;
  findings: Finding[];
  priority?: number;
};

export type RecommendationSortInput = {
  recommendations: Recommendation[];
  maxItems?: number;
};

export function createRecommendation(
  input: BuildRecommendationFromFindingsInput,
): Recommendation {
  return {
    priority: input.priority ?? 0,
    title: input.title,
    reason: input.reason,
    relatedFindingIds: uniqueFindingIds(input.findings),
  };
}

export function createDetailedRecommendation(
  input: DetailedRecommendation,
): DetailedRecommendation {
  return {
    ...input,
    relatedFindingIds: uniqueSorted(input.relatedFindingIds),
  };
}

export function hasRecommendationFindings(
  recommendation: Recommendation,
): boolean {
  return recommendation.relatedFindingIds.length > 0;
}

export function sortRecommendations(
  input: RecommendationSortInput,
): Recommendation[] {
  const sorted = [...input.recommendations].sort((left, right) => {
    if (left.priority !== right.priority) {
      return left.priority - right.priority;
    }

    return left.title.localeCompare(right.title);
  });

  if (input.maxItems === undefined) {
    return sorted;
  }

  return sorted.slice(0, Math.max(0, input.maxItems));
}

export function renumberRecommendations(
  recommendations: Recommendation[],
): Recommendation[] {
  return recommendations.map((recommendation, index) => ({
    ...recommendation,
    priority: index + 1,
  }));
}

export function dedupeRecommendationsByTitle(
  recommendations: Recommendation[],
): Recommendation[] {
  const byTitle = new Map<string, Recommendation>();

  for (const recommendation of recommendations) {
    const key = normalizeRecommendationTitle(recommendation.title);
    const existing = byTitle.get(key);

    if (!existing) {
      byTitle.set(key, {
        ...recommendation,
        relatedFindingIds: uniqueSorted(recommendation.relatedFindingIds),
      });
      continue;
    }

    byTitle.set(key, {
      ...existing,
      priority: Math.min(existing.priority, recommendation.priority),
      relatedFindingIds: uniqueSorted([
        ...existing.relatedFindingIds,
        ...recommendation.relatedFindingIds,
      ]),
    });
  }

  return [...byTitle.values()];
}

export function normalizeRecommendations(
  recommendations: Recommendation[],
): Recommendation[] {
  return renumberRecommendations(
    sortRecommendations({
      recommendations: dedupeRecommendationsByTitle(
        recommendations.filter(hasRecommendationFindings),
      ),
    }),
  );
}

export function getRecommendationSeverityFromPriority(
  priority: number,
): RecommendationSeverity {
  if (priority <= 1) {
    return "urgent";
  }

  if (priority <= 3) {
    return "high";
  }

  if (priority <= 6) {
    return "medium";
  }

  return "low";
}

export function getRecommendationAreaFromSubscore(
  subscore: QualitySubscoreName,
): RecommendationArea {
  switch (subscore) {
    case ARCHITECTURE_TEXT:
      return ARCHITECTURE_TEXT;

    case "typeSafety":
      return "type-safety";

    case MAINTAINABILITY_TEXT:
      return MAINTAINABILITY_TEXT;

    case "testing":
      return "testing";

    case "uiQuality":
      return "ui-quality";

    case "dataApiQuality":
      return "data-api-quality";

    case PERFORMANCE_TEXT:
      return PERFORMANCE_TEXT;

    case CONFIGURATION_TEXT:
      return CONFIGURATION_TEXT;

    default:
      return assertNeverSubscore(subscore);
  }
}

export function uniqueFindingIds(findings: Finding[]): string[] {
  return uniqueSorted(findings.map((finding) => finding.id));
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right));
}

function normalizeRecommendationTitle(title: string): string {
  return title.trim().replace(/\s+/g, " ").toLowerCase();
}

function assertNeverSubscore(value: never): never {
  throw new Error(`Unsupported recommendation subscore: ${String(value)}`);
}
