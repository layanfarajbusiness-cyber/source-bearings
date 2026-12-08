import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { scanProject } from "@procli/audit/engine/scanner";
import { classifyFiles } from "@procli/audit/engine/classifier";
import { runDetectors } from "@procli/audit/engine/detector";
import type { AuditContext } from "@procli/audit/types/audit-context";
import type { DetectionResult } from "@procli/audit/types/pattern";

type Truth = {
  benchmark: string;
  vulnerablePatterns: string[];
  expectedVulnerableFiles: Record<string, string[]>;
  safeFiles: string[];
};

type ScoreRow = {
  patternId: string;
  expectedFiles: string[];
  detectedFiles: string[];
  matchedFiles: string[];
  missedFiles: string[];
  unexpectedFiles: string[];
};

function normalize(value: string): string {
  return value.replace(/\\/g, "/").replace(/^\.\//, "");
}

function round(value: number): number {
  return Number(value.toFixed(4));
}

describe("generated real-world SaaS audit accuracy", () => {
  it("measures the current engine without changing detector behavior", async () => {
    const root = path.join(
      process.cwd(),
      ".audit-review/generated-realworld-saas",
    );

    const resultRoot = path.join(
      process.cwd(),
      ".audit-review/generated-realworld-results",
    );

    fs.mkdirSync(resultRoot, {
      recursive: true,
    });

    const truth = JSON.parse(
      fs.readFileSync(path.join(root, "truth.json"), "utf8"),
    ) as Truth;

    const scanned = await scanProject(root);
    const classified = classifyFiles(scanned);

    const context: AuditContext = {
      rootDir: root,
      files: classified,
      fileMap: new Map(
        classified.map((file) => [
          file.path,
          file,
        ]),
      ),
    };

    const findings = runDetectors(classified, context, {
      includeAuditV2: true,
      includeExperimentalCrossFile: true,
    }).filter((finding) =>
      finding.patternId.endsWith("-V2"),
    );

    const deduplicated = [
      ...new Map(
        findings.map((finding) => [
          [
            finding.patternId,
            normalize(finding.file),
            finding.line,
            finding.title,
          ].join("|"),
          finding,
        ]),
      ).values(),
    ];

    const scoreRows: ScoreRow[] = [];

    let truePositives = 0;
    let falseNegatives = 0;
    let unexpectedPatternFileFindings = 0;

    for (const patternId of truth.vulnerablePatterns) {
      const expectedFiles = (
        truth.expectedVulnerableFiles[patternId] ?? []
      ).map(normalize);

      const detectedFiles = [
        ...new Set(
          deduplicated
            .filter((finding) =>
              finding.patternId === patternId,
            )
            .map((finding) =>
              normalize(finding.file),
            ),
        ),
      ];

      const matchedFiles = expectedFiles.filter((file) =>
        detectedFiles.includes(file),
      );

      const missedFiles = expectedFiles.filter((file) =>
        !detectedFiles.includes(file),
      );

      const unexpectedFiles = detectedFiles.filter((file) =>
        !expectedFiles.includes(file),
      );

      truePositives += matchedFiles.length;
      falseNegatives += missedFiles.length;
      unexpectedPatternFileFindings += unexpectedFiles.length;

      scoreRows.push({
        patternId,
        expectedFiles,
        detectedFiles,
        matchedFiles,
        missedFiles,
        unexpectedFiles,
      });
    }

    const safeFileSet = new Set(
      truth.safeFiles.map(normalize),
    );

    const safeFileFindings = deduplicated.filter((finding) =>
      safeFileSet.has(normalize(finding.file)),
    );

    const falsePositives =
      safeFileFindings.length +
      unexpectedPatternFileFindings;

    const precision =
      truePositives + falsePositives > 0
        ? truePositives /
          (truePositives + falsePositives)
        : 0;

    const recall =
      truePositives + falseNegatives > 0
        ? truePositives /
          (truePositives + falseNegatives)
        : 0;

    const f1 =
      precision + recall > 0
        ? (2 * precision * recall) /
          (precision + recall)
        : 0;

    const expectedCaseCount = Object.values(
      truth.expectedVulnerableFiles,
    ).reduce(
      (total, files) => total + files.length,
      0,
    );

    const detectedPatternIds = [
      ...new Set(
        deduplicated.map((finding) =>
          finding.patternId,
        ),
      ),
    ].sort();

    const missingPatternIds =
      truth.vulnerablePatterns.filter(
        (patternId) =>
          !detectedPatternIds.includes(patternId),
      );

    const summary = {
      benchmark: truth.benchmark,
      scannedFileCount: scanned.length,
      totalFindings: deduplicated.length,
      expectedVulnerableCases: expectedCaseCount,
      safeControlFiles: truth.safeFiles.length,
      truePositives,
      falsePositives,
      falseNegatives,
      precision: round(precision),
      recall: round(recall),
      f1: round(f1),
      precisionPercent: `${(precision * 100).toFixed(2)}%`,
      recallPercent: `${(recall * 100).toFixed(2)}%`,
      f1Percent: `${(f1 * 100).toFixed(2)}%`,
      detectedPatternCount: detectedPatternIds.length,
      expectedPatternCount: truth.vulnerablePatterns.length,
      detectedPatternIds,
      missingPatternIds,
      safeFileFalsePositiveCount: safeFileFindings.length,
    };

    fs.writeFileSync(
      path.join(resultRoot, "findings.json"),
      JSON.stringify(deduplicated, null, 2),
    );

    fs.writeFileSync(
      path.join(resultRoot, "per-pattern-score.json"),
      JSON.stringify(scoreRows, null, 2),
    );

    fs.writeFileSync(
      path.join(resultRoot, "false-positives.json"),
      JSON.stringify(
        {
          safeFileFindings,
          unexpectedPatternFileFindings:
            scoreRows.flatMap((row) =>
              row.unexpectedFiles.map((file) => ({
                patternId: row.patternId,
                file,
              })),
            ),
        },
        null,
        2,
      ),
    );

    fs.writeFileSync(
      path.join(resultRoot, "false-negatives.json"),
      JSON.stringify(
        scoreRows.flatMap((row) =>
          row.missedFiles.map((file) => ({
            patternId: row.patternId,
            file,
          })),
        ),
        null,
        2,
      ),
    );

    fs.writeFileSync(
      path.join(resultRoot, "summary.json"),
      JSON.stringify(summary, null, 2),
    );

    const markdown = [
      "# Generated Real-World SaaS Audit Accuracy",
      "",
      `- Scanned files: **${summary.scannedFileCount}**`,
      `- Expected vulnerable cases: **${summary.expectedVulnerableCases}**`,
      `- Safe control files: **${summary.safeControlFiles}**`,
      `- Findings returned: **${summary.totalFindings}**`,
      "",
      `- True positives: **${summary.truePositives}**`,
      `- False positives: **${summary.falsePositives}**`,
      `- False negatives: **${summary.falseNegatives}**`,
      "",
      `- Precision: **${summary.precisionPercent}**`,
      `- Recall: **${summary.recallPercent}**`,
      `- F1: **${summary.f1Percent}**`,
      "",
      `- Pattern coverage: **${summary.detectedPatternCount}/${summary.expectedPatternCount}**`,
      `- Missing patterns: **${summary.missingPatternIds.join(", ") || "None"}**`,
      "",
      "This score applies only to this generated benchmark repository.",
      "It is not a universal accuracy percentage for all repositories.",
      "",
    ].join("\n");

    fs.writeFileSync(
      path.join(resultRoot, "summary.md"),
      markdown,
    );

    console.log(markdown);

    expect(Number.isFinite(precision)).toBe(true);
    expect(Number.isFinite(recall)).toBe(true);
    expect(Number.isFinite(f1)).toBe(true);
    expect(expectedCaseCount).toBeGreaterThanOrEqual(17);
    expect(scanned.length).toBeGreaterThanOrEqual(45);
  });
});
