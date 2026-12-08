import { describe, expect, it } from "vitest";
import {
  DEFAULT_QUALITY_EXCLUDE_PATTERNS,
} from "@procli/quality/config/quality-config.types";

describe("default quality excludes self-audit artifacts", () => {
  it("excludes calibration and expert evaluation folders by default", () => {
    expect(DEFAULT_QUALITY_EXCLUDE_PATTERNS).toContain(".audit-calibration/**");
    expect(DEFAULT_QUALITY_EXCLUDE_PATTERNS).toContain(".audit-lab/**");
    expect(DEFAULT_QUALITY_EXCLUDE_PATTERNS).toContain(".audit-review/**");
    expect(DEFAULT_QUALITY_EXCLUDE_PATTERNS).toContain("audit-calibration/**");
    expect(DEFAULT_QUALITY_EXCLUDE_PATTERNS).toContain("audit-lab/**");
    expect(DEFAULT_QUALITY_EXCLUDE_PATTERNS).toContain("audit-review/**");
    expect(DEFAULT_QUALITY_EXCLUDE_PATTERNS).toContain(".quality-calibration/**");
    expect(DEFAULT_QUALITY_EXCLUDE_PATTERNS).toContain("quality-calibration/**");
    expect(DEFAULT_QUALITY_EXCLUDE_PATTERNS).toContain(".quality-lab/**");
    expect(DEFAULT_QUALITY_EXCLUDE_PATTERNS).toContain("quality-lab/**");
    expect(DEFAULT_QUALITY_EXCLUDE_PATTERNS).toContain("quality-expert-evaluation/**");
  });
});
