import type { Finding, GroupedFinding } from "../findings/finding.types";

const CRITICAL_TEXT_2 = "critical";

const CRITICAL_TEXT = CRITICAL_TEXT_2;

export function normalizeGroupedFindings(
  groups: Array<{
    key?: string;
    title?: string;
    severity?: unknown;
    highestSeverity?: unknown;
    count?: number;
    findings?: Finding[];
    relatedFindingIds?: string[];
    exampleFiles?: string[];
  }>,
): GroupedFinding[] {
  return groups.map((group) => {
    const findings = Array.isArray(group.findings) ? group.findings : [];

    const relatedFindingIds =
      Array.isArray(group.relatedFindingIds) && group.relatedFindingIds.length > 0
        ? group.relatedFindingIds.map(String).filter(Boolean)
        : findings.map((finding) => finding.id).filter(Boolean);

    const exampleFiles = [
      ...(Array.isArray(group.exampleFiles) ? group.exampleFiles.map(String) : []),
      ...findings
        .map((finding) => String((finding as { filePath?: unknown }).filePath ?? ""))
        .filter(Boolean),
    ];

    const uniqueExampleFiles = [...new Set(exampleFiles)]
      .map((filePath) => filePath.trim())
      .filter(Boolean)
      .slice(0, 5);

    return {
      key: String(group.key ?? group.title ?? "unknown"),
      title: String(group.title ?? group.key ?? "Unknown quality area"),
      severity: normalizeGroupedFindingSeverity(group.severity ?? group.highestSeverity),
      count: Number(group.count ?? findings.length ?? relatedFindingIds.length ?? 0),
      relatedFindingIds: [...new Set(relatedFindingIds)],
      exampleFiles: uniqueExampleFiles,
      findings,
    };
  });
}

export function countFindingsBySeverity(
  findings: Finding[],
  severity: "critical" | "warning" | "info",
): number {
  return findings.filter((finding) => finding.severity === severity).length;
}

function normalizeGroupedFindingSeverity(value: unknown): "critical" | "warning" | "info" {
  if (value === CRITICAL_TEXT || value === "warning" || value === "info") {
    return value;
  }

  return "info";
}
