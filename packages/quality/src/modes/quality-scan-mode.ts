import type {
  QualityScanMode,
  QualityScanModeProfile,
} from "./quality-scan-mode.types";
const THRESHOLD_12 = 12;
const THRESHOLD_20 = 20;
const THRESHOLD_30 = 30;
const THRESHOLD_50 = 50;

const STANDARD_TEXT = "standard";

export const DEFAULT_QUALITY_SCAN_MODE: QualityScanMode = STANDARD_TEXT;

const SCAN_MODE_PROFILES: Record<QualityScanMode, QualityScanModeProfile> = {
  quick: {
    mode: "quick",
    includeExperimental: false,
    includeNeedsCalibration: false,
    includeExcludedFromBeta: false,
    maxSlowRules: 5,
    maxCriticalRules: 3,
    description:
      "Fast feedback mode. Runs the safest low-noise rules and avoids heavier heuristic diagnostics.",
  },
  standard: {
    mode: STANDARD_TEXT,
    includeExperimental: false,
    includeNeedsCalibration: false,
    includeExcludedFromBeta: false,
    maxSlowRules: THRESHOLD_20,
    maxCriticalRules: THRESHOLD_12,
    description:
      "Default trust-first mode. Runs low-noise rules and keeps heuristic diagnostics out of the main user output.",
  },
  deep: {
    mode: "deep",
    includeExperimental: true,
    includeNeedsCalibration: true,
    includeExcludedFromBeta: true,
    maxSlowRules: THRESHOLD_50,
    maxCriticalRules: THRESHOLD_30,
    description:
      "Deep diagnostic mode. Runs broader and noisier analysis for investigation and engine tuning.",
  },
};

export function normalizeQualityScanMode(value: unknown): QualityScanMode {
  if (value === "quick" || value === STANDARD_TEXT || value === "deep") {
    return value;
  }

  return DEFAULT_QUALITY_SCAN_MODE;
}

export function getQualityScanModeProfile(
  mode: unknown,
): QualityScanModeProfile {
  return SCAN_MODE_PROFILES[normalizeQualityScanMode(mode)];
}

export function getQualityScanModes(): QualityScanMode[] {
  return ["quick", STANDARD_TEXT, "deep"];
}

export function isQualityScanMode(value: unknown): value is QualityScanMode {
  return value === "quick" || value === STANDARD_TEXT || value === "deep";
}
