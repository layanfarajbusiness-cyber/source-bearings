import { describe, expect, it } from "vitest";
import { addPublicExplanationsToGroupedFindings } from "@procli/quality/reporting/grouped-finding-public-explanations";
import type { GroupedFinding } from "@procli/quality/findings/finding.types";

describe("grouped finding public explanations", () => {
  it("adds public explanation data to grouped M-001 findings", () => {
    const groups = [
      {
        title: "Source file is too large (M-001)",
        ruleId: "M-001",
        category: "maintainability",
        severity: "warning",
        count: 17,
      },
    ] as unknown as GroupedFinding[];

    const [group] = addPublicExplanationsToGroupedFindings(groups);
    const record = group as unknown as Record<string, unknown>;
    const explanation = record.publicExplanation as Record<string, unknown>;

    expect(explanation.problem).toContain("large enough");
    expect(explanation.evidence).toEqual(
      expect.arrayContaining([
        expect.stringContaining("17 files"),
      ]),
    );
    expect(explanation.recommendedFix).toContain("Split the file by responsibility");
    expect(explanation.safeFixOrder).toEqual(
      expect.arrayContaining([
        expect.stringContaining("Extract constants, types, and pure helper functions first"),
      ]),
    );
    expect(explanation.doNotDo).toEqual(
      expect.arrayContaining([
        expect.stringContaining("Do not rewrite behavior while splitting"),
      ]),
    );
  });

  it("preserves existing public explanations", () => {
    const existing = {
      problem: "Existing explanation",
    };

    const groups = [
      {
        title: "Source file is too large",
        publicExplanation: existing,
      },
    ] as unknown as GroupedFinding[];

    const [group] = addPublicExplanationsToGroupedFindings(groups);
    const record = group as unknown as Record<string, unknown>;

    expect(record.publicExplanation).toBe(existing);
  });
});
