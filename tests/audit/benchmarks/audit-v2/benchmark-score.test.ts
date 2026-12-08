import { describe, expect, test } from "vitest";
import {
  formatAuditBenchmarkScoreAsMarkdown,
  gradeAuditBenchmarkScore,
  scoreAuditBenchmarkRun,
} from "@procli/audit/benchmark/audit-benchmark-score";
import type { AuditBenchmarkRunResult } from "../../../../src/audit/quality/audit-benchmark-types";

function makeRunResult(
  overrides: Partial<AuditBenchmarkRunResult> = {},
): AuditBenchmarkRunResult {
  return {
    totalCases: 2,
    passedCases: 2,
    failedCases: 0,
    passed: true,
    caseResults: [
      {
        caseId: "secure-saas",
        caseName: "Secure SaaS",
        fixturePath: "tests/fixtures/audit-v2/secure-saas",
        tags: ["secure", "false-positive"],
        passed: true,
        expectedFindingResults: [],
        forbiddenFindingResults: [
          {
            expectation: {
              patternId: "P04-V2",
              filePath: "src/app/api/users/route.ts",
            },
            matched: false,
            matchingFindings: [],
          },
        ],
        missingExpectedFindings: [],
        unexpectedForbiddenFindings: [],
        actualFindingCount: 0,
        launchBlockingCount: 0,
      },
      {
        caseId: "vulnerable-saas",
        caseName: "Vulnerable SaaS",
        fixturePath: "tests/fixtures/audit-v2/vulnerable-saas",
        tags: ["vulnerable", "true-positive"],
        passed: true,
        expectedFindingResults: [
          {
            expectation: {
              patternId: "P04-V2",
              filePath: "src/app/api/users/route.ts",
              severity: "critical",
            },
            matched: true,
            matchingFindings: [
              {
                patternId: "P04-V2",
                patternName: "private-route-auth-v2",
                file: "src/app/api/users/route.ts",
                line: 1,
                severity: "critical",
                confidence: "high",
                status: "found",
                title: "Admin route with no visible authentication guard",
                whatIsWrong: "Admin route has no auth.",
                whyThisHappened: "Route is directly reachable.",
                whatToDo: "Add server-side auth.",
                launchBlocking: true,
              },
            ],
          },
          {
            expectation: {
              patternId: "P12-V2",
              filePath: "src/app/api/ai/route.ts",
              severity: "high",
            },
            matched: true,
            matchingFindings: [
              {
                patternId: "P12-V2",
                patternName: "expensive-rate-limit-v2",
                file: "src/app/api/ai/route.ts",
                line: 8,
                severity: "high",
                confidence: "medium",
                status: "found",
                title: "AI call without visible rate limiting",
                whatIsWrong: "AI call has no rate limit.",
                whyThisHappened: "Provider call happens before control.",
                whatToDo: "Add rate limiting.",
                launchBlocking: true,
              },
            ],
          },
        ],
        forbiddenFindingResults: [],
        missingExpectedFindings: [],
        unexpectedForbiddenFindings: [],
        actualFindingCount: 2,
        launchBlockingCount: 2,
      },
    ],
    summary: {
      expectedFindingCount: 2,
      matchedExpectedFindingCount: 2,
      missingExpectedFindingCount: 0,
      forbiddenFindingCount: 1,
      unexpectedForbiddenFindingCount: 0,
      actualFindingCount: 2,
      launchBlockingCount: 2,
    },
    ...overrides,
  };
}

