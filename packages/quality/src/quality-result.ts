import type { QualityScanMode } from "./modes/quality-scan-mode.types";
import type { BaselineComparison } from "./baseline/baseline.types";
import type { Finding, GroupedFinding } from "./findings/finding.types";
import type { FindingImpact, FindingPriority } from "./classification";
import type { ProjectProfile } from "./profiler/project-profile.types";
import type { QualityGrade, QualitySubscores } from "./scoring/scoring.types";
import type { Recommendation } from "./recommendations/recommendation.types";
import type { QualityFindingStatusSummary } from "./reporting/finding-status-summary";
import type { QualityScoreExplanation } from "./scoring/score-explanation";
const CRITICAL_TEXT_2 = "critical";

const PROCLI_QUALITY_TEXT = "procli-quality";
const CRITICAL_TEXT = CRITICAL_TEXT_2;
const THRESHOLD_45 = 45;
const THRESHOLD_80 = 80;
const THRESHOLD_90 = 90;

const MAX_SCORE = 100;

export type QualityToolName = "procli-quality";

export type QualityReport = {
  manifest?: unknown;
  parsedFiles?: unknown[];
  errors?: string[];
  warnings?: string[];
  shadowFindings?: Finding[];
  stats?: {
    files?: Record<string, unknown>;
    output?: Record<string, unknown>;
  };

  tool: QualityToolName;
  version: string;
  schemaVersion: "1.0.0";
  scannedAt: string;
  project: ProjectProfile;
  summary: QualityReportSummary;
  findings: Finding[];
  groupedFindings: GroupedFinding[];
  groups?: GroupedFinding[];
  skippedFiles: SkippedFile[];
  recommendations: Recommendation[];
  baseline?: BaselineComparison;
  metadata: QualityReportMetadata;
};

export type QualityReportSummary = {
  overallScore: number;
  grade: QualityGrade;
  criticalCount: number;
  warningCount: number;
  infoCount: number;
  byImpact?: Record<FindingImpact, number>;
  byPriority?: Record<FindingPriority, number>;
  bySeverity?: Record<"critical" | "warning" | "info", number>;
  totalFindings: number;
  filesScanned: number;
  filesSkipped: number;
  linesAnalyzed: number;
  subscores: QualitySubscores;
};

export type SkippedFile = {
  path: string;
  reason: string;
};

export type QualityReportMetadata = {
  durationMs: number;
  configPath?: string;
  baselineUsed: boolean;
  scanMode?: QualityScanMode;
  baselinePath?: string;
  parserErrors?: number;
  ruleErrors?: number;
  unsupportedFiles?: number;
  groupedFindings?: {
    total: number;
    shown: number;
    hidden: number;
    capped: boolean;
    cap: number;
  };
  findingStatus?: QualityFindingStatusSummary;
  scoreExplanation?: QualityScoreExplanation;

  /**
   * Compact internal performance counters.
   * Full per-rule profiles are intentionally kept out of the public report
   * until the JSON schema is intentionally versioned.
   */
  rulePerformance?: {
    scanSizeClass?: "small" | "medium" | "large" | "extra-large";
    scanBudgetMs?: number;
    scanBudgetStatus?: "within-budget" | "over-budget";
    scanBudgetViolations?: Array<{
      code: string;
      message: string;
      actual: number;
      limit: number;
      ruleId?: string;
    }>;
    totalDurationMs: number;
    profiledRules: number;
    slowRules: number;
    criticalRules: number;
    slowestRules: Array<{
      ruleId: string;
      ruleName: string;
      category: string;
      durationMs: number;
      findingCount: number;
      rating: "fast" | "moderate" | "slow" | "critical";
    }>;
  };
};

export type QualityReportCounts = {
  critical: number;
  warning: number;
  info: number;
  total: number;
};

export type QualityReportStatus =
  | "strong"
  | "acceptable"
  | "needs-improvement"
  | "high-risk"
  | "scan-blocked";

