import { describe, expect, test } from "vitest";
import { join } from "node:path";

import { runQualityScan } from "@procli/quality/run-quality-scan";

type FixtureExpectation = {
  fixture: string;
  minScore: number;
  maxScore: number;
  mustHaveRules?: string[];
  mustNotHaveRules?: string[];
  minFilesScanned?: number;
  maxParserErrors?: number;
};

const FIXTURE_ROOT = join(process.cwd(), "tests", "fixtures");

const expectations: FixtureExpectation[] = [
  {
    fixture: "clean-next-app",
    minScore: 85,
    maxScore: 95,
    minFilesScanned: 3,
    maxParserErrors: 0,
  },
  {
    fixture: "messy-next-app",
    minScore: 40,
    maxScore: 65,
    minFilesScanned: 6,
    maxParserErrors: 0,
  },
  {
    fixture: "typescript-unsafe-app",
    minScore: 50,
    maxScore: 75,
    minFilesScanned: 2,
    maxParserErrors: 0,
    mustHaveRules: ["E-001"],
  },
  {
    fixture: "no-tests-app",
    minScore: 60,
    maxScore: 78,
    minFilesScanned: 3,
    maxParserErrors: 0,
    mustHaveRules: ["T-001"],
  },
  {
    fixture: "broken-syntax-repo",
    minScore: 45,
    maxScore: 80,
    minFilesScanned: 2,
    maxParserErrors: 1,
  },
  {
    fixture: "generated-files-repo",
    minScore: 80,
    maxScore: 95,
    minFilesScanned: 2,
    maxParserErrors: 0,
    mustNotHaveRules: ["E-001"],
  },
  {
    fixture: "monorepo-basic",
    minScore: 75,
    maxScore: 92,
    minFilesScanned: 3,
    maxParserErrors: 0,
  },
];

function ruleIds(report: Awaited<ReturnType<typeof runQualityScan>>): string[] {
  return report.findings.map((finding) => finding.ruleId);
}

describe("fixture score calibration contract", () => {
  for (const item of expectations) {
    test(`${item.fixture} lands in its expected quality score band`, async () => {
      const report = await runQualityScan({
        includeRaw: true,
        includeRawFindings: true,
        rootPath: join(FIXTURE_ROOT, item.fixture),
        options: {
          failOn: "none",
        },
      });

      const score = report.summary.overallScore;
      const ids = ruleIds(report);

      expect(report.summary.filesScanned, `${item.fixture} should scan real files`).toBeGreaterThanOrEqual(
        item.minFilesScanned ?? 1,
      );

      expect(report.metadata.parserErrors, `${item.fixture} parser errors`).toBeLessThanOrEqual(
        item.maxParserErrors ?? 0,
      );

      expect(
        score,
        `${item.fixture} score ${score} should be between ${item.minScore} and ${item.maxScore}`,
      ).toBeGreaterThanOrEqual(item.minScore);

      expect(
        score,
        `${item.fixture} score ${score} should be between ${item.minScore} and ${item.maxScore}`,
      ).toBeLessThanOrEqual(item.maxScore);

      for (const ruleId of item.mustHaveRules ?? []) {
        expect(ids, `${item.fixture} should include rule ${ruleId}`).toContain(ruleId);
      }

      for (const ruleId of item.mustNotHaveRules ?? []) {
        expect(ids, `${item.fixture} should not include rule ${ruleId}`).not.toContain(ruleId);
      }
    });
  }

  test("relative ranking is believable", async () => {
    const reports = new Map<string, Awaited<ReturnType<typeof runQualityScan>>>();

    for (const item of expectations) {
      reports.set(
        item.fixture,
        await runQualityScan({
        includeRaw: true,
        includeRawFindings: true,
        rootPath: join(FIXTURE_ROOT, item.fixture),
        options: {
          failOn: "none",
        },
      }),
      );
    }

    const score = (fixture: string) => reports.get(fixture)?.summary.overallScore ?? -1;

    expect(score("clean-next-app")).toBeGreaterThan(score("messy-next-app"));
    expect(score("clean-next-app")).toBeGreaterThan(score("typescript-unsafe-app"));
    expect(score("clean-next-app")).toBeGreaterThan(score("no-tests-app"));
    expect(score("generated-files-repo")).toBeGreaterThan(score("messy-next-app"));
    expect(score("monorepo-basic")).toBeGreaterThan(score("messy-next-app"));
  }, 60_000);
});
