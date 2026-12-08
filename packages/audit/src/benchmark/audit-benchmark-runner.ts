import type {
  AuditBenchmarkAdapter,
  AuditBenchmarkCase,
  AuditBenchmarkCaseResult,
  AuditBenchmarkExpectedFinding,
  AuditBenchmarkFinding,
  AuditBenchmarkFindingMatchResult,
  AuditBenchmarkRunResult,
} from "./audit-benchmark-types";

type BenchmarkInput =
  | AuditBenchmarkCase[]
  | {
      cases?: AuditBenchmarkCase[];
      fixtures?: AuditBenchmarkCase[];
      benchmarkCases?: AuditBenchmarkCase[];
      adapter?: AuditBenchmarkAdapter;
      auditAdapter?: AuditBenchmarkAdapter;
      runner?: AuditBenchmarkAdapter;
      runCase?: AuditBenchmarkAdapter;
    };

type ExtendedExpectedFinding = AuditBenchmarkExpectedFinding & {
  titleIncludes?: string;
  noteIncludes?: string;
  launchBlocking?: boolean;
};

type ExtendedBenchmarkFinding = AuditBenchmarkFinding & {
  note?: string;
};

type ExtendedBenchmarkCase = AuditBenchmarkCase & {
  fixturePath?: string;
  tags?: string[];
};

type AdapterResult = {
  findings?: AuditBenchmarkFinding[];
  summary?: {
    findingCount?: number;
    launchBlockingCount?: number;
  };
};

export async function runAuditBenchmarkCase(
  benchmarkCase: AuditBenchmarkCase,
  adapter: AuditBenchmarkAdapter,
): Promise<AuditBenchmarkCaseResult> {
  const actualResult = (await adapter(benchmarkCase)) as AdapterResult;
  const findings = actualResult.findings ?? [];

  const expectedFindings = benchmarkCase.expectedFindings ?? [];
  const forbiddenFindings = benchmarkCase.forbiddenFindings ?? [];

  const expectedFindingResults = expectedFindings.map((expectation) =>
    matchExpectedFinding(expectation, findings),
  );

  const forbiddenFindingResults = forbiddenFindings.map((expectation) =>
    matchExpectedFinding(expectation, findings),
  );

  const missingExpectedFindings = expectedFindingResults
    .filter((result) => !result.matched)
    .map((result) => result.expectation);

  const unexpectedForbiddenFindings = forbiddenFindingResults
    .filter((result) => result.matched)
    .map((result) => result.expectation);

  const passed =
    missingExpectedFindings.length === 0 &&
    unexpectedForbiddenFindings.length === 0;

  const extendedCase = benchmarkCase as ExtendedBenchmarkCase;

  const result = {
    caseId: benchmarkCase.id ?? "unknown-benchmark-case",
    name: benchmarkCase.name ?? benchmarkCase.id ?? "Unnamed benchmark case",
    caseName:
      benchmarkCase.name ?? benchmarkCase.id ?? "Unnamed benchmark case",
    fixturePath:
      extendedCase.fixturePath ?? benchmarkCase.id ?? "unknown-benchmark-case",
    tags: extendedCase.tags ?? [],
    passed,
    findings,
    actualFindings: findings,
    expectedFindings,
    forbiddenFindings,
    expectedFindingResults,
    forbiddenFindingResults,
    missingExpectedFindings,
    unexpectedForbiddenFindings,
    unexpectedFindings: unexpectedForbiddenFindings,
    forbiddenActualFindings: unexpectedForbiddenFindings,
    actualFindingCount: findings.length,
    launchBlockingCount:
      actualResult.summary?.launchBlockingCount ??
      findings.filter((finding) => finding.launchBlocking).length,
    failures: buildCaseFailures({
      missingExpectedFindings,
      unexpectedForbiddenFindings,
    }),
  };

  return result;
}

export async function runAuditBenchmark(
  input: BenchmarkInput,
  adapter?: AuditBenchmarkAdapter,
): Promise<AuditBenchmarkRunResult> {
  const benchmarkCases = resolveBenchmarkCases(input);
  const effectiveAdapter = adapter ?? resolveAdapter(input);

  if (!effectiveAdapter) {
    throw new Error("runAuditBenchmark requires an audit benchmark adapter.");
  }

  const caseResults: AuditBenchmarkCaseResult[] = [];

  for (const benchmarkCase of benchmarkCases) {
    try {
      caseResults.push(
        await runAuditBenchmarkCase(benchmarkCase, effectiveAdapter),
      );
    } catch (error) {
      const failureResult = buildAdapterFailureCaseResult(benchmarkCase, error);
      caseResults.push(failureResult);
    }
  }

  const passedCases = caseResults.filter((result) => result.passed).length;
  const failedCases = caseResults.length - passedCases;
  const summary = buildBenchmarkSummary(caseResults);

  const result = {
    totalCases: caseResults.length,
    passedCases,
    failedCases,
    passRate:
      caseResults.length === 0
        ? 0
        : Math.round((passedCases / caseResults.length) * 100),
    passed: failedCases === 0,
    cases: caseResults,
    caseResults,
    fixtureResults: caseResults,
    summary,
    failures: caseResults.flatMap((result) => result.failures ?? []),
  };

  return result;
}

function matchExpectedFinding(
  expectation: AuditBenchmarkExpectedFinding,
  findings: AuditBenchmarkFinding[],
): AuditBenchmarkFindingMatchResult {
  const matchingFindings = findings.filter((finding) =>
    findingMatchesExpectation(finding, expectation),
  );

  return {
    expectation,
    matched: matchingFindings.length > 0,
    actualFinding: matchingFindings[0],
  };
}

