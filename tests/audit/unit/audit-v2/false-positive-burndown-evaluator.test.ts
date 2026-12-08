import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";

import { runLocalAuditScan } from "@procli/analysis/commands/audit.command";
import {
  evaluateFalsePositiveBurndown,
  type BurndownFixtureResult,
  type BurndownManifest,
} from "@procli/audit/quality/false-positive-burndown";

const FIXTURE_ROOT = path.resolve(
  __dirname,
  "../../../fixtures/ai-generated-repos",
);

function loadFixtureDirs(): string[] {
  return fs
    .readdirSync(FIXTURE_ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(FIXTURE_ROOT, entry.name))
    .sort();
}

function readManifest(repoDir: string): BurndownManifest {
  return JSON.parse(
    fs.readFileSync(path.join(repoDir, "manifest.json"), "utf8"),
  ) as BurndownManifest;
}

describe("false-positive burndown evaluator", () => {
  test("adjudicates generated fixture precision and noise with coverage gates", async () => {
    const fixtureResults: BurndownFixtureResult[] = [];

    for (const repoDir of loadFixtureDirs()) {
      const manifest = readManifest(repoDir);
      const scan = await runLocalAuditScan({
        path: repoDir,
        local: true,
        auditV2: true,
      });

      fixtureResults.push({
        repoName: manifest.repoName,
        manifest,
        findings: scan.findings,
      });
    }

    const evaluation = evaluateFalsePositiveBurndown(fixtureResults);
    const perRule = new Map(
      evaluation.perRule.map((rule) => [rule.ruleId, rule]),
    );

    expect(fixtureResults.length).toBeGreaterThanOrEqual(55);
    expect(evaluation.evidenceSize).toBeGreaterThanOrEqual(250);
    expect(evaluation.coveredRuleFamilies.length).toBeGreaterThanOrEqual(12);

    expect(evaluation.seededRecall.passed).toBe(true);
    expect(evaluation.seededRecall.expected).toBeGreaterThanOrEqual(25);
    expect(evaluation.cleanUnexpectedConfirmedHighCritical).toBe(0);

    expect(evaluation.confirmedFindings).toBeGreaterThanOrEqual(20);
    expect(evaluation.confirmedPrecisionEstimate).toBeGreaterThanOrEqual(0.95);
    expect(evaluation.confirmedFalsePositiveRate).toBeLessThanOrEqual(0.05);
    expect(evaluation.perceivedNoiseEstimate).toBeLessThanOrEqual(0.4);

    expect(perRule.get("P16-V2")?.reviewFindings).toBeGreaterThanOrEqual(1);
    expect(perRule.get("P12-V2")?.confirmedFindings).toBe(0);
    expect(perRule.get("P12-V2")?.likelyFindings).toBeGreaterThanOrEqual(5);
    expect(perRule.get("P18-V2")?.confirmedFindings).toBeGreaterThanOrEqual(4);
    expect(perRule.get("P19-V2")?.confirmedFindings).toBeGreaterThanOrEqual(5);

    for (const rule of evaluation.perRule) {
      if (rule.falsePositiveEstimate !== null) {
        expect(rule.falsePositiveEstimate).toBeLessThanOrEqual(0.1);
      }
    }
  }, 60_000);
});
