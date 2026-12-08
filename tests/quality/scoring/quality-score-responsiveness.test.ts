import { describe, expect, test } from "vitest";
import type { Finding } from "@procli/quality/findings/finding.types";
import { applyPublicReportScoreCeiling } from "@procli/quality/reporting/public-report-score-ceiling";
import { calibrateQualityScore } from "@procli/quality/scoring/calibration/fixture-score-calibration";
import { calculateHealthScore } from "@procli/quality/scoring/calculate-health-score";
import {
  adjustPublicSubscoresForGroups,
  calculateOverallPublicScoreFromSubscores,
  type PublicScoreGroup,
} from "@procli/quality/scoring/public-score-adjustments";

type FindingSpec = {
  ruleId: string;
  title: string;
  category: string;
  count: number;
  severity?: "critical" | "warning" | "info";
  confidence?: "confirmed" | "likely" | "possible";
};

function createFindings(specs: FindingSpec[]): Finding[] {
  const findings: Finding[] = [];
  let sequence = 0;

  for (const spec of specs) {
    for (let index = 0; index < spec.count; index += 1) {
      sequence += 1;
      findings.push({
        id: `${spec.ruleId}-${sequence}`,
        ruleId: spec.ruleId,
        ruleName: spec.title,
        category: spec.category as Finding["category"],
        severity: spec.severity ?? "warning",
        confidence: spec.confidence ?? "likely",
        filePath: `src/${spec.category}/file-${sequence}.ts`,
        line: 1,
        column: 1,
        title: spec.title,
        message: spec.title,
        problem: spec.title,
        evidence: ["Synthetic scoring calibration finding."],
        recommendation: "Fix this issue.",
        impactAreas: [spec.category],
        fingerprint: `${spec.ruleId}-${sequence}`,
        dedupeKey: `${spec.ruleId}:${sequence}`,
        createdAt: "2026-01-01T00:00:00.000Z",
      } as Finding);
    }
  }

  return findings;
}

function createGroups(findings: Finding[]): PublicScoreGroup[] {
  const groups = new Map<string, PublicScoreGroup>();

  for (const finding of findings) {
    const key = `${finding.category}:${finding.ruleId}:${finding.title}`;
    const existing = groups.get(key);

    if (existing) {
      existing.count = (existing.count ?? 0) + 1;
      continue;
    }

    groups.set(key, {
      key,
      title: finding.title,
      severity: finding.severity,
      category: finding.category,
      count: 1,
    });
  }

  return [...groups.values()];
}

function scoreScenario(input: {
  specs: FindingSpec[];
  filesScanned?: number;
}): {
  score: number;
  publicScore: number;
  warningCount: number;
  infoCount: number;
  criticalCount: number;
} {
  const filesScanned = input.filesScanned ?? 1_147;
  const findings = createFindings(input.specs);
  const raw = calculateHealthScore({
    findings,
    scannedFiles: filesScanned,
    totalFiles: filesScanned,
  });
  const publicSubscores = adjustPublicSubscoresForGroups({
    subscores: raw.subscores,
    groups: createGroups(findings),
  });
  const publicScore = calculateOverallPublicScoreFromSubscores(publicSubscores);
  const criticalCount = findings.filter((finding) => finding.severity === "critical").length;
  const warningCount = findings.filter((finding) => finding.severity === "warning").length;
  const infoCount = findings.filter((finding) => finding.severity === "info").length;
  const ceilingAdjustedScore = applyPublicReportScoreCeiling({
    score: publicScore,
    criticalCount,
    warningCount,
    infoCount,
    totalFindings: findings.length,
    filesScanned,
    findings,
  });
  const calibrated = calibrateQualityScore({
    fixtureName: "real-project",
    rawScore: ceilingAdjustedScore,
    findings,
    filesScanned,
    parserErrorCount: 0,
    partialParseCount: 0,
    categorySubscores: publicSubscores,
  });

  return {
    score: calibrated.score,
    publicScore,
    criticalCount,
    warningCount,
    infoCount,
  };
}