describe("audit benchmark score", () => {
  test("scores a perfect benchmark run as production-ready", () => {
    const score = scoreAuditBenchmarkRun(makeRunResult());

    expect(score.score).toBe(100);
    expect(score.grade).toBe("A+");
    expect(score.recallScore).toBe(100);
    expect(score.falsePositiveControlScore).toBe(100);
    expect(score.launchSafetyScore).toBe(100);
    expect(score.productionReadiness).toBe("excellent");
    expect(score.recommendedActions).toEqual([]);
  });

  test("grades score bands consistently", () => {
    expect(gradeAuditBenchmarkScore(98)).toBe("A+");
    expect(gradeAuditBenchmarkScore(92)).toBe("A");
    expect(gradeAuditBenchmarkScore(85)).toBe("B");
    expect(gradeAuditBenchmarkScore(75)).toBe("C");
    expect(gradeAuditBenchmarkScore(65)).toBe("D");
    expect(gradeAuditBenchmarkScore(40)).toBe("F");
  });

  test("penalizes missing expected vulnerable findings strongly", () => {
    const result = makeRunResult({
      passedCases: 1,
      failedCases: 1,
      passed: false,
      caseResults: [
        makeRunResult().caseResults[0]!,
        {
          ...makeRunResult().caseResults[1]!,
          passed: false,
          expectedFindingResults: [
            {
              expectation: {
                patternId: "P04-V2",
                filePath: "src/app/api/users/route.ts",
                severity: "critical",
              },
              matched: false,
              matchingFindings: [],
            },
          ],
          missingExpectedFindings: [
            {
              patternId: "P04-V2",
              filePath: "src/app/api/users/route.ts",
              severity: "critical",
            },
          ],
          actualFindingCount: 0,
          launchBlockingCount: 0,
        },
      ],
      summary: {
        expectedFindingCount: 1,
        matchedExpectedFindingCount: 0,
        missingExpectedFindingCount: 1,
        forbiddenFindingCount: 1,
        unexpectedForbiddenFindingCount: 0,
        actualFindingCount: 0,
        launchBlockingCount: 0,
      },
    });

    const score = scoreAuditBenchmarkRun(result);

    expect(score.score).toBeLessThan(80);
    expect(score.recallScore).toBe(0);
    expect(score.productionReadiness).not.toBe("excellent");
    expect(score.recommendedActions).toEqual(
      expect.arrayContaining([
        expect.stringContaining("missing expected findings"),
      ]),
    );
  });

  test("penalizes forbidden findings in secure fixtures as false positives", () => {
    const secureCase = {
      ...makeRunResult().caseResults[0]!,
      passed: false,
      forbiddenFindingResults: [
        {
          expectation: {
            patternId: "P04-V2",
            filePath: "src/app/api/users/route.ts",
          },
          matched: true,
          matchingFindings: [
            {
              patternId: "P04-V2",
              patternName: "private-route-auth-v2",
              file: "src/app/api/users/route.ts",
              line: 1,
              severity: "high",
              confidence: "high",
              status: "found",
              title: "Private route with no visible authentication guard",
              whatIsWrong: "False positive auth finding.",
              whyThisHappened: "Detector missed guard.",
              whatToDo: "Improve guard recognition.",
              launchBlocking: true,
            },
          ],
        },
      ],
      unexpectedForbiddenFindings: [
        {
          patternId: "P04-V2",
          filePath: "src/app/api/users/route.ts",
        },
      ],
      actualFindingCount: 1,
      launchBlockingCount: 1,
    };

    const result = makeRunResult({
      passedCases: 1,
      failedCases: 1,
      passed: false,
      caseResults: [secureCase, makeRunResult().caseResults[1]!],
      summary: {
        expectedFindingCount: 2,
        matchedExpectedFindingCount: 2,
        missingExpectedFindingCount: 0,
        forbiddenFindingCount: 1,
        unexpectedForbiddenFindingCount: 1,
        actualFindingCount: 3,
        launchBlockingCount: 3,
      },
    });

    const score = scoreAuditBenchmarkRun(result);

    expect(score.falsePositiveControlScore).toBe(0);
    expect(score.score).toBeLessThan(90);
    expect(score.recommendedActions).toEqual(
      expect.arrayContaining([expect.stringContaining("false positives")]),
    );
  });

  test("handles empty benchmark runs without crashing", () => {
    const score = scoreAuditBenchmarkRun({
      totalCases: 0,
      passedCases: 0,
      failedCases: 0,
      passed: true,
      caseResults: [],
      summary: {
        expectedFindingCount: 0,
        matchedExpectedFindingCount: 0,
        missingExpectedFindingCount: 0,
        forbiddenFindingCount: 0,
        unexpectedForbiddenFindingCount: 0,
        actualFindingCount: 0,
        launchBlockingCount: 0,
      },
    });

    expect(score.score).toBe(0);
    expect(score.grade).toBe("F");
    expect(score.productionReadiness).toBe("not_ready");
    expect(score.recommendedActions).toEqual(
      expect.arrayContaining([expect.stringContaining("benchmark cases")]),
    );
  });

  test("formats benchmark score as auditor-readable markdown", () => {
    const score = scoreAuditBenchmarkRun(makeRunResult());
    const markdown = formatAuditBenchmarkScoreAsMarkdown(score);

    expect(markdown).toContain("Audit Benchmark Score");
    expect(markdown).toContain("100");
    expect(markdown).toContain("A+");
    expect(markdown).toContain("Recall");
    expect(markdown).toContain("False-positive control");
    expect(markdown).toContain("Launch safety");
  });
});
