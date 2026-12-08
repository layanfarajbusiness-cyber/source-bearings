export type QualityScanMode = "quick" | "standard" | "deep";

export type QualityScanModeProfile = {
  mode: QualityScanMode;
  includeExperimental: boolean;
  includeNeedsCalibration: boolean;
  includeExcludedFromBeta: boolean;
  maxSlowRules: number;
  maxCriticalRules: number;
  description: string;
};
