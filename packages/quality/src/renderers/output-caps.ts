export type QualityOutputMode = "default" | "details";

export type QualityOutputCaps = {
  startHereRecommendations: number;
  healthAreas: number;
  groupedFindings: number;
  exampleFilesPerGroup: number;
  relatedFindingsPerGroup: number;
  recommendations: number;
};

export const DEFAULT_QUALITY_OUTPUT_CAPS: QualityOutputCaps = {
  startHereRecommendations: 3,
  healthAreas: 3,
  groupedFindings: 8,
  exampleFilesPerGroup: 3,
  relatedFindingsPerGroup: 0,
  recommendations: 10,
};

export const DETAILS_QUALITY_OUTPUT_CAPS: QualityOutputCaps = {
  startHereRecommendations: 8,
  healthAreas: 8,
  groupedFindings: 25,
  exampleFilesPerGroup: 8,
  relatedFindingsPerGroup: 10,
  recommendations: 25,
};

export function getQualityOutputCaps(input: {
  details?: boolean;
  showEvidence?: boolean;
} = {}): QualityOutputCaps {
  return input.details === true || input.showEvidence === true
    ? DETAILS_QUALITY_OUTPUT_CAPS
    : DEFAULT_QUALITY_OUTPUT_CAPS;
}

export function capList<T>(items: T[] | undefined, limit: number): T[] {
  if (!Array.isArray(items)) return [];
  if (!Number.isFinite(limit) || limit < 0) return [];
  return items.slice(0, Math.floor(limit));
}

export function hiddenCount(total: number, shown: number): number {
  return Math.max(0, total - shown);
}
