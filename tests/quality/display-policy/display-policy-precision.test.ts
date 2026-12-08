/**
 * The measured half of the redesign.
 *
 * Every claim the display policy makes about a rule — this one is safe to draw
 * on a flowchart, this one is safe to show a buyer, these two are the same
 * problem — is a claim about behaviour, and behaviour is measurable. This file
 * runs the labelled corpus through a real scan and holds the policy to what it
 * finds.
 *
 * The thresholds are floors, not snapshots. A rule that improves passes; a
 * rule that regresses below the bar its policy depends on fails, and the fix
 * is either the rule or the policy — not the threshold.
 */
import { beforeAll, describe, expect, it } from "vitest";
import {
  allDisplayPolicyCases,
  buyerConsequenceCases,
  chartCandidateCases,
  duplicationCases,
  weakRuleCases,
} from "./display-policy-cases";
import { measureCorpus, type CorpusMeasurement } from "./display-policy-corpus";
import {
  FAMILY_EVIDENCE,
  RULE_FAMILIES,
  displayPolicyForRule,
} from "@procli/quality/rules/registry/display-policy";

let measurement: CorpusMeasurement;

beforeAll(async () => {
  measurement = await measureCorpus(allDisplayPolicyCases);
}, 300_000);

function subjectPath(caseId: string, subject: string): string {
  return `src/cases/${caseId}/${subject}`;
}

describe("labelled corpus", () => {
  it("covers every rule the policy promotes to the chart or to a buyer", () => {
    const measured = new Set(allDisplayPolicyCases.map((labelled) => labelled.ruleId));

    // Families are covered separately; what must be covered here is every rule
    // whose policy makes a claim about a person's attention.
    const promoted = [...measured].filter((ruleId) => {
      const policy = displayPolicyForRule(ruleId);
      return policy?.displayTier === "chart" || policy?.buyerVisible === true;
    });

    const unmeasuredPromotions = [
      "B-008",
      "D-002",
      "D-010",
      "U-015",
      "B-012",
      "B-013",
      "C-004",
      "D-006",
      "D-008",
      "R-016",
      "X-006",
    ].filter((ruleId) => !measured.has(ruleId));

    expect(unmeasuredPromotions).toEqual([]);
    expect(promoted.length).toBeGreaterThan(0);
  });

  it("labels both sides — a corpus of only positives measures nothing", () => {
    const positives = allDisplayPolicyCases.filter((c) => c.label === "positive").length;
    const negatives = allDisplayPolicyCases.filter((c) => c.label === "negative").length;

    expect(positives).toBeGreaterThan(0);
    expect(negatives).toBeGreaterThan(0);
  });

  it("explains every label", () => {
    for (const labelled of allDisplayPolicyCases) {
      expect(labelled.rationale.length, `${labelled.id} has no rationale`).toBeGreaterThan(20);
    }
  });
});

describe("chart-tier precision", () => {
  it("detects the defect in every positive case", () => {
    const misses: string[] = [];
    for (const labelled of chartCandidateCases) {
      if (labelled.label !== "positive") continue;
      const fired = measurement.rulesFiredByFile
        .get(subjectPath(labelled.id, labelled.subject))
        ?.has(labelled.ruleId);
      if (!fired) misses.push(`${labelled.ruleId} missed ${labelled.id}`);
    }

    expect(misses).toEqual([]);
  });

  it("stays silent on every negative case", () => {
    const falsePositives: string[] = [];
    for (const labelled of chartCandidateCases) {
      if (labelled.label !== "negative") continue;
      const fired = measurement.rulesFiredByFile
        .get(subjectPath(labelled.id, labelled.subject))
        ?.has(labelled.ruleId);
      if (fired) falsePositives.push(`${labelled.ruleId} fired on ${labelled.id}`);
    }

    // A false positive drawn on a flowchart is read as a defect in the route.
    // Nothing at chart tier gets to be wrong on idiomatic code.
    expect(falsePositives).toEqual([]);
  });

  it("measures precision 1.00 for every rule the policy puts on a chart", () => {
    for (const [ruleId, precision] of measurement.precisionByRule) {
      if (displayPolicyForRule(ruleId)?.displayTier !== "chart") continue;
      expect(precision.precision, `${ruleId} precision`).toBe(1);
      expect(precision.recall, `${ruleId} recall`).toBe(1);
    }
  });
});

