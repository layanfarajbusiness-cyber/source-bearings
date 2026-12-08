import { describe, expect, it } from "vitest";
import { getDefaultQualityRules } from "@procli/quality/rules/registry/default-quality-rules";
import { selectQualityRules } from "@procli/quality/rules/selection/beta-rule-selection";
import { getQualityScanModeProfile } from "@procli/quality/modes/quality-scan-mode";

describe("quality scan mode rule selection", () => {
  it("quick mode excludes needs-calibration and beta-excluded rules", () => {
    const profile = getQualityScanModeProfile("quick");

    const result = selectQualityRules(getDefaultQualityRules(), {
      mode: "beta",
      includeNeedsCalibration: profile.includeNeedsCalibration,
      includeExcludedFromBeta: profile.includeExcludedFromBeta,
    });

    const excludedRuleIds = result.excluded.map((item) => item.rule.id);

    expect(profile.includeNeedsCalibration).toBe(false);
    expect(excludedRuleIds).toContain("E-009");
    expect(excludedRuleIds).toContain("E-018");
  });

  it("standard mode excludes needs-calibration and beta-excluded rules", () => {
    const profile = getQualityScanModeProfile("standard");

    const result = selectQualityRules(getDefaultQualityRules(), {
      mode: "beta",
      includeNeedsCalibration: profile.includeNeedsCalibration,
      includeExcludedFromBeta: profile.includeExcludedFromBeta,
    });

    const excludedRuleIds = result.excluded.map((item) => item.rule.id);

    expect(profile.includeNeedsCalibration).toBe(false);
    expect(excludedRuleIds).toContain("B-012");
    expect(excludedRuleIds).toContain("B-013");
    expect(excludedRuleIds).toContain("R-016");
    expect(excludedRuleIds).toContain("E-009");
    expect(excludedRuleIds).toContain("E-018");

    expect(result.selected.length).toBeGreaterThan(0);
    expect(result.excluded.length).toBeGreaterThan(0);

    for (const item of result.selectedWithAudit) {
      expect(item.audit.betaReadiness).toBe("ready");
    }

    for (const item of result.excluded) {
      expect(item.audit.betaReadiness).not.toBe("ready");
    }
  });

  it("deep mode can include beta-excluded diagnostic rules", () => {
    const profile = getQualityScanModeProfile("deep");

    const result = selectQualityRules(getDefaultQualityRules(), {
      mode: "full",
      includeNeedsCalibration: profile.includeNeedsCalibration,
      includeExcludedFromBeta: profile.includeExcludedFromBeta,
    });

    const excludedRuleIds = result.excluded.map((item) => item.rule.id);

    expect(profile.includeExperimental).toBe(true);
    expect(profile.includeExcludedFromBeta).toBe(true);
    expect(excludedRuleIds).not.toContain("B-012");
    expect(excludedRuleIds).not.toContain("B-013");
    expect(excludedRuleIds).not.toContain("R-016");
  });
});
