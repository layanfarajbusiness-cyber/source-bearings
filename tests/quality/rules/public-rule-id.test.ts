import { describe, expect, it } from "vitest";

import {
  assertCanonicalPublicRuleId,
  isCanonicalPublicRuleId,
  isLegacyCompactRuleId,
  toPublicRuleId,
} from "@procli/quality/rules/public-rule-id";

describe("public rule ID contract", () => {
  it("accepts canonical dashed public rule IDs", () => {
    expect(isCanonicalPublicRuleId("A-001")).toBe(true);
    expect(isCanonicalPublicRuleId("E-001")).toBe(true);
    expect(isCanonicalPublicRuleId("G-001")).toBe(true);
    expect(isCanonicalPublicRuleId("M-001")).toBe(true);
    expect(isCanonicalPublicRuleId("P-001")).toBe(true);
    expect(isCanonicalPublicRuleId("R-001")).toBe(true);
    expect(isCanonicalPublicRuleId("T-001")).toBe(true);
    expect(isCanonicalPublicRuleId("U-001")).toBe(true);
    expect(isCanonicalPublicRuleId("X-001")).toBe(true);
  });

  it("detects legacy compact rule IDs", () => {
    expect(isLegacyCompactRuleId("G001")).toBe(true);
    expect(isLegacyCompactRuleId("M001")).toBe(true);
    expect(isLegacyCompactRuleId("P001")).toBe(true);
    expect(isLegacyCompactRuleId("T001")).toBe(true);
    expect(isLegacyCompactRuleId("X001")).toBe(true);
    expect(isLegacyCompactRuleId("U001")).toBe(true);
    expect(isLegacyCompactRuleId("R001")).toBe(true);
    expect(isLegacyCompactRuleId("S001")).toBe(true);
    expect(isLegacyCompactRuleId("E001")).toBe(true);
  });

  it("normalizes legacy compact IDs to canonical public IDs", () => {
    expect(toPublicRuleId("G001")).toBe("G-001");
    expect(toPublicRuleId("M001")).toBe("M-001");
    expect(toPublicRuleId("P001")).toBe("P-001");
    expect(toPublicRuleId("T001")).toBe("T-001");
    expect(toPublicRuleId("X001")).toBe("X-001");
    expect(toPublicRuleId("U001")).toBe("U-001");
    expect(toPublicRuleId("R001")).toBe("R-001");
    expect(toPublicRuleId("S001")).toBe("S-001");
    expect(toPublicRuleId("E001")).toBe("E-001");
  });

  it("does not change already canonical IDs", () => {
    expect(toPublicRuleId("A-001")).toBe("A-001");
    expect(toPublicRuleId("E-001")).toBe("E-001");
    expect(toPublicRuleId("X-001")).toBe("X-001");
  });

  it("normalizes case and whitespace defensively", () => {
    expect(toPublicRuleId(" g001 ")).toBe("G-001");
    expect(toPublicRuleId(" x-001 ")).toBe("X-001");
  });

  it("rejects non-canonical public IDs when strict assertion is used", () => {
    expect(() => assertCanonicalPublicRuleId("A-001")).not.toThrow();
    expect(() => assertCanonicalPublicRuleId("A001")).toThrow();
    expect(() => assertCanonicalPublicRuleId("AA-001")).toThrow();
    expect(() => assertCanonicalPublicRuleId("A-1")).toThrow();
    expect(() => assertCanonicalPublicRuleId("A-0001")).toThrow();
  });
});
