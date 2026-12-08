import type { Finding } from "./finding";

export type AuditSummary = {
  critical: number;
  high: number;
  warning: number;
  info: number;
};

export type AuditReport = {
  /**
   * ISO timestamp for when the scan completed.
   */
  scannedAt: string;

  /**
   * Number of files scanned after exclusions.
   */
  filesScanned: number;

  /**
   * Number of audit patterns available during this scan.
   */
  patternsRun: number;

  /**
   * Scan duration in milliseconds.
   */
  elapsedMs: number;

  /**
   * Finding count by severity.
   */
  summary: AuditSummary;

  /**
   * All findings produced by the scanner.
   */
  findings: Finding[];

  /**
   * Clear boundaries of what procli audit did not check.
   */
  limitations: string[];
};

export function createEmptySummary(): AuditSummary {
  return {
    critical: 0,
    high: 0,
    warning: 0,
    info: 0,
  };
}

export function countFindingsBySeverity(findings: Finding[]): AuditSummary {
  const summary = createEmptySummary();

  for (const finding of findings) {
    summary[finding.severity] += 1;
  }

  return summary;
}

export function totalFindings(summary: AuditSummary): number {
  return summary.critical + summary.high + summary.warning + summary.info;
}