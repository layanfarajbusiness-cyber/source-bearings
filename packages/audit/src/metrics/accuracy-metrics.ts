import type { Confidence, Severity } from "../types/finding";
import type { DetectionResult } from "../types/pattern";

export type AuditAccuracyMetrics = {
  scannerVersion: string;
  ruleVersion: string;
  rulesRun: string[];
  totalFindings: number;
  findingsByRule: Record<string, number>;
  findingsBySeverity: Partial<Record<Severity, number>>;
  findingsByConfidence: Partial<Record<Confidence, number>>;
  detectorErrorCount: number;
  failedDetectorIds: string[];
  parserScanLimitationCount: number;
  skippedFileCount?: number;
};

export type AuditAccuracyMetricsInput = {
  findings: readonly DetectionResult[];
  patternIdsRun?: readonly string[];
  diagnostics?: {
    detectorErrorCount?: number;
    failedDetectorIds?: readonly string[];
    scanLimitations?: readonly string[];
  };
  scanLimitations?: readonly string[];
  skippedFileCount?: number;
  scannerVersion?: string;
  ruleVersion?: string;
};

export function buildAuditAccuracyMetrics(
  input: AuditAccuracyMetricsInput,
): AuditAccuracyMetrics {
  const rulesRun = [...(input.patternIdsRun ?? [])];
  const scanLimitations =
    input.scanLimitations ?? input.diagnostics?.scanLimitations ?? [];

  return {
    scannerVersion: input.scannerVersion ?? "audit-v2-contract-runner",
    ruleVersion:
      input.ruleVersion ?? `audit-v2:${rulesRun.length || "unknown"}`,
    rulesRun,
    totalFindings: input.findings.length,
    findingsByRule: countBy(input.findings, (finding) => finding.patternId),
    findingsBySeverity: countBy(
      input.findings,
      (finding) => finding.severity,
    ) as Partial<Record<Severity, number>>,
    findingsByConfidence: countBy(
      input.findings,
      (finding) => finding.confidence,
    ) as Partial<Record<Confidence, number>>,
    detectorErrorCount: input.diagnostics?.detectorErrorCount ?? 0,
    failedDetectorIds: uniqueStrings(input.diagnostics?.failedDetectorIds ?? []),
    parserScanLimitationCount: scanLimitations.length,
    skippedFileCount: input.skippedFileCount,
  };
}

function countBy<T>(
  values: readonly T[],
  keyFor: (value: T) => string,
): Record<string, number> {
  const counts: Record<string, number> = {};

  for (const value of values) {
    const key = keyFor(value);
    counts[key] = (counts[key] ?? 0) + 1;
  }

  return counts;
}

function uniqueStrings(values: readonly string[]): string[] {
  return [...new Set(values.filter((value) => value.trim().length > 0))].sort();
}
