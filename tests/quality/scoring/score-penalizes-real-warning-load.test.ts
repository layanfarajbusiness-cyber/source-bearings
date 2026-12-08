import { describe, expect, it } from "vitest";
import { calculateHealthScore } from "@procli/quality/scoring/calculate-health-score";
import type { QualityFinding } from "@procli/quality/findings/finding.types";

function finding(id: string, severity: "critical" | "warning" | "info"): QualityFinding {
  return {
    id,
    ruleId: "TEST-001",
    title: "Test warning",
    message: "Test warning message",
    severity,
    category: "maintainability",
    filePath: `src/file-${id}.ts`,
    location: { line: 1, column: 1 },
    recommendation: "Fix it",
    confidence: "high",
  } as QualityFinding;
}

function calibratedFinding(input: {
  id: string;
  ruleId: string;
  category: string;
  title: string;
  filePath?: string;
  severity?: "critical" | "warning" | "info";
}): QualityFinding {
  return {
    ...finding(input.id, input.severity ?? "warning"),
    ruleId: input.ruleId,
    category: input.category,
    title: input.title,
    message: input.title,
    filePath: input.filePath ?? `src/file-${input.id}.ts`,
  } as QualityFinding;
}

describe("quality score calibration", () => {
  it("does not report a perfect score when the project has a large warning load", () => {
    const findings = Array.from({ length: 100 }, (_, index) =>
      finding(String(index), "warning"),
    );

    const result = calculateHealthScore({
      findings,
      filesScanned: 100,
      linesAnalyzed: 10000,
    } as never);

    expect(result.overallScore).toBeLessThan(100);
    expect(result.subscores.maintainability).toBeLessThan(100);
  });

  it("penalizes critical findings strongly", () => {
    const findings = [
      finding("critical-1", "critical"),
      finding("critical-2", "critical"),
      ...Array.from({ length: 10 }, (_, index) =>
        finding(`warning-${index}`, "warning"),
      ),
    ];

    const result = calculateHealthScore({
      findings,
      filesScanned: 50,
      linesAnalyzed: 5000,
    } as never);

    expect(result.overallScore).toBeLessThan(90);
  });
});

describe("quality score public credibility guardrail", () => {
  it("never returns 100 when warning findings exist", () => {
    const findings = [
      finding("warning-one", "warning"),
    ];

    const result = calculateHealthScore({
      findings,
      scannedFiles: 10,
      totalFiles: 10,
      linesAnalyzed: 1000,
    } as never);

    expect(result.overallScore).toBeLessThan(100);
    expect(result.score).toBeLessThan(100);
  });

  it("caps large warning-heavy projects below an A-grade perfect-looking score", () => {
    const findings = Array.from({ length: 600 }, (_, index) =>
      finding(`warning-load-${index}`, "warning"),
    );

    const result = calculateHealthScore({
      findings,
      scannedFiles: 100,
      totalFiles: 100,
      linesAnalyzed: 10000,
    } as never);

    expect(result.overallScore).toBeLessThanOrEqual(78);
  });

  it("keeps repos with only low-level hygiene findings high", () => {
    const result = calculateHealthScore({
      findings: [
        calibratedFinding({
          id: "readme",
          ruleId: "A-001",
          category: "structure",
          title: "Project is missing a root README",
        }),
        calibratedFinding({
          id: "gitignore",
          ruleId: "A-002",
          category: "structure",
          title: "Project is missing a root .gitignore",
        }),
      ],
      scannedFiles: 8,
      totalFiles: 8,
    } as never);

    expect(result.overallScore).toBeGreaterThanOrEqual(90);
  });

  it("does not give near-perfect scores to multiple strong engineering warnings", () => {
    const result = calculateHealthScore({
      findings: [
        calibratedFinding({
          id: "raw-input",
          ruleId: "D-006",
          category: "api",
          title: "Raw input is used without a validation boundary",
          filePath: "src/app/api/users/route.ts",
        }),
        calibratedFinding({
          id: "explicit-any",
          ruleId: "E-001",
          category: "typescript",
          title: "Explicit any weakens TypeScript safety",
          filePath: "src/app/api/users/route.ts",
        }),
        calibratedFinding({
          id: "missing-test",
          ruleId: "T-001",
          category: "testing",
          title: "Production source file is missing test coverage",
          filePath: "src/app/api/users/route.ts",
        }),
      ],
      scannedFiles: 8,
      totalFiles: 8,
    } as never);

    expect(result.overallScore).toBeLessThanOrEqual(89);
  });

  it("does not give near-perfect scores when engineering info signals combine with visible warnings", () => {
    const result = calculateHealthScore({
      findings: [
        calibratedFinding({
          id: "readme",
          ruleId: "A-001",
          category: "structure",
          title: "Project is missing a root README",
        }),
        calibratedFinding({
          id: "gitignore",
          ruleId: "A-002",
          category: "structure",
          title: "Project is missing a root .gitignore",
        }),
        calibratedFinding({
          id: "scripts",
          ruleId: "K-013",
          category: "configuration",
          title: "package.json is missing important project scripts",
        }),
        calibratedFinding({
          id: "validation",
          ruleId: "D-006",
          category: "api",
          title: "Input boundary has no schema validation",
          severity: "info",
          filePath: "packages/server/src/internal/repository.ts",
        }),
        calibratedFinding({
          id: "orphan",
          ruleId: "X-004",
          category: "crossFile",
          title: "Source file appears to be orphaned",
          severity: "info",
          filePath: "packages/server/src/internal/repository.ts",
        }),
      ],
      scannedFiles: 8,
      totalFiles: 8,
    } as never);

    expect(result.overallScore).toBeLessThanOrEqual(90);
  });

  it("does not overpunish generated-heavy repos when real-source findings are limited", () => {
    const result = calculateHealthScore({
      findings: [
        calibratedFinding({
          id: "adapter-any",
          ruleId: "E-001",
          category: "typescript",
          title: "Explicit any weakens TypeScript safety",
          filePath: "src/api/adapter.ts",
        }),
        calibratedFinding({
          id: "adapter-boundary",
          ruleId: "E-004",
          category: "typescript",
          title: "API response is consumed without an explicit type boundary",
          filePath: "src/api/adapter.ts",
        }),
      ],
      scannedFiles: 40,
      totalFiles: 120,
    } as never);

    expect(result.overallScore).toBeGreaterThanOrEqual(78);
  });

  it("keeps mature TypeScript repos with many visible type issues below unrealistic 96 scores", () => {
    const findings = Array.from({ length: 12 }, (_, index) =>
      calibratedFinding({
        id: `operator-${index}`,
        ruleId: "E-001",
        category: "typescript",
        title: "Explicit any weakens TypeScript safety",
        filePath: `source/operators/operator-${index}.ts`,
      }),
    );

    const result = calculateHealthScore({
      findings,
      scannedFiles: 24,
      totalFiles: 24,
    } as never);

    expect(result.overallScore).toBeLessThanOrEqual(82);
  });
});