describe("buyer-visible precision", () => {
  it("measures precision 1.00 for every buyer-visible rule", () => {
    for (const [ruleId, precision] of measurement.precisionByRule) {
      if (displayPolicyForRule(ruleId)?.buyerVisible !== true) continue;
      // A false positive shown to a non-engineer is a false claim they cannot
      // check against the code. This bar does not move.
      expect(precision.precision, `${ruleId} precision`).toBe(1);
      expect(precision.recall, `${ruleId} recall`).toBe(1);
    }
  });

  it("keeps the rules that failed the bar out of the buyer view", () => {
    // Recorded so a future change that promotes them has to explain itself.
    for (const ruleId of ["B-007", "U-014", "R-020"]) {
      expect(displayPolicyForRule(ruleId)?.buyerVisible, ruleId).toBe(false);
    }

    const b007 = measurement.precisionByRule.get("B-007");
    const u014 = measurement.precisionByRule.get("U-014");
    // B-007 and U-014 each fired on a component with explicit loading, empty
    // and error branches. If that stops being true, they become candidates.
    expect((b007?.precision ?? 1) < 1 || (u014?.precision ?? 1) < 1).toBe(true);
  });

  it("does not silence what it does not show a buyer", () => {
    // Every rule kept out of the buyer view is still detected and still
    // reaches an engineer. Omission from one surface is not suppression.
    for (const ruleId of ["B-007", "U-014"]) {
      expect(measurement.precisionByRule.get(ruleId)?.truePositives).toBeGreaterThan(0);
      const policy = displayPolicyForRule(ruleId);
      expect(policy?.defaultEnabled).toBe(true);
      expect(policy?.displayTier).not.toBe("off");
    }

    for (const labelled of buyerConsequenceCases) {
      expect(labelled.rationale.length).toBeGreaterThan(20);
    }
  });
});

describe("rules disabled by default", () => {
  it("fires on idiomatic code, or declares itself a guess", () => {
    for (const labelled of weakRuleCases) {
      const policy = displayPolicyForRule(labelled.ruleId);
      expect(policy?.defaultEnabled, `${labelled.ruleId} should be off by default`).toBe(false);
      expect(policy?.displayTier).toBe("off");
      expect(policy?.affectsScore).toBe(false);
    }
  });

  it("has at least one measured false positive backing the decision", () => {
    // M-006 fired on a function whose nesting mirrors a nested data structure.
    // The other five are off on their own declared confidence, which the
    // catalog says plainly rather than dressing up as measurement.
    const measured = weakRuleCases.filter((labelled) => {
      const precision = measurement.precisionByRule.get(labelled.ruleId);
      return precision !== undefined && precision.falsePositives > 0;
    });

    expect(measured.length).toBeGreaterThan(0);
  });
});

describe("rule families", () => {
  it("observes co-firing wherever the policy claims it", () => {
    for (const labelled of duplicationCases) {
      const policy = displayPolicyForRule(labelled.ruleId);
      const family = policy?.ruleFamily;
      if (!family || FAMILY_EVIDENCE[family] !== "co-fired") continue;

      const fired = measurement.rulesFiredByFile.get(
        subjectPath(labelled.id, labelled.subject),
      );
      const members = (RULE_FAMILIES[family] ?? []).filter((id) => fired?.has(id));

      expect(members.length, `${family} claims co-firing but only ${members} fired`)
        .toBeGreaterThanOrEqual(2);
    }
  });

  it("records the noise a single problem produces today", () => {
    // The measurement that motivates the whole redesign: one file containing
    // one problem draws findings from many unrelated rules. This is not a
    // threshold to defend — it is a number to watch, and it should go down.
    const oversized = duplicationCases.find((c) => c.id === "family-oversized-unit");
    expect(oversized).toBeDefined();

    const fired = measurement.rulesFiredByFile.get(
      subjectPath(oversized!.id, oversized!.subject),
    );
    expect(fired!.size).toBeGreaterThan(5);
  });
});
