import { describe, expect, it } from "vitest";
import { buildAuditAccuracyMetrics } from "@procli/audit/metrics/accuracy-metrics";
import type { DetectionResult } from "@procli/audit/types/pattern";

function finding(overrides: Partial<DetectionResult>): DetectionResult {
  return {
    patternId: "P07-V2",
    patternName: "Write no validation",
    status: "found",
    severity: "high",
    confidence: "high",
    title: "Write no validation",
    file: "src/app/api/projects/route.ts",
    line: 1,
    whatIsWrong: "A write uses request input without validation.",
    whyThisHappened: "Request input was treated as safe.",
    whatToDo: "Validate before writing.",
    launchBlocking: true,
    ...overrides,
  };
}

describe("audit accuracy metrics", () => {
  it("aggregates findings by rule, severity, and confidence", () => {
    const metrics = buildAuditAccuracyMetrics({
      findings: [
        finding({ patternId: "P07-V2", severity: "high", confidence: "high" }),
        finding({ patternId: "P07-V2", severity: "high", confidence: "medium" }),
        finding({ patternId: "P16-V2", severity: "warning", confidence: "medium" }),
      ],
      patternIdsRun: ["P07-V2", "P16-V2"],
    });

    expect(metrics).toMatchObject({
      scannerVersion: "audit-v2-contract-runner",
      ruleVersion: "audit-v2:2",
      rulesRun: ["P07-V2", "P16-V2"],
      totalFindings: 3,
      findingsByRule: {
        "P07-V2": 2,
        "P16-V2": 1,
      },
      findingsBySeverity: {
        high: 2,
        warning: 1,
      },
      findingsByConfidence: {
        high: 1,
        medium: 2,
      },
    });
  });

  it("includes detector error and scan limitation counts", () => {
    const metrics = buildAuditAccuracyMetrics({
      findings: [],
      diagnostics: {
        detectorErrorCount: 2,
        failedDetectorIds: ["P01-V2", "P01-V2", "P07-V2"],
        scanLimitations: ["Detector failures were recorded."],
      },
      skippedFileCount: 4,
    });

    expect(metrics.detectorErrorCount).toBe(2);
    expect(metrics.failedDetectorIds).toEqual(["P01-V2", "P07-V2"]);
    expect(metrics.parserScanLimitationCount).toBe(1);
    expect(metrics.skippedFileCount).toBe(4);
  });
});
