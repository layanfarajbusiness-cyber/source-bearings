import { describe, expect, test } from "vitest";
import {
  runAuditBenchmark,
  runAuditBenchmarkCase,
} from "@procli/audit/benchmark/audit-benchmark-runner";
import type {
  AuditBenchmarkCase,
  AuditBenchmarkRunAdapter,
} from "../../../../src/audit/quality/audit-benchmark-types";

const secureCase: AuditBenchmarkCase = {
  id: "secure-saas",
  name: "Secure SaaS",
  description: "A secure fixture should not produce launch-blocking findings.",
  fixturePath: "tests/fixtures/audit-v2/secure-saas",
  expectedFindings: [],
  forbiddenFindings: [
    {
      patternId: "P04-V2",
      filePath: "src/app/api/users/route.ts",
    },
    {
      patternId: "P12-V2",
      filePath: "src/app/api/ai/route.ts",
    },
  ],
  tags: ["secure", "false-positive"],
};

const vulnerableCase: AuditBenchmarkCase = {
  id: "vulnerable-saas",
  name: "Vulnerable SaaS",
  description: "A vulnerable fixture should detect core launch-blocking risks.",
  fixturePath: "tests/fixtures/audit-v2/vulnerable-saas",
  expectedFindings: [
    {
      patternId: "P04-V2",
      filePath: "src/app/api/users/route.ts",
      severity: "critical",
    },
    {
      patternId: "P07-V2",
      filePath: "src/app/api/users/route.ts",
      severity: "high",
    },
    {
      patternId: "P12-V2",
      filePath: "src/app/api/ai/route.ts",
      severity: "high",
    },
  ],
  forbiddenFindings: [],
  tags: ["vulnerable", "true-positive"],
};

const passingAdapter: AuditBenchmarkRunAdapter = async (benchmarkCase) => {
  if (benchmarkCase.id === "secure-saas") {
    return {
      findings: [],
      summary: {
        findingCount: 0,
        launchBlockingCount: 0,
      },
    };
  }

  return {
    findings: [
      {
        patternId: "P04-V2",
        patternName: "private-route-auth-v2",
        file: "src/app/api/users/route.ts",
        line: 1,
        severity: "critical",
        confidence: "high",
        status: "found",
        title: "Admin route with no visible authentication guard",
        whatIsWrong: "Admin route is missing authentication.",
        whyThisHappened: "The route trusts direct access.",
        whatToDo: "Add server-side auth.",
        launchBlocking: true,
      },
      {
        patternId: "P07-V2",
        patternName: "write-validation-v2",
        file: "src/app/api/users/route.ts",
        line: 10,
        severity: "high",
        confidence: "high",
        status: "found",
        title: "Database write without visible validation",
        whatIsWrong: "Request body reaches a write.",
        whyThisHappened: "Input was not parsed first.",
        whatToDo: "Validate with a schema.",
        launchBlocking: true,
      },
      {
        patternId: "P12-V2",
        patternName: "expensive-rate-limit-v2",
        file: "src/app/api/ai/route.ts",
        line: 8,
        severity: "high",
        confidence: "medium",
        status: "found",
        title: "AI call without visible rate limiting",
        whatIsWrong: "AI call can be triggered repeatedly.",
        whyThisHappened: "No rate limit before provider call.",
        whatToDo: "Add rate limiting before execution.",
        launchBlocking: true,
      },
    ],
    summary: {
      findingCount: 3,
      launchBlockingCount: 3,
    },
  };
};

