import { describe, expect, test } from "vitest";
import {
  evaluateAuditV2DetectionQuality,
  formatAuditV2DetectionQualityMarkdown,
  gradeFromScore,
  scoreConfidenceQuality,
  scoreCoverageCompleteness,
  scoreEvidenceStrength,
  scoreExploitabilityClarity,
  scoreFalsePositiveRisk,
  scoreFixGuidanceQuality,
  scoreLaunchReadiness,
} from "@procli/audit/findings/audit-v2-detection-quality";
import { buildEvidenceBundleFromFinding } from "@procli/audit/findings/audit-evidence";
import { buildConfidenceExplanationFromFinding } from "@procli/audit/findings/confidence-explainer";
import { buildExploitScenarioFromFinding } from "@procli/audit/findings/exploit-scenario-builder";
import { buildFixGuidanceFromFinding } from "@procli/audit/findings/fix-guidance-builder";
import type { DetectionResult } from "@procli/audit/types/pattern";

describe("audit-v2 detection quality", () => {
  test("evaluates strong full-quality detection output", () => {
    const findings = [
      makeFinding({
        patternId: "P06-V2",
        patternName: "idor-ownership-v2",
        title: "IDOR ownership risk",
        severity: "critical",
        confidence: "high",
        file: "src/app/api/posts/[id]/route.ts",
        line: 18,
        note: "Ownership evidence: params.id used without ownerId scope.",
      }),
      makeFinding({
        patternId: "P07-V2",
        patternName: "write-validation-v2",
        title: "Write endpoint without validation",
        severity: "high",
        confidence: "high",
        file: "src/app/api/users/route.ts",
        line: 21,
        note: "Validation evidence: request.json reaches write before schema validation.",
      }),
      makeFinding({
        patternId: "P20-V2",
        patternName: "security-config-v2",
        title: "Security config missing header",
        severity: "warning",
        confidence: "high",
        file: "next.config.ts",
        line: 1,
        launchBlocking: false,
        note: "Next.js config evidence: Missing security header.",
      }),
    ];

    const report = evaluateAuditV2DetectionQuality({
      findings,
      evidenceBundles: findings.map(buildEvidenceBundleFromFinding),
      confidenceExplanations: findings.map(
        buildConfidenceExplanationFromFinding,
      ),
      exploitScenarios: findings.map(buildExploitScenarioFromFinding),
      fixGuidance: findings.map(buildFixGuidanceFromFinding),
    });

    expect(report.overallScore).toBeGreaterThanOrEqual(70);
    expect(["A", "B", "C"]).toContain(report.overallGrade);

    expect(report).toMatchObject({
      launchBlockingFindings: 2,
      highConfidenceFindings: 3,
      mediumConfidenceFindings: 0,
      lowConfidenceFindings: 0,
      criticalFindings: 1,
      highFindings: 1,
      warningFindings: 1,
      infoFindings: 0,
    });

    expect(report.dimensions.map((dimension) => dimension.dimension)).toEqual([
      "evidence_strength",
      "confidence_quality",
      "exploitability_clarity",
      "fix_guidance_quality",
      "launch_readiness",
      "false_positive_risk",
      "coverage_completeness",
    ]);

    expect(report.summary).toContain("Audit v2 detection quality");
    expect(report.recommendedNextActions.length).toBeGreaterThan(0);
  });

  test("filters out clean findings before scoring", () => {
    const report = evaluateAuditV2DetectionQuality({
      findings: [
        makeFinding({
          patternId: "P04-V2",
          status: "clean",
          severity: "critical",
          confidence: "high",
        }),
        makeFinding({
          patternId: "P07-V2",
          severity: "high",
          confidence: "medium",
          note: "Validation evidence: missing schema.",
        }),
      ],
    });

    expect(report.highFindings).toBe(1);
    expect(report.criticalFindings).toBe(0);
    expect(report.mediumConfidenceFindings).toBe(1);
  });

  test("scores empty findings as healthy across dimensions", () => {
    const report = evaluateAuditV2DetectionQuality({
      findings: [],
    });

    expect(report.launchBlockingFindings).toBe(0);
    expect(report.criticalFindings).toBe(0);
    expect(report.highConfidenceFindings).toBe(0);

    expect(
      report.dimensions.find(
        (dimension) => dimension.dimension === "evidence_strength",
      ),
    ).toMatchObject({
      score: 100,
      grade: "A",
    });

    expect(
      report.dimensions.find(
        (dimension) => dimension.dimension === "confidence_quality",
      ),
    ).toMatchObject({
      score: 100,
      grade: "A",
    });
  });

  test("scores evidence strength with notes and bundles", () => {
    const findingWithNote = makeFinding({
      patternId: "P06-V2",
      title: "IDOR ownership risk",
      file: "src/app/api/posts/[id]/route.ts",
      line: 18,
      note: "Ownership evidence: missing owner scope.",
    });

    const findingWithoutNote = makeFinding({
      patternId: "P07-V2",
      title: "Validation risk",
      file: "src/app/api/users/route.ts",
      line: 22,
      note: undefined,
    });

    const score = scoreEvidenceStrength(
      [findingWithNote, findingWithoutNote],
      [buildEvidenceBundleFromFinding(findingWithNote)],
    );

    expect(score.dimension).toBe("evidence_strength");
    expect(score.score).toBeGreaterThan(45);
    expect(score.strengths).toEqual(
      expect.arrayContaining([
        expect.stringContaining("include evidence notes"),
        expect.stringContaining("structured evidence bundle"),
      ]),
    );
    expect(score.weaknesses).toEqual(
      expect.arrayContaining([expect.stringContaining("lack evidence notes")]),
    );
  });

  test("scores confidence quality with high medium and low findings", () => {
    const score = scoreConfidenceQuality(
      [
        makeFinding({
          confidence: "high",
        }),
        makeFinding({
          confidence: "medium",
        }),
        makeFinding({
          confidence: "low",
        }),
      ],
      [],
    );

    expect(score.dimension).toBe("confidence_quality");
    expect(score.weaknesses).toEqual(
      expect.arrayContaining([
        expect.stringContaining("medium-confidence"),
        expect.stringContaining("low-confidence"),
        expect.stringContaining("Not every finding"),
      ]),
    );
  });

  test("scores exploitability clarity with complete scenarios", () => {
    const findings = [
      makeFinding({
        patternId: "P06-V2",
        patternName: "idor-ownership-v2",
        title: "IDOR risk",
        severity: "critical",
      }),
      makeFinding({
        patternId: "P07-V2",
        patternName: "write-validation-v2",
        title: "Validation risk",
        severity: "high",
      }),
    ];

    const score = scoreExploitabilityClarity(
      findings,
      findings.map(buildExploitScenarioFromFinding),
    );

    expect(score.dimension).toBe("exploitability_clarity");
    expect(score.score).toBeGreaterThanOrEqual(90);
    expect(score.strengths).toEqual(
      expect.arrayContaining([
        expect.stringContaining("exploit scenario"),
        "All exploit scenarios are structurally complete.",
      ]),
    );
  });

  test("scores fix guidance quality with complete guidance", () => {
    const findings = [
      makeFinding({
        patternId: "P06-V2",
        patternName: "idor-ownership-v2",
        title: "IDOR risk",
        severity: "critical",
        launchBlocking: true,
      }),
      makeFinding({
        patternId: "P20-V2",
        patternName: "security-config-v2",
        title: "Config risk",
        severity: "warning",
        launchBlocking: false,
      }),
    ];

    const score = scoreFixGuidanceQuality(
      findings,
      findings.map(buildFixGuidanceFromFinding),
    );

    expect(score.dimension).toBe("fix_guidance_quality");
    expect(score.score).toBeGreaterThanOrEqual(90);
    expect(score.strengths).toEqual(
      expect.arrayContaining([
        expect.stringContaining("fix guidance item"),
        "All fix guidance items include steps, validation, and regression tests.",
      ]),
    );
  });

  test("scores launch readiness lower when critical and high blocking findings exist", () => {
    const score = scoreLaunchReadiness([
      makeFinding({
        severity: "critical",
        launchBlocking: true,
      }),
      makeFinding({
        severity: "high",
        launchBlocking: true,
      }),
      makeFinding({
        severity: "warning",
        launchBlocking: false,
      }),
    ]);

    expect(score.dimension).toBe("launch_readiness");
    expect(score.score).toBeLessThan(70);
    expect(score.weaknesses).toEqual(
      expect.arrayContaining([
        expect.stringContaining("critical finding"),
        expect.stringContaining("high launch-blocking"),
      ]),
    );
  });

  test("scores false-positive risk lower with low confidence and high false-positive explanations", () => {
    const lowConfidenceFinding = makeFinding({
      patternId: "P19-V2",
      patternName: "dependency-risk-v2",
      title: "Security-sensitive dependency present",
      severity: "info",
      confidence: "low",
      launchBlocking: false,
      whatIsWrong: "Heuristic package signal only.",
    });

    const mediumFinding = makeFinding({
      patternId: "P07-V2",
      patternName: "write-validation-v2",
      title: "Validation risk",
      severity: "high",
      confidence: "medium",
    });

    const score = scoreFalsePositiveRisk(
      [lowConfidenceFinding, mediumFinding],
      [
        buildConfidenceExplanationFromFinding(lowConfidenceFinding),
        buildConfidenceExplanationFromFinding(mediumFinding),
      ],
    );

    expect(score.dimension).toBe("false_positive_risk");
    expect(score.score).toBeLessThan(100);
    expect(score.weaknesses).toEqual(
      expect.arrayContaining([
        expect.stringContaining("low-confidence"),
        expect.stringContaining("medium-confidence"),
      ]),
    );
  });

  test("scores coverage completeness based on represented risk families", () => {
    const broadCoverage = scoreCoverageCompleteness([
      makeFinding({ patternId: "P04-V2" }),
      makeFinding({ patternId: "P06-V2" }),
      makeFinding({ patternId: "P07-V2" }),
      makeFinding({ patternId: "P10-V2" }),
      makeFinding({ patternId: "P12-V2" }),
      makeFinding({ patternId: "P15-V2" }),
      makeFinding({ patternId: "P18-V2" }),
      makeFinding({ patternId: "P19-V2" }),
      makeFinding({ patternId: "P20-V2" }),
      makeFinding({ patternId: "P21-V2" }),
    ]);

    const narrowCoverage = scoreCoverageCompleteness([
      makeFinding({ patternId: "P04-V2" }),
    ]);

    expect(broadCoverage.score).toBe(100);
    expect(broadCoverage.grade).toBe("A");

    expect(narrowCoverage.score).toBeLessThan(broadCoverage.score);
    expect(narrowCoverage.weaknesses).toEqual(
      expect.arrayContaining([
        expect.stringContaining("does not demonstrate broad coverage"),
      ]),
    );
  });

  test("grades scores correctly", () => {
    expect(gradeFromScore(95)).toBe("A");
    expect(gradeFromScore(85)).toBe("B");
    expect(gradeFromScore(75)).toBe("C");
    expect(gradeFromScore(65)).toBe("D");
    expect(gradeFromScore(50)).toBe("F");
  });

  test("formats quality report as markdown", () => {
    const findings = [
      makeFinding({
        patternId: "P06-V2",
        patternName: "idor-ownership-v2",
        title: "IDOR risk",
        severity: "critical",
        confidence: "high",
        note: "Ownership evidence: missing owner scope.",
      }),
    ];

    const report = evaluateAuditV2DetectionQuality({
      findings,
      evidenceBundles: findings.map(buildEvidenceBundleFromFinding),
      confidenceExplanations: findings.map(
        buildConfidenceExplanationFromFinding,
      ),
      exploitScenarios: findings.map(buildExploitScenarioFromFinding),
      fixGuidance: findings.map(buildFixGuidanceFromFinding),
    });

    const markdown = formatAuditV2DetectionQualityMarkdown(report);

    expect(markdown).toContain("### Audit v2 Detection Quality:");
    expect(markdown).toContain("Finding mix:");
    expect(markdown).toContain("Critical:");
    expect(markdown).toContain("Dimensions:");
    expect(markdown).toContain("Strengths:");
    expect(markdown).toContain("Weaknesses:");
    expect(markdown).toContain("Recommended next actions:");
  });

  test("produces recommended actions for weak quality report", () => {
    const report = evaluateAuditV2DetectionQuality({
      findings: [
        makeFinding({
          patternId: "P99-V2",
          patternName: "unknown-risk",
          title: "Weak heuristic finding",
          severity: "warning",
          confidence: "low",
          launchBlocking: false,
          note: undefined,
        }),
      ],
    });

    expect(report.overallScore).toBeLessThan(80);
    expect(report.recommendedNextActions).toEqual(
      expect.arrayContaining([
        expect.stringContaining("structured evidence bundles"),
        expect.stringContaining("confidence explanations"),
      ]),
    );
  });

  test("prioritizes critical findings in recommended actions", () => {
    const report = evaluateAuditV2DetectionQuality({
      findings: [
        makeFinding({
          severity: "critical",
          confidence: "high",
          launchBlocking: true,
        }),
      ],
    });

    expect(report.recommendedNextActions).toEqual(
      expect.arrayContaining([
        "Prioritize critical findings before adding new detector features.",
      ]),
    );
  });
});

function makeFinding(
  overrides: Partial<DetectionResult> = {},
): DetectionResult {
  return {
    patternId: overrides.patternId ?? "P04-V2",
    patternName: overrides.patternName ?? "private-route-auth-v2",
    title: overrides.title ?? "Private route without auth",
    severity: overrides.severity ?? "high",
    confidence: overrides.confidence ?? "high",
    status: overrides.status ?? "found",
    file: overrides.file ?? "src/app/dashboard/page.tsx",
    line: overrides.line ?? 10,
    launchBlocking: overrides.launchBlocking ?? true,
    whatIsWrong: overrides.whatIsWrong ?? "Missing auth guard.",
    whyThisHappened:
      overrides.whyThisHappened ?? "No server-side auth check was found.",
    whatToDo: overrides.whatToDo ?? "Add a server-side auth guard.",
    note: overrides.note,
  };
}
