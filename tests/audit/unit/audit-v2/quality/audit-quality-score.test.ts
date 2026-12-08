import { describe, expect, it } from "vitest";
import { scoreAuditQuality } from "@procli/audit/quality/audit-quality-score";
import { expectedAuditV2PatternIds } from "@procli/audit/patterns/pattern-registry";

const patternIds = [...expectedAuditV2PatternIds];

const completeFindings = patternIds.map((patternId) => ({
  patternId,
  patternName: `Pattern ${patternId}`,
  status: "found" as const,
  severity: "high" as const,
  confidence: "high" as const,
  file: `src/file-${patternId}.ts`,
  line: 1,
  title: `Finding ${patternId}`,
  whatIsWrong:
    "This finding explains the exact security weakness in enough detail.",
  whyThisHappened:
    "This explains the likely implementation mistake that caused the issue.",
  whatToDo:
    "Validate the input, enforce server-side controls, and return safe errors.\n\nLimitations: This check cannot prove external controls.",
  launchBlocking: true,
  note: "safe redacted evidence sk_liv…cdef",
}));

const detectorSourcesByPatternId = {
  "P06-V2": "AST/ownership evidence with SourceFile and taint analysis",
  "P07-V2": "analyzeTaint with SourceFile and validation sink detection",
  "P10-V2": "taint source to trusted role sink using ts-morph SourceFile",
  "P12-V2": "analyzeControlFlow with ControlFlowFinding",
  "P15-V2": "import graph client-reachable boundary analysis",
  "P18-V2": "ts-morph SourceFile redirect sink AST flow analysis",
  "P19-V2": "analyzeTaint raw_sql sql_injection SourceFile flow",
};

describe("scoreAuditQuality", () => {
  it("allows 9+ only when every hard quality gate passes", () => {
    const result = scoreAuditQuality({
      registeredPatternIds: patternIds,
      positiveBenchmarkPatternIds: patternIds,
      secureFalsePositiveCount: 0,
      findings: completeFindings,
      runnerSource:
        "runAuditV2ContractFromContext(context); result.auditV2Contract.patternsRun; result.auditV2Contract.patternIdsRun;",
      detectorSourcesByPatternId,
    });

    expect(result.score).toBe(10);
    expect(result.canClaimNinePlus).toBe(true);
    expect(result.launchReady).toBe(true);
    expect(result.hardFailures).toEqual([]);
  });

  it("does not give 9 when detectors exist but the command does not run the registry", () => {
    const result = scoreAuditQuality({
      registeredPatternIds: patternIds,
      positiveBenchmarkPatternIds: patternIds,
      secureFalsePositiveCount: 0,
      findings: completeFindings,
      runnerSource: "legacyDetectorRunner(files)",
      detectorSourcesByPatternId,
    });

    expect(result.score).toBeLessThan(9);
    expect(result.canClaimNinePlus).toBe(false);
    expect(result.hardFailures).toContain(
      "Real command integration does not prove it runs the canonical Audit V2 pattern registry.",
    );
  });

  it("does not give 9 when the secure benchmark has false positives", () => {
    const result = scoreAuditQuality({
      registeredPatternIds: patternIds,
      positiveBenchmarkPatternIds: patternIds,
      secureFalsePositiveCount: 1,
      findings: completeFindings,
      runnerSource:
        "runAuditV2ContractFromContext(context); result.auditV2Contract.patternsRun; result.auditV2Contract.patternIdsRun;",
      detectorSourcesByPatternId,
    });

    expect(result.score).toBeLessThan(9);
    expect(result.canClaimNinePlus).toBe(false);
    expect(result.hardFailures).toContain(
      "Secure benchmark has false positives.",
    );
  });

  it("does not give 9 when reports do not include limitations", () => {
    const incompleteFindings = completeFindings.map((finding) => ({
      ...finding,
      whatToDo: "Validate the input and enforce server-side controls.",
    }));

    const result = scoreAuditQuality({
      registeredPatternIds: patternIds,
      positiveBenchmarkPatternIds: patternIds,
      secureFalsePositiveCount: 0,
      findings: incompleteFindings,
      runnerSource:
        "runAuditV2ContractFromContext(context); result.auditV2Contract.patternsRun; result.auditV2Contract.patternIdsRun;",
      detectorSourcesByPatternId,
    });

    expect(result.score).toBeLessThan(9);
    expect(result.canClaimNinePlus).toBe(false);
    expect(result.hardFailures).toContain(
      "Findings do not all include what/why/fix/limitations.",
    );
  });

  it("does not give 9 when findings lack actionable fix guidance", () => {
    const incompleteFindings = completeFindings.map((finding) => ({
      ...finding,
      whatToDo:
        "This should be handled carefully.\n\nLimitations: This check cannot prove external controls.",
    }));

    const result = scoreAuditQuality({
      registeredPatternIds: patternIds,
      positiveBenchmarkPatternIds: patternIds,
      secureFalsePositiveCount: 0,
      findings: incompleteFindings,
      runnerSource:
        "runAuditV2ContractFromContext(context); result.auditV2Contract.patternsRun; result.auditV2Contract.patternIdsRun;",
      detectorSourcesByPatternId,
    });

    expect(result.score).toBeLessThan(9);
    expect(result.canClaimNinePlus).toBe(false);
    expect(result.hardFailures).toContain(
      "Findings do not all include what/why/fix/limitations.",
    );
  });

  it("does not give 9 when high-risk detectors do not prove deep analysis", () => {
    const result = scoreAuditQuality({
      registeredPatternIds: patternIds,
      positiveBenchmarkPatternIds: patternIds,
      secureFalsePositiveCount: 0,
      findings: completeFindings,
      runnerSource:
        "runAuditV2ContractFromContext(context); result.auditV2Contract.patternsRun; result.auditV2Contract.patternIdsRun;",
      detectorSourcesByPatternId: {
        "P06-V2": "simple string includes params.id",
      },
    });

    expect(result.score).toBeLessThan(9);
    expect(result.canClaimNinePlus).toBe(false);
    expect(result.hardFailures).toContain(
      "High-risk detectors do not all prove AST/taint/deep analysis usage.",
    );
  });

  it("does not give 9 when report output leaks unredacted secrets", () => {
    const leakingFindings = [
      {
        ...completeFindings[0],
        note: "NEXT_PUBLIC_STRIPE_SECRET_KEY=sk_live_1234567890abcdef1234567890",
      },
    ];

    const result = scoreAuditQuality({
      registeredPatternIds: patternIds,
      positiveBenchmarkPatternIds: patternIds,
      secureFalsePositiveCount: 0,
      findings: leakingFindings,
      runnerSource:
        "runAuditV2ContractFromContext(context); result.auditV2Contract.patternsRun; result.auditV2Contract.patternIdsRun;",
      detectorSourcesByPatternId,
    });

    expect(result.score).toBeLessThan(9);
    expect(result.canClaimNinePlus).toBe(false);
    expect(result.hardFailures).toContain(
      "Report output may expose unredacted secrets.",
    );
  });
});