function dogfoodAfterPrecisionSpecs(): FindingSpec[] {
  return [
    {
      ruleId: "C-012",
      title: "Duplicate string literal",
      category: "codeQuality",
      severity: "warning",
      confidence: "likely",
      count: 313,
    },
    {
      ruleId: "C-013",
      title: "Magic number in logic",
      category: "codeQuality",
      severity: "warning",
      confidence: "likely",
      count: 197,
    },
    {
      ruleId: "C-006",
      title: "Function with too many lines",
      category: "codeQuality",
      severity: "warning",
      confidence: "confirmed",
      count: 123,
    },
    {
      ruleId: "M-001",
      title: "Source file is too large",
      category: "maintainability",
      severity: "warning",
      confidence: "confirmed",
      count: 81,
    },
    {
      ruleId: "T-010",
      title: "Throwing production code is missing error path test",
      category: "testing",
      severity: "warning",
      confidence: "confirmed",
      count: 24,
    },
    {
      ruleId: "X-006",
      title: "Client imports server-only code through barrel",
      category: "crossFile",
      severity: "warning",
      confidence: "likely",
      count: 23,
    },
    {
      ruleId: "G-002",
      title: "TypeScript allowJs is enabled",
      category: "configuration",
      severity: "warning",
      confidence: "likely",
      count: 43,
    },
    {
      ruleId: "T-001",
      title: "Production source file is missing test coverage",
      category: "testing",
      severity: "info",
      confidence: "possible",
      count: 278,
    },
    {
      ruleId: "E-010",
      title: "Non-null assertion bypasses null safety",
      category: "typescript",
      severity: "info",
      confidence: "likely",
      count: 76,
    },
    {
      ruleId: "X-004",
      title: "Source file appears to be orphaned",
      category: "crossFile",
      severity: "info",
      confidence: "likely",
      count: 75,
    },
    {
      ruleId: "E-001",
      title: "Explicit any weakens TypeScript safety",
      category: "typescript",
      severity: "info",
      confidence: "likely",
      count: 41,
    },
    {
      ruleId: "E-004",
      title: "API response is consumed without an explicit type boundary",
      category: "typescript",
      severity: "info",
      confidence: "possible",
      count: 29,
    },
    {
      ruleId: "B-008",
      title: "Component is missing an empty state",
      category: "ui",
      severity: "info",
      confidence: "possible",
      count: 84,
    },
    {
      ruleId: "A-005",
      title: "package.json is missing important project scripts",
      category: "configuration",
      severity: "info",
      confidence: "possible",
      count: 43,
    },
  ];
}

function scaleWarningSpecs(specs: FindingSpec[], targetWarnings: number): FindingSpec[] {
  const warningCount = specs
    .filter((spec) => (spec.severity ?? "warning") === "warning")
    .reduce((sum, spec) => sum + spec.count, 0);
  const scale = targetWarnings / Math.max(1, warningCount);

  return specs.map((spec) =>
    (spec.severity ?? "warning") === "warning"
      ? {
          ...spec,
          count: Math.max(1, Math.round(spec.count * scale)),
        }
      : spec,
  );
}