describe("audit benchmark runner", () => {
  test("runs one benchmark case and marks it as passed when expected findings match", async () => {
    const result = await runAuditBenchmarkCase(vulnerableCase, passingAdapter);

    expect(result.caseId).toBe("vulnerable-saas");
    expect(result.passed).toBe(true);
    expect(result.expectedFindingResults).toHaveLength(3);
    expect(result.expectedFindingResults.every((item) => item.matched)).toBe(
      true,
    );
    expect(result.forbiddenFindingResults).toEqual([]);
    expect(result.actualFindingCount).toBe(3);
    expect(result.launchBlockingCount).toBe(3);
  });

  test("marks secure benchmark as passed when forbidden findings are absent", async () => {
    const result = await runAuditBenchmarkCase(secureCase, passingAdapter);

    expect(result.caseId).toBe("secure-saas");
    expect(result.passed).toBe(true);
    expect(result.expectedFindingResults).toEqual([]);
    expect(result.forbiddenFindingResults).toHaveLength(2);
    expect(result.forbiddenFindingResults.every((item) => item.matched)).toBe(
      false,
    );
    expect(result.actualFindingCount).toBe(0);
  });

  test("fails a benchmark case when an expected finding is missing", async () => {
    const result = await runAuditBenchmarkCase(vulnerableCase, async () => ({
      findings: [],
      summary: {
        findingCount: 0,
        launchBlockingCount: 0,
      },
    }));

    expect(result.passed).toBe(false);
    expect(result.expectedFindingResults).toHaveLength(3);
    expect(result.expectedFindingResults.every((item) => item.matched)).toBe(
      false,
    );
    expect(result.missingExpectedFindings).toHaveLength(3);
  });

  test("fails a benchmark case when a forbidden finding appears", async () => {
    const result = await runAuditBenchmarkCase(secureCase, async () => ({
      findings: [
        {
          patternId: "P04-V2",
          patternName: "private-route-auth-v2",
          file: "src/app/api/users/route.ts",
          line: 1,
          severity: "high",
          confidence: "high",
          status: "found",
          title: "Private route with no visible authentication guard",
          whatIsWrong: "Auth missing.",
          whyThisHappened: "Route is directly reachable.",
          whatToDo: "Add auth.",
          launchBlocking: true,
        },
      ],
      summary: {
        findingCount: 1,
        launchBlockingCount: 1,
      },
    }));

    expect(result.passed).toBe(false);
    expect(result.forbiddenFindingResults).toHaveLength(2);
    expect(result.forbiddenFindingResults[0]?.matched).toBe(true);
    expect(result.unexpectedForbiddenFindings).toHaveLength(1);
  });

  test("runs a full benchmark suite and summarizes pass/fail counts", async () => {
    const result = await runAuditBenchmark({
      cases: [secureCase, vulnerableCase],
      runCase: passingAdapter,
    });

    expect(result.totalCases).toBe(2);
    expect(result.passedCases).toBe(2);
    expect(result.failedCases).toBe(0);
    expect(result.passed).toBe(true);
    expect(result.caseResults).toHaveLength(2);
    expect(result.summary.expectedFindingCount).toBe(3);
    expect(result.summary.matchedExpectedFindingCount).toBe(3);
    expect(result.summary.unexpectedForbiddenFindingCount).toBe(0);
  });

  test("keeps running remaining benchmark cases when one case fails", async () => {
    const result = await runAuditBenchmark({
      cases: [secureCase, vulnerableCase],
      runCase: async (benchmarkCase) => {
        if (benchmarkCase.id === "secure-saas") {
          return {
            findings: [
              {
                patternId: "P04-V2",
                patternName: "private-route-auth-v2",
                file: "src/app/api/users/route.ts",
                line: 1,
                severity: "high",
                confidence: "high",
                status: "found",
                title: "Private route with no visible authentication guard",
                whatIsWrong: "Auth missing.",
                whyThisHappened: "Route is directly reachable.",
                whatToDo: "Add auth.",
                launchBlocking: true,
              },
            ],
            summary: {
              findingCount: 1,
              launchBlockingCount: 1,
            },
          };
        }

        return passingAdapter(benchmarkCase);
      },
    });

    expect(result.totalCases).toBe(2);
    expect(result.passedCases).toBe(1);
    expect(result.failedCases).toBe(1);
    expect(result.passed).toBe(false);
    expect(result.caseResults.map((item) => item.caseId)).toEqual([
      "secure-saas",
      "vulnerable-saas",
    ]);
  });
});
