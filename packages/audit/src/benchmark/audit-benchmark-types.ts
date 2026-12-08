export type AuditBenchmarkRiskFamily =
  | "auth"
  | "authorization"
  | "idor"
  | "validation"
  | "write_validation"
  | "rate_limit"
  | "secrets"
  | "supabase"
  | "security_config"
  | "dependency"
  | "data_boundary"
  | "cross_file_taint"
  | "unknown";

export type AuditBenchmarkGrade = "A+" | "A" | "B" | "C" | "D" | "F";

export type AuditBenchmarkFinding = {
  patternId?: string;
  patternName?: string;
  title?: string;
  file?: string;
  filePath?: string;
  severity?: string;
  confidence?: string;
  launchBlocking?: boolean;
  riskFamily?: AuditBenchmarkRiskFamily;
};

export type AuditBenchmarkExpectedFinding = {
  patternId?: string;
  patternName?: string;
  title?: string;
  file?: string;
  filePath?: string;
  severity?: string;
  riskFamily?: AuditBenchmarkRiskFamily;
};

export type AuditBenchmarkCase = {
  id?: string;
  caseId?: string;
  name?: string;
  fixturePath?: string;
  fixtureRoot?: string;
  expectedFindings?: AuditBenchmarkExpectedFinding[];
  forbiddenFindings?: AuditBenchmarkExpectedFinding[];
};

export type AuditBenchmarkAdapterResult = {
  findings: AuditBenchmarkFinding[];
  summary?: Record<string, unknown>;
};

export type AuditBenchmarkAdapter = (
  benchmarkCase: AuditBenchmarkCase,
) => Promise<AuditBenchmarkAdapterResult>;

export type AuditBenchmarkFindingMatchResult = {
  expectation: AuditBenchmarkExpectedFinding;
  matched: boolean;
  actualFinding?: AuditBenchmarkFinding;
};

export type AuditBenchmarkCaseResult = {
  caseId: string;
  name: string;
  passed: boolean;
  actualFindings: AuditBenchmarkFinding[];
  findings: AuditBenchmarkFinding[];
  expectedFindings: AuditBenchmarkExpectedFinding[];
  forbiddenFindings: AuditBenchmarkExpectedFinding[];
  expectedFindingResults: AuditBenchmarkFindingMatchResult[];
  forbiddenFindingResults: AuditBenchmarkFindingMatchResult[];
  missingExpectedFindings: AuditBenchmarkExpectedFinding[];
  forbiddenActualFindings: AuditBenchmarkFinding[];
  unexpectedForbiddenFindings: AuditBenchmarkFinding[];
  unexpectedFindings: AuditBenchmarkFinding[];
  failures: string[];
  actualFindingCount: number;
  launchBlockingCount: number;
};

export type AuditBenchmarkRunResult = {
  totalCases: number;
  passedCases: number;
  failedCases: number;
  passRate: number;
  cases: AuditBenchmarkCaseResult[];
  caseResults: AuditBenchmarkCaseResult[];
};

export type AuditBenchmarkScorecard = {
  score: number;
  grade: AuditBenchmarkGrade;
  productionReady: boolean;
  productionReadiness: "excellent" | "ready" | "needs_work" | "not_ready";
  recallScore: number;
  detectionScore: number;
  launchSafetyScore: number;
  falsePositiveControlScore: number;
  evidenceScore: number;
  coverageScore: number;
  casePassRate: number;
  totalCases: number;
  passedCases: number;
  failedCases: number;
  missingExpectedFindingCount: number;
  forbiddenFindingCount: number;
  recommendedActions: string[];
};
