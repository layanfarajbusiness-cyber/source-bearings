import type { AuditContext } from "../types/audit-context";
import type { ClassifiedFile } from "../types/file-role";
import type { DetectionResult, Pattern } from "../types/pattern";
import { runAuditV2ContractFromContext } from "../contract-runner-adapter";
import type { AuditV2ContractFinding } from "../contract-runner";

export type DetectorRunOptions = {
  /**
   * Default true.
   * Runs the canonical Audit V2 contract engine.
   */
  includeAuditV2?: boolean;

  /**
   * Reserved for future deep cross-file runtime mode.
   * Kept so existing callers do not break.
   */
  includeExperimentalCrossFile?: boolean;

  /**
   * Legacy escape hatch for old tests only.
   * Production audit should not pass this.
   */
  patterns?: Pattern[];
};

export function runDetectors(
  files: ClassifiedFile[],
  context: AuditContext,
  options: DetectorRunOptions = {},
): DetectionResult[] {
  const normalizedContext: AuditContext = {
    ...context,
    files,
    fileMap: context.fileMap ?? new Map(files.map((file) => [file.path, file])),
  };

  if (options.patterns) {
    return runPatternSet(files, normalizedContext, options.patterns);
  }

  if (options.includeAuditV2 === false) {
    return [];
  }

  return runAuditV2ContractFromContext(normalizedContext, {
    includeCrossFileTaint: options.includeExperimentalCrossFile === true,
  }).findings.map(contractFindingToDetectionResult);
}

export function runPatternSet(
  files: ClassifiedFile[],
  context: AuditContext,
  patterns: Pattern[],
): DetectionResult[] {
  const findings: DetectionResult[] = [];

  for (const file of files) {
    for (const pattern of patterns) {
      if (!file.roles.some((role) => pattern.appliesToRoles.includes(role))) {
        continue;
      }

      try {
        findings.push(...pattern.detect(file, context));
      } catch {
        continue;
      }
    }
  }

  return sortFindings(findings);
}

function contractFindingToDetectionResult(
  finding: AuditV2ContractFinding,
): DetectionResult {
  return {
    patternId: finding.patternId,
    patternName: finding.patternName,
    status: finding.status,
    severity: finding.severity,
    confidence: finding.confidence,
    title: finding.patternName,
    file: finding.file,
    line: finding.line,
    whatIsWrong: finding.whatIsWrong,
    whyThisHappened: finding.whyThisHappened,
    whatToDo: `${finding.whatToDo}\n\nLimitations: ${finding.limitations}`,
    launchBlocking:
      finding.status === "found" &&
      finding.confidence === "high" &&
      (finding.severity === "critical" || finding.severity === "high"),
    fingerprint: finding.fingerprint,
    note: finding.evidence,
  };
}

function sortFindings(findings: DetectionResult[]): DetectionResult[] {
  return [...findings].sort((a, b) => {
    return (
      severityScore(b.severity) - severityScore(a.severity) ||
      confidenceScore(b.confidence) - confidenceScore(a.confidence) ||
      a.file.localeCompare(b.file) ||
      a.line - b.line
    );
  });
}

function severityScore(severity: DetectionResult["severity"]): number {
  switch (severity) {
    case "critical":
      return 4;
    case "high":
      return 3;
    case "warning":
      return 2;
    case "info":
      return 1;
    default:
      return 0;
  }
}

function confidenceScore(confidence: DetectionResult["confidence"]): number {
  switch (confidence) {
    case "high":
      return 3;
    case "medium":
      return 2;
    case "low":
      return 1;
    default:
      return 0;
  }
}
