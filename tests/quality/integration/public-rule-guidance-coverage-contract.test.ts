import { describe, expect, it } from "vitest";
import { runQualityScan } from "@procli/quality/run-quality-scan";
import {
  extractRuleId,
  hasExplicitPublicRuleGuidance,
} from "@procli/quality/reporting/public-rule-guidance-catalog";

const fixturePaths = [
  "tests/fixtures/clean-next-app",
  "tests/fixtures/messy-next-app",
  "tests/fixtures/typescript-unsafe-app",
  "tests/fixtures/no-tests-app",
  "tests/fixtures/broken-syntax-repo",
  "tests/fixtures/generated-files-repo",
  "tests/fixtures/monorepo-basic",
];

describe("public rule guidance coverage contract", () => {
  it("does not expose visible grouped rules without explicit public guidance", async () => {
    const missing: Array<{
      fixture: string;
      title: string;
      ruleId: string;
    }> = [];

    for (const fixturePath of fixturePaths) {
      const report = await runQualityScan({
        rootPath: fixturePath,
        options: {
          json: true,
        },
      });

      const groups = report.groupedFindings ?? report.groups ?? [];

      for (const group of groups) {
        const title = String(group.title ?? "");
        const ruleId =
          String((group as { ruleId?: unknown }).ruleId ?? "").trim() ||
          extractRuleId(title);

        if (!ruleId) {
          missing.push({
            fixture: fixturePath,
            title,
            ruleId: "<missing-rule-id>",
          });
          continue;
        }

        if (!hasExplicitPublicRuleGuidance(ruleId)) {
          missing.push({
            fixture: fixturePath,
            title,
            ruleId,
          });
        }
      }
    }

    expect(missing).toEqual([]);
  }, 20_000);
});
