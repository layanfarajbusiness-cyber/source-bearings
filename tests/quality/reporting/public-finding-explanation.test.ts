import { describe, expect, it } from "vitest";
import {
  assertValidPublicFindingExplanation,
  containsGenericWeakGuidance,
  createPublicFindingExplanation,
  validatePublicFindingExplanation,
} from "@procli/quality/reporting/public-finding-explanation";

const validExplanation = {
  problem:
    "This detector file is above the maintainable-size threshold and mixes multiple responsibilities.",
  evidence: [
    "The file has 1,298 lines and combines signal detection, risk mapping, summary building, and legacy compatibility.",
  ],
  whyItMatters:
    "Large detector files are harder to review safely because one change can alter detection accuracy and false-positive behavior.",
  recommendedFix:
    "Extract legacy compatibility helpers first, then rerun detector tests before moving summary builders.",
  safeFixOrder: [
    "Move legacy compatibility helpers into a focused module.",
    "Run the detector tests after the extraction.",
    "Only then extract summary-building helpers.",
  ],
  doNotDo: [
    "Do not change detection behavior while moving code.",
    "Do not split several detector responsibilities in one unverified commit.",
  ],
  confidence: "high" as const,
  falsePositiveGuidance:
    "Suppress only if the file is intentionally generated or if ownership requires a single consolidated detector module.",
  expectedResult:
    "The large-file finding should disappear or downgrade after the file drops below the configured threshold.",
};

describe("public finding explanation contract", () => {
  it("accepts a complete rule-specific explanation", () => {
    const result = validatePublicFindingExplanation(validExplanation);

    expect(result).toEqual({
      ok: true,
      issues: [],
    });
  });

  it("normalizes explanation text without mutating the contract shape", () => {
    const explanation = createPublicFindingExplanation({
      ...validExplanation,
      problem: "  This detector file is too large.   ",
      evidence: ["  1,298 lines.  ", "1,298 lines."],
    });

    expect(explanation.problem).toBe("This detector file is too large.");
    expect(explanation.evidence).toEqual(["1,298 lines."]);
  });

  it("rejects missing evidence and missing safe repair guidance", () => {
    const result = validatePublicFindingExplanation({
      problem: "Large file risk.",
      whyItMatters: "This increases regression risk.",
      recommendedFix: "Extract one responsibility at a time.",
      confidence: "high",
    });

    expect(result.ok).toBe(false);
    expect(result.issues.map((issue) => issue.field)).toEqual(
      expect.arrayContaining(["evidence", "safeFixOrder", "doNotDo"]),
    );
  });

  it("rejects generic fallback guidance", () => {
    const result = validatePublicFindingExplanation({
      ...validExplanation,
      recommendedFix: "Fix the shown examples first, then rerun the scan before expanding the cleanup.",
    });

    expect(result.ok).toBe(false);
    expect(result.issues).toContainEqual({
      field: "recommendedFix",
      message:
        "recommendedFix uses generic weak guidance instead of rule-specific guidance.",
    });
  });

  it("detects weak generic phrases directly", () => {
    expect(
      containsGenericWeakGuidance(
        "The scanner found a repeated quality risk that should be reviewed and fixed deliberately.",
      ),
    ).toBe(true);

    expect(
      containsGenericWeakGuidance(
        "Extract legacy compatibility helpers first, then rerun detector tests.",
      ),
    ).toBe(false);
  });

  it("throws when an explanation violates the public contract", () => {
    expect(() =>
      assertValidPublicFindingExplanation({
        problem: "Too vague.",
      }),
    ).toThrow("Invalid public finding explanation");
  });
  it("does not reject rule-specific explicit type guidance as generic", () => {
    expect(
      containsGenericWeakGuidance(
        "Add explicit parameter and return types to the exported function or public callback. Keep the implementation unchanged and verify TypeScript still passes.",
      ),
    ).toBe(false);
  });

});
