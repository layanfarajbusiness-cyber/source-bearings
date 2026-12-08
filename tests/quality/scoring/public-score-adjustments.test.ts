import { describe, expect, it } from "vitest";
import {
  adjustPublicSubscoresForGroups,
  groupBelongsToPublicScoreArea,
} from "@procli/quality/scoring/public-score-adjustments";

describe("public score adjustments", () => {
  it("does not let maintainability findings bleed into configuration or performance", () => {
    const group = {
      key: "maintainability:M-001:Source file is too large",
      title: "Source file is too large (M-001)",
      category: "maintainability",
      severity: "warning",
      count: 17,
    };

    expect(groupBelongsToPublicScoreArea(group, "maintainability")).toBe(true);
    expect(groupBelongsToPublicScoreArea(group, "configuration")).toBe(false);
    expect(groupBelongsToPublicScoreArea(group, "performance")).toBe(false);
  });

  it("penalizes only the matching public subscore when category is known", () => {
    const adjusted = adjustPublicSubscoresForGroups({
      subscores: {
        architecture: 100,
        configuration: 100,
        maintainability: 100,
        performance: 100,
        testing: 100,
        typeSafety: 100,
        uiQuality: 100,
        dataApiQuality: 100,
      },
      groups: [
        {
          key: "maintainability:M-001:Source file is too large",
          title: "Source file is too large (M-001)",
          category: "maintainability",
          severity: "warning",
          count: 17,
        },
      ],
    });

    expect(adjusted.maintainability).toBeLessThan(100);
    expect(adjusted.configuration).toBe(100);
    expect(adjusted.performance).toBe(100);
  });
});
