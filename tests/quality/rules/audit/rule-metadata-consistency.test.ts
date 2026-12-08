import { describe, expect, it } from "vitest";
import { getDefaultQualityRules } from "@procli/quality/rules/registry/default-quality-rules";
import {
  RULE_CATEGORIES,
  RULE_CONFIDENCES,
  RULE_MATURITIES,
  RULE_SEVERITIES,
} from "@procli/quality/rules/core/rule.types";

describe("rule metadata consistency", () => {
  it("all default rules have valid core metadata", () => {
    const rules = getDefaultQualityRules();
    const ids = new Set<string>();

    expect(rules.length).toBeGreaterThan(0);

    for (const rule of rules) {
      expect(rule.id, "rule id").toMatch(/^[A-Z]-\d{3}$/);
      expect(ids.has(rule.id), `duplicate rule id: ${rule.id}`).toBe(false);
      ids.add(rule.id);

      expect(rule.name.trim(), `${rule.id} name`).not.toBe("");
      expect(RULE_CATEGORIES, `${rule.id} category`).toContain(rule.category);
      expect(RULE_SEVERITIES, `${rule.id} severity`).toContain(rule.defaultSeverity);
      expect(RULE_CONFIDENCES, `${rule.id} confidence`).toContain(rule.defaultConfidence);
      expect(RULE_MATURITIES, `${rule.id} maturity`).toContain(rule.maturity);

      expect(typeof rule.requiresAst, `${rule.id} requiresAst`).toBe("boolean");
      expect(typeof rule.supportsSingleFile, `${rule.id} supportsSingleFile`).toBe("boolean");
      expect(typeof rule.supportsCrossFile, `${rule.id} supportsCrossFile`).toBe("boolean");
      expect(typeof rule.detect, `${rule.id} detect`).toBe("function");

      expect(rule.docs.whyItMatters.trim(), `${rule.id} whyItMatters`).not.toBe("");
      expect(rule.docs.goodPattern.trim(), `${rule.id} goodPattern`).not.toBe("");
      expect(rule.docs.badPattern.trim(), `${rule.id} badPattern`).not.toBe("");
    }
  });
});