export function createEmptyQualityReport(input: {
  version: string;
  scannedAt: string;
  project: ProjectProfile;
  durationMs?: number;
  configPath?: string;
}): QualityReport {
  return {
    tool: PROCLI_QUALITY_TEXT,
    version: input.version,
    schemaVersion: "1.0.0",
    scannedAt: input.scannedAt,
    project: input.project,
    summary: {
      overallScore: MAX_SCORE,
      grade: "A",
      criticalCount: 0,
      warningCount: 0,
      infoCount: 0,
      totalFindings: 0,
      filesScanned: 0,
      filesSkipped: 0,
      linesAnalyzed: 0,
      subscores: {
        architecture: MAX_SCORE,
        typeSafety: MAX_SCORE,
        maintainability: MAX_SCORE,
        testing: MAX_SCORE,
        uiQuality: MAX_SCORE,
        dataApiQuality: MAX_SCORE,
        performance: MAX_SCORE,
        configuration: MAX_SCORE,
      },
    },
    findings: [],
    groupedFindings: [],
    skippedFiles: [],
    recommendations: [],
    metadata: {
      durationMs: input.durationMs ?? 0,
      configPath: input.configPath,
      baselineUsed: false,
    },
  };
}

export function getQualityReportCounts(report: QualityReport): QualityReportCounts {
  return {
    critical: report.summary.criticalCount,
    warning: report.summary.warningCount,
    info: report.summary.infoCount,
    total: report.summary.totalFindings,
  };
}

export function hasCriticalFindings(report: QualityReport): boolean {
  return report.summary.criticalCount > 0;
}

export function hasWarningFindings(report: QualityReport): boolean {
  return report.summary.warningCount > 0;
}

export function hasFindings(report: QualityReport): boolean {
  return report.summary.totalFindings > 0;
}

export function getQualityReportStatus(report: QualityReport): QualityReportStatus {
  if (hasCriticalFindings(report)) {
    return "high-risk";
  }

  if (report.summary.overallScore >= THRESHOLD_90) {
    return "strong";
  }

  if (report.summary.overallScore >= THRESHOLD_80) {
    return "acceptable";
  }

  if (report.summary.overallScore >= THRESHOLD_45) {
    return "needs-improvement";
  }

  return "scan-blocked";
}

export function filterFindingsBySeverity(
  report: QualityReport,
  severity: "critical" | "warning" | "info",
): Finding[] {
  return report.findings.filter((finding) => finding.severity === severity);
}

export function getTopFindings(
  report: QualityReport,
  limit = 10,
): Finding[] {
  return report.findings.slice(0, Math.max(0, limit));
}

export function getFindingsByFile(report: QualityReport): Map<string, Finding[]> {
  const findingsByFile = new Map<string, Finding[]>();

  for (const finding of report.findings) {
    const existing = findingsByFile.get(finding.filePath) ?? [];
    existing.push(finding);
    findingsByFile.set(finding.filePath, existing);
  }

  return findingsByFile;
}

export function getMostAffectedFiles(
  report: QualityReport,
  limit = 10,
): Array<{
  filePath: string;
  findingCount: number;
  criticalCount: number;
  warningCount: number;
  infoCount: number;
}> {
  const findingsByFile = getFindingsByFile(report);

  return [...findingsByFile.entries()]
    .map(([filePath, findings]) => ({
      filePath,
      findingCount: findings.length,
      criticalCount: findings.filter((finding) => finding.severity === CRITICAL_TEXT)
        .length,
      warningCount: findings.filter((finding) => finding.severity === "warning")
        .length,
      infoCount: findings.filter((finding) => finding.severity === "info").length,
    }))
    .sort((left, right) => {
      if (right.criticalCount !== left.criticalCount) {
        return right.criticalCount - left.criticalCount;
      }

      if (right.warningCount !== left.warningCount) {
        return right.warningCount - left.warningCount;
      }

      return right.findingCount - left.findingCount;
    })
    .slice(0, Math.max(0, limit));
}

export function assertQualityReport(value: unknown): asserts value is QualityReport {
  if (!isQualityReport(value)) {
    throw new Error("Invalid procli quality report.");
  }
}

export function isQualityReport(value: unknown): value is QualityReport {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const report = value as Partial<QualityReport>;

  return (
    report.tool === PROCLI_QUALITY_TEXT &&
    typeof report.version === "string" &&
    report.schemaVersion === "1.0.0" &&
    typeof report.scannedAt === "string" &&
    typeof report.project === "object" &&
    report.project !== null &&
    typeof report.summary === "object" &&
    report.summary !== null &&
    Array.isArray(report.findings) &&
    Array.isArray(report.groupedFindings) &&
    Array.isArray(report.skippedFiles) &&
    Array.isArray(report.recommendations) &&
    typeof report.metadata === "object" &&
    report.metadata !== null
  );
}
