import { describe, expect, it } from "vitest";
import {
  DEFAULT_QUALITY_SCAN_MODE,
  getQualityScanModeProfile,
  getQualityScanModes,
  isQualityScanMode,
  normalizeQualityScanMode,
} from "@procli/quality/modes/quality-scan-mode";

describe("quality scan modes", () => {
  it("normalizes supported scan modes", () => {
    expect(normalizeQualityScanMode("quick")).toBe("quick");
    expect(normalizeQualityScanMode("standard")).toBe("standard");
    expect(normalizeQualityScanMode("deep")).toBe("deep");
  });

  it("falls back to standard for invalid mode values", () => {
    expect(DEFAULT_QUALITY_SCAN_MODE).toBe("standard");
    expect(normalizeQualityScanMode(undefined)).toBe("standard");
    expect(normalizeQualityScanMode("fast")).toBe("standard");
    expect(normalizeQualityScanMode("")).toBe("standard");
  });

  it("returns stable mode list", () => {
    expect(getQualityScanModes()).toEqual(["quick", "standard", "deep"]);
  });

  it("detects valid scan modes", () => {
    expect(isQualityScanMode("quick")).toBe(true);
    expect(isQualityScanMode("standard")).toBe(true);
    expect(isQualityScanMode("deep")).toBe(true);
    expect(isQualityScanMode("beta")).toBe(false);
  });

  it("quick and standard modes exclude calibration-risk rules by default", () => {
    const quick = getQualityScanModeProfile("quick");
    const standard = getQualityScanModeProfile("standard");
    const deep = getQualityScanModeProfile("deep");

    expect(quick.includeExperimental).toBe(false);
    expect(quick.includeNeedsCalibration).toBe(false);
    expect(quick.includeExcludedFromBeta).toBe(false);

    expect(standard.includeNeedsCalibration).toBe(false);
    expect(deep.includeExperimental).toBe(true);
    expect(deep.includeExcludedFromBeta).toBe(true);
  });

  it("profiles expose performance budget hints", () => {
    for (const mode of getQualityScanModes()) {
      const profile = getQualityScanModeProfile(mode);

      expect(profile.mode).toBe(mode);
      expect(profile.maxSlowRules).toBeGreaterThan(0);
      expect(profile.maxCriticalRules).toBeGreaterThan(0);
      expect(profile.description.length).toBeGreaterThan(20);
    }
  });
});