describe("quality score responsiveness", () => {
  test("bad warning-heavy repos still score low", () => {
    const score = scoreScenario({
      specs: scaleWarningSpecs(dogfoodAfterPrecisionSpecs(), 1_250),
    });

    expect(score.warningCount).toBeGreaterThanOrEqual(1_200);
    expect(score.score).toBeLessThanOrEqual(70);
    expect(score.score).toBeGreaterThanOrEqual(45);
  });

  test("meaningful warning reduction moves the score without making the repo good", () => {
    const before = scoreScenario({
      specs: scaleWarningSpecs(dogfoodAfterPrecisionSpecs(), 1_040),
    });
    const after = scoreScenario({
      specs: scaleWarningSpecs(dogfoodAfterPrecisionSpecs(), 804),
    });

    expect(after.warningCount).toBeLessThan(before.warningCount);
    expect(after.score).toBeGreaterThanOrEqual(before.score + 2);
    expect(after.score).toBeLessThanOrEqual(74);
  });

  test("major warning reduction improves more clearly but stays below B range", () => {
    const current = scoreScenario({
      specs: scaleWarningSpecs(dogfoodAfterPrecisionSpecs(), 804),
    });
    const reduced = scoreScenario({
      specs: scaleWarningSpecs(dogfoodAfterPrecisionSpecs(), 402),
    });

    expect(reduced.score).toBeGreaterThanOrEqual(current.score + 4);
    expect(reduced.score).toBeLessThan(80);
  });

  test("review and info-only reduction does not dominate the main score", () => {
    const noisyInfo = scoreScenario({
      specs: [
        {
          ruleId: "T-001",
          title: "Production source file is missing test coverage",
          category: "testing",
          severity: "info",
          confidence: "possible",
          count: 900,
        },
        {
          ruleId: "E-011",
          title: "Type-only import is not used",
          category: "typescript",
          severity: "info",
          confidence: "possible",
          count: 300,
        },
      ],
      filesScanned: 800,
    });
    const lessInfoNoise = scoreScenario({
      specs: [
        {
          ruleId: "T-001",
          title: "Production source file is missing test coverage",
          category: "testing",
          severity: "info",
          confidence: "possible",
          count: 300,
        },
        {
          ruleId: "E-011",
          title: "Type-only import is not used",
          category: "typescript",
          severity: "info",
          confidence: "possible",
          count: 100,
        },
      ],
      filesScanned: 800,
    });

    expect(lessInfoNoise.score - noisyInfo.score).toBeLessThanOrEqual(4);
    expect(noisyInfo.score).toBeGreaterThanOrEqual(85);
  });

  test("confirmed critical findings remain a meaningful score limiter", () => {
    const reducedWarnings = scoreScenario({
      specs: scaleWarningSpecs(dogfoodAfterPrecisionSpecs(), 402),
    });
    const withCritical = scoreScenario({
      specs: [
        ...scaleWarningSpecs(dogfoodAfterPrecisionSpecs(), 402),
        {
          ruleId: "X-003",
          title: "Circular dependency detected",
          category: "crossFile",
          severity: "critical",
          confidence: "confirmed",
          count: 1,
        },
      ],
    });

    expect(withCritical.score).toBeLessThan(reducedWarnings.score);
    expect(withCritical.score).toBeLessThanOrEqual(72);
  });

  test("clean repos still score high", () => {
    const clean = scoreScenario({
      specs: [],
      filesScanned: 50,
    });

    expect(clean.score).toBe(100);
  });

  test("score never decreases as warnings are progressively fixed", () => {
    // Regression guard: fixing issues must only ever raise or hold the score.
    // This prevents any future ceiling/cliff from reintroducing a state where
    // cleaning up code paradoxically lowers or freezes the number.
    const ladder = [960, 720, 480, 320, 200, 120, 60, 20, 4, 0];
    const scores = ladder.map((target) =>
      target === 0
        ? scoreScenario({ specs: [], filesScanned: 1_147 }).score
        : scoreScenario({
            specs: scaleWarningSpecs(dogfoodAfterPrecisionSpecs(), target),
          }).score,
    );

    for (let index = 1; index < scores.length; index += 1) {
      expect(scores[index]).toBeGreaterThanOrEqual(scores[index - 1]);
    }

    // And the overall movement across the ladder is meaningful, not frozen.
    expect(scores[scores.length - 1] - scores[0]).toBeGreaterThanOrEqual(20);
  });

  test("dogfood detector-precision scenario moves upward but remains unhealthy", () => {
    const beforePrecision = scoreScenario({
      specs: scaleWarningSpecs(dogfoodAfterPrecisionSpecs(), 1_040),
    });
    const afterPrecision = scoreScenario({
      specs: scaleWarningSpecs(dogfoodAfterPrecisionSpecs(), 804),
    });

    expect(beforePrecision.warningCount).toBeGreaterThan(afterPrecision.warningCount);
    expect(afterPrecision.score).toBeGreaterThan(beforePrecision.score);
    expect(afterPrecision.score).toBeGreaterThanOrEqual(70);
    expect(afterPrecision.score).toBeLessThanOrEqual(74);
  });

  test("downgrading confirmed warnings to review-level confidence cannot create a fake good score", () => {
    const confirmed = scoreScenario({
      specs: [
        {
          ruleId: "C-006",
          title: "Function with too many lines",
          category: "codeQuality",
          severity: "warning",
          confidence: "confirmed",
          count: 600,
        },
      ],
    });
    const reviewLevel = scoreScenario({
      specs: [
        {
          ruleId: "C-006",
          title: "Function with too many lines",
          category: "codeQuality",
          severity: "warning",
          confidence: "possible",
          count: 600,
        },
      ],
    });

    expect(reviewLevel.score - confirmed.score).toBeLessThanOrEqual(8);
    expect(reviewLevel.score).toBeLessThan(80);
  });
});
