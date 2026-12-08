import type { DetectionResult } from "../types/pattern";

export type AuditFindingGroup = {
  file: string;
  totalFindings: number;
  launchBlockingCount: number;
  highestSeverity: DetectionResult["severity"];
  highestConfidence: DetectionResult["confidence"];
  patternIds: string[];
  lines: number[];
  primaryFinding: Pick<
    DetectionResult,
    | "patternId"
    | "patternName"
    | "severity"
    | "confidence"
    | "title"
    | "line"
    | "whatIsWrong"
    | "whatToDo"
  >;
  summary: string;
};

const SEVERITY_SCORE: Record<DetectionResult["severity"], number> = {
  critical: 4,
  high: 3,
  warning: 2,
  info: 1,
};

const CONFIDENCE_SCORE: Record<DetectionResult["confidence"], number> = {
  high: 3,
  medium: 2,
  low: 1,
};

export function groupAuditFindings(
  findings: DetectionResult[],
): AuditFindingGroup[] {
  const byFile = new Map<string, DetectionResult[]>();

  for (const finding of findings) {
    const existing = byFile.get(finding.file) ?? [];
    existing.push(finding);
    byFile.set(finding.file, existing);
  }

  return [...byFile.entries()]
    .map(([file, fileFindings]) => buildGroup(file, fileFindings))
    .sort(compareGroups);
}

function buildGroup(
  file: string,
  findings: DetectionResult[],
): AuditFindingGroup {
  const sorted = [...findings].sort(compareFindings);
  const primary = sorted[0];

  if (!primary) {
    throw new Error(
      `Cannot build audit finding group for empty file group: ${file}`,
    );
  }

  const patternIds = uniqueSorted(findings.map((finding) => finding.patternId));
  const lines = uniqueSortedNumbers(findings.map((finding) => finding.line));

  return {
    file,
    totalFindings: findings.length,
    launchBlockingCount: findings.filter((finding) => finding.launchBlocking)
      .length,
    highestSeverity: primary.severity,
    highestConfidence: primary.confidence,
    patternIds,
    lines,
    primaryFinding: {
      patternId: primary.patternId,
      patternName: primary.patternName,
      severity: primary.severity,
      confidence: primary.confidence,
      title: primary.title,
      line: primary.line,
      whatIsWrong: primary.whatIsWrong,
      whatToDo: primary.whatToDo,
    },
    summary: buildSummary(file, findings, patternIds),
  };
}

function buildSummary(
  file: string,
  findings: DetectionResult[],
  patternIds: string[],
): string {
  const blockingCount = findings.filter(
    (finding) => finding.launchBlocking,
  ).length;
  const riskWord = findings.length === 1 ? "risk" : "risks";

  return `${file} has ${findings.length} ${riskWord} across ${patternIds.join(", ")}. ${blockingCount} launch-blocking.`;
}

function compareGroups(a: AuditFindingGroup, b: AuditFindingGroup): number {
  return (
    SEVERITY_SCORE[b.highestSeverity] - SEVERITY_SCORE[a.highestSeverity] ||
    b.launchBlockingCount - a.launchBlockingCount ||
    b.totalFindings - a.totalFindings ||
    a.file.localeCompare(b.file)
  );
}

function compareFindings(a: DetectionResult, b: DetectionResult): number {
  return (
    SEVERITY_SCORE[b.severity] - SEVERITY_SCORE[a.severity] ||
    CONFIDENCE_SCORE[b.confidence] - CONFIDENCE_SCORE[a.confidence] ||
    Number(b.launchBlocking) - Number(a.launchBlocking) ||
    a.file.localeCompare(b.file) ||
    a.line - b.line ||
    a.patternId.localeCompare(b.patternId)
  );
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values)].sort();
}

function uniqueSortedNumbers(values: number[]): number[] {
  return [...new Set(values)].sort((a, b) => a - b);
}