function findingMatchesExpectation(
  finding: AuditBenchmarkFinding,
  expectation: AuditBenchmarkExpectedFinding,
): boolean {
  const expected = expectation as ExtendedExpectedFinding;
  const actual = finding as ExtendedBenchmarkFinding;

  if (expected.patternId && finding.patternId !== expected.patternId) {
    return false;
  }

  if (
    expected.filePath &&
    normalizePath(finding.file) !== normalizePath(expected.filePath)
  ) {
    return false;
  }

  if (expected.severity && finding.severity !== expected.severity) {
    return false;
  }

  if (
    expected.titleIncludes &&
    !String(finding.title ?? "").includes(expected.titleIncludes)
  ) {
    return false;
  }

  if (
    expected.noteIncludes &&
    !String(actual.note ?? "").includes(expected.noteIncludes)
  ) {
    return false;
  }

  if (
    typeof expected.launchBlocking === "boolean" &&
    Boolean(finding.launchBlocking) !== expected.launchBlocking
  ) {
    return false;
  }

  return true;
}

function buildAdapterFailureCaseResult(
  benchmarkCase: AuditBenchmarkCase,
  error: unknown,
): AuditBenchmarkCaseResult {
  const extendedCase = benchmarkCase as ExtendedBenchmarkCase;
  const message = error instanceof Error ? error.message : String(error);

  const result = {
    caseId: benchmarkCase.id ?? "unknown-benchmark-case",
    name: benchmarkCase.name ?? benchmarkCase.id ?? "Unnamed benchmark case",
    caseName:
      benchmarkCase.name ?? benchmarkCase.id ?? "Unnamed benchmark case",
    fixturePath:
      extendedCase.fixturePath ?? benchmarkCase.id ?? "unknown-benchmark-case",
    tags: extendedCase.tags ?? [],
    passed: false,
    findings: [],
    actualFindings: [],
    expectedFindings: benchmarkCase.expectedFindings ?? [],
    forbiddenFindings: benchmarkCase.forbiddenFindings ?? [],
    expectedFindingResults: [],
    forbiddenFindingResults: [],
    missingExpectedFindings: benchmarkCase.expectedFindings ?? [],
    unexpectedForbiddenFindings: [],
    unexpectedFindings: [],
    forbiddenActualFindings: [],
    actualFindingCount: 0,
    launchBlockingCount: 0,
    failures: [`${benchmarkCase.id}: benchmark adapter failed: ${message}`],
  };

  return result;
}

function buildBenchmarkSummary(caseResults: AuditBenchmarkCaseResult[]) {
  const expectedFindingCount = caseResults.reduce(
    (sum, result) => sum + (result.expectedFindingResults ?? []).length,
    0,
  );

  const matchedExpectedFindingCount = caseResults.reduce(
    (sum, result) =>
      sum +
      (result.expectedFindingResults ?? []).filter((item) => item.matched)
        .length,
    0,
  );

  const missingExpectedFindingCount = caseResults.reduce(
    (sum, result) => sum + (result.missingExpectedFindings ?? []).length,
    0,
  );

  const forbiddenFindingCount = caseResults.reduce(
    (sum, result) => sum + (result.forbiddenFindingResults ?? []).length,
    0,
  );

  const unexpectedForbiddenFindingCount = caseResults.reduce(
    (sum, result) => sum + (result.unexpectedForbiddenFindings ?? []).length,
    0,
  );

  const actualFindingCount = caseResults.reduce(
    (sum, result) => sum + result.actualFindingCount,
    0,
  );

  const launchBlockingCount = caseResults.reduce(
    (sum, result) => sum + result.launchBlockingCount,
    0,
  );

  return {
    expectedFindingCount,
    matchedExpectedFindingCount,
    missingExpectedFindingCount,
    forbiddenFindingCount,
    unexpectedForbiddenFindingCount,
    actualFindingCount,
    launchBlockingCount,
  };
}

function buildCaseFailures(input: {
  missingExpectedFindings: AuditBenchmarkExpectedFinding[];
  unexpectedForbiddenFindings: AuditBenchmarkExpectedFinding[];
}): string[] {
  const failures: string[] = [];

  for (const finding of input.missingExpectedFindings) {
    failures.push(
      `Missing expected finding: ${finding.patternId ?? "unknown-pattern"} in ${
        finding.filePath ?? "unknown-file"
      }`,
    );
  }

  for (const finding of input.unexpectedForbiddenFindings) {
    failures.push(
      `Unexpected forbidden finding: ${finding.patternId ?? "unknown-pattern"} in ${
        finding.filePath ?? "unknown-file"
      }`,
    );
  }

  return failures;
}

function resolveBenchmarkCases(input: BenchmarkInput): AuditBenchmarkCase[] {
  if (Array.isArray(input)) {
    return input;
  }

  return input.cases ?? input.fixtures ?? input.benchmarkCases ?? [];
}

function resolveAdapter(
  input: BenchmarkInput,
): AuditBenchmarkAdapter | undefined {
  if (Array.isArray(input)) {
    return undefined;
  }

  return input.adapter ?? input.auditAdapter ?? input.runner ?? input.runCase;
}

function normalizePath(value: string | undefined): string {
  return String(value ?? "")
    .replace(/\\/g, "/")
    .replace(/^\.\//, "");
}
