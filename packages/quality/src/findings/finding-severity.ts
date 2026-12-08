import type { Finding } from "./finding.types";
const CRITICAL_TEXT = "critical";

export type FindingSeverity = "critical" | "warning" | "info";

export type SeverityRank = 3 | 2 | 1;

export type SeverityCounts = {
  critical: number;
  warning: number;
  info: number;
  total: number;
};

export type SeverityThreshold = FindingSeverity | "none";

export type SeverityDecision = {
  severity: FindingSeverity;
  rank: SeverityRank;
  blocksCi: boolean;
  label: string;
  explanation: string;
};

const SEVERITY_RANK: Record<FindingSeverity, SeverityRank> = { critical: 3, warning: 2, info: 1 };

const SEVERITY_LABEL: Record<FindingSeverity, string> = { critical: "CRITICAL", warning: "WARNING", info: "INFO" };

const SEVERITY_EXPLANATION: Record<FindingSeverity, string> = {
  critical:
    "High-impact quality issue that can seriously hurt maintainability, reliability, architecture, or future change safety.",
  warning:
    "Meaningful quality issue that should be reviewed and improved, but may not block all work immediately.",
  info:
    "Low-risk quality signal, cleanup opportunity, or maintainability note that should usually be grouped to reduce noise.",
};

const DEFAULT_FAIL_THRESHOLD: SeverityThreshold = CRITICAL_TEXT;

export function normalizeFindingSeverity(value: unknown): FindingSeverity {
  if (typeof value !== "string") {
    return "warning";
  }

  const normalized = value.trim().toLowerCase();

  if (normalized === CRITICAL_TEXT || normalized === CRITICAL_TEXT || normalized === "high") {
    return CRITICAL_TEXT;
  }

  if (
    normalized === "warning" ||
    normalized === "warn" ||
    normalized === "medium"
  ) {
    return "warning";
  }

  if (
    normalized === "info" ||
    normalized === "notice" ||
    normalized === "low" ||
    normalized === "suggestion"
  ) {
    return "info";
  }

  return "warning";
}

export function getSeverityRank(severity: FindingSeverity): SeverityRank {
  return SEVERITY_RANK[severity];
}

export function getSeverityLabel(severity: FindingSeverity): string {
  return SEVERITY_LABEL[severity];
}

export function getSeverityExplanation(severity: FindingSeverity): string {
  return SEVERITY_EXPLANATION[severity];
}

export function compareSeverity(
  left: FindingSeverity,
  right: FindingSeverity,
): number {
  return getSeverityRank(right) - getSeverityRank(left);
}

export function isSeverityAtLeast(
  severity: FindingSeverity,
  threshold: SeverityThreshold,
): boolean {
  if (threshold === "none") {
    return false;
  }

  return getSeverityRank(severity) >= getSeverityRank(threshold);
}

export function shouldFailOnSeverity(
  severity: FindingSeverity,
  threshold: SeverityThreshold = DEFAULT_FAIL_THRESHOLD,
): boolean {
  return isSeverityAtLeast(severity, threshold);
}

export function buildSeverityDecision(
  severityInput: unknown,
  failThreshold: SeverityThreshold = DEFAULT_FAIL_THRESHOLD,
): SeverityDecision {
  const severity = normalizeFindingSeverity(severityInput);

  return {
    severity,
    rank: getSeverityRank(severity),
    blocksCi: shouldFailOnSeverity(severity, failThreshold),
    label: getSeverityLabel(severity),
    explanation: getSeverityExplanation(severity),
  };
}

export function countFindingsBySeverity(findings: Finding[]): SeverityCounts {
  const counts: SeverityCounts = {
    critical: 0,
    warning: 0,
    info: 0,
    total: findings.length,
  };

  for (const finding of findings) {
    const severity = normalizeFindingSeverity(finding.severity);
    counts[severity] += 1;
  }

  return counts;
}

export function getHighestSeverity(
  findings: Finding[],
): FindingSeverity | undefined {
  if (findings.length === 0) {
    return undefined;
  }

  return findings
    .map((finding) => normalizeFindingSeverity(finding.severity))
    .sort(compareSeverity)[0];
}

export function hasCriticalFindings(findings: Finding[]): boolean {
  return findings.some(
    (finding) => normalizeFindingSeverity(finding.severity) === CRITICAL_TEXT,
  );
}

export function hasWarningFindings(findings: Finding[]): boolean {
  return findings.some(
    (finding) => normalizeFindingSeverity(finding.severity) === "warning",
  );
}

export function hasOnlyInfoFindings(findings: Finding[]): boolean {
  return (
    findings.length > 0 &&
    findings.every(
      (finding) => normalizeFindingSeverity(finding.severity) === "info",
    )
  );
}

export function filterFindingsBySeverity(
  findings: Finding[],
  severity: FindingSeverity,
): Finding[] {
  return findings.filter(
    (finding) => normalizeFindingSeverity(finding.severity) === severity,
  );
}

export function filterFindingsAtOrAboveSeverity(
  findings: Finding[],
  threshold: SeverityThreshold,
): Finding[] {
  return findings.filter((finding) =>
    isSeverityAtLeast(normalizeFindingSeverity(finding.severity), threshold),
  );
}

export function sortFindingsBySeverity(findings: Finding[]): Finding[] {
  return [...findings].sort((left, right) => {
    const severityComparison = compareSeverity(
      normalizeFindingSeverity(left.severity),
      normalizeFindingSeverity(right.severity),
    );

    if (severityComparison !== 0) {
      return severityComparison;
    }

    return left.filePath.localeCompare(right.filePath);
  });
}

export function severityToScorePenalty(severity: FindingSeverity): number {
  switch (severity) {
    case CRITICAL_TEXT:
      return 10;

    case "warning":
      return 4;

    case "info":
      return 1;

    default:
      return assertNeverSeverity(severity);
  }
}

export function severityToTerminalIcon(severity: FindingSeverity): string {
  switch (severity) {
    case CRITICAL_TEXT:
      return "✖";

    case "warning":
      return "▲";

    case "info":
      return "•";

    default:
      return assertNeverSeverity(severity);
  }
}

export function severityToJsonValue(severity: FindingSeverity): FindingSeverity {
  return severity;
}

export function parseSeverityThreshold(value: unknown): SeverityThreshold {
  if (typeof value !== "string") {
    return DEFAULT_FAIL_THRESHOLD;
  }

  const normalized = value.trim().toLowerCase();

  if (normalized === "none" || normalized === "off" || normalized === "never") {
    return "none";
  }

  return normalizeFindingSeverity(normalized);
}

function assertNeverSeverity(value: never): never {
  throw new Error(`Unsupported finding severity: ${String(value)}`);
}