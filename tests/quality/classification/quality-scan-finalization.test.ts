import { afterEach, describe, expect, it, vi } from "vitest";
import {
  classifyFindingRisk,
  toLegacySeverity,
} from "@procli/quality/classification";
import type { Finding } from "@procli/quality/findings/finding.types";

function finding(ruleId: string, filePath: string): Finding {
  const risk = classifyFindingRisk({
    impact: "high",
    confidence: "likely",
    evidenceStrength: "medium",
    scope: "component",
    source: "rule-threshold",
    reasons: [`${ruleId} test finding is already classified.`],
  });

  return {
    id: `${ruleId}:${filePath}`,
    ruleId,
    ruleName: `${ruleId} test rule`,
    category: "testing",
    severity: toLegacySeverity(risk.impact),
    confidence: risk.confidence,
    maturity: "stable",
    filePath,
    startLine: 1,
    startColumn: 1,
    title: `${ruleId} test finding`,
    problem: "This fixture finding is intentionally complete enough for scan-stage normalization.",
    evidence: ["Fixture evidence."],
    whyItMatters: "It verifies the scan stage does not run finalization twice.",
    recommendation: "Keep default-rule and cross-file finalization paths separate.",
    impactAreas: ["testability"],
    relatedFiles: [],
    tags: ["classification"],
    dedupeKey: `${ruleId}:${filePath}`,
    visibility: "visible",
    detectionScore: 90,
    evidenceStrength: risk.evidenceStrength,
    risk,
  };
}

describe("quality scan finalization", () => {
  afterEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  it("does not gate default rule findings a second time in the scan stage", async () => {
    const defaultFinding = finding("UNIT-DEFAULT", "src/default.ts");
    const crossFileFinding = finding("UNIT-CROSS", "src/cross.ts");
    const runRulesMock = vi.fn(() => ({
      findings: [defaultFinding],
      performance: {
        summary: {
          rulesRun: 1,
          totalDurationMs: 0,
          slowestRules: [],
        },
      },
      errors: [],
    }));
    const runCrossFileRulesMock = vi.fn(() => [crossFileFinding]);
    const applyFindingsQualityGateMock = vi.fn((findings: Finding[]) => findings);

    vi.doMock("@procli/quality/rules/registry/default-quality-rules", () => ({
      getDefaultQualityRules: () => [
        {
          id: "UNIT-DEFAULT",
          name: "Unit default",
          category: "testing",
          defaultImpact: "high",
          defaultScope: "component",
          defaultSeverity: "warning",
        },
      ],
    }));
    vi.doMock("@procli/quality/rules/selection/beta-rule-selection", () => ({
      selectQualityRules: (rules: unknown[]) => ({ selected: rules }),
    }));
    vi.doMock("@procli/quality/modes/quality-scan-mode", () => ({
      getQualityScanModeProfile: () => ({
        mode: "standard",
        includeNeedsCalibration: false,
        includeExcludedFromBeta: false,
      }),
    }));
    vi.doMock("@procli/quality/rules/core/run-rules", () => ({
      runRules: runRulesMock,
    }));
    vi.doMock("@procli/quality/rules/cross-file", () => ({
      runCrossFileRules: runCrossFileRulesMock,
    }));
    vi.doMock("@procli/quality/rules/cross-file/project-model/adapt-source-files-to-cross-file-context", () => ({
      adaptSourceFilesToCrossFileContext: () => [],
    }));
    vi.doMock("@procli/quality/config/quality-environment", () => ({
      areQualityRulesDisabledByEnvironment: () => false,
    }));
    vi.doMock("@procli/quality/rules/shared/finding-quality-gate", () => ({
      applyFindingsQualityGate: applyFindingsQualityGateMock,
    }));

    const { runQualityScanRuleStage } = await import("@procli/quality/quality-scan-rule-stage");
    const result = runQualityScanRuleStage({
      rootPath: "/repo",
      project: {} as never,
      sourceBackedRuleFiles: [],
      classifiedFiles: [],
      parsedFiles: [],
      config: {},
      options: {},
    });

    expect(runRulesMock).toHaveBeenCalledTimes(1);
    expect(runCrossFileRulesMock).toHaveBeenCalledTimes(1);
    expect(applyFindingsQualityGateMock).toHaveBeenCalledTimes(1);
    expect(applyFindingsQualityGateMock).toHaveBeenCalledWith([crossFileFinding]);
    expect(result.sortedFindings.map((item) => item.ruleId)).toEqual([
      "UNIT-CROSS",
      "UNIT-DEFAULT",
    ]);
  });
});
