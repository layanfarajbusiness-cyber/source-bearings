import type { DetectionResult } from "@procli/audit/types/pattern";
import type { Finding as QualityFinding } from "@procli/quality/findings/finding.types";
import type {
  NormalizedConfidence,
  NormalizedFinding,
  NormalizedSeverity,
  ProcliScanType,
} from "./types";

const CRITICAL_TEXT = "critical";
const THRESHOLD_16 = 16;
const THRESHOLD_31 = 31;

export function normalizeAuditFindings(
  findings: DetectionResult[],
): NormalizedFinding[] {
  return findings.map((finding) => ({
    id: [
      finding.patternId,
      finding.file,
      finding.line,
      stableTextHash(finding.title),
    ].join(":"),
    title: finding.title,
    severity: normalizeAuditSeverity(finding.severity),
    category: finding.patternName,
    scanType: "security",
    filePath: finding.file,
    lineStart: positiveNumber(finding.line),
    evidence: cleanText(finding.note),
    explanation: cleanText(finding.whatIsWrong) || finding.title,
    recommendedFix: cleanText(finding.whatToDo) || "Review and fix this security finding.",
    confidence: normalizeAuditConfidence(finding.confidence),
    ruleId: finding.patternId,
  }));
}

export function normalizeQualityFindings(
  findings: QualityFinding[],
): NormalizedFinding[] {
  return findings.map((finding) => ({
    id: finding.id,
    title: finding.title,
    severity: normalizeQualitySeverity(finding.severity),
    category: String(finding.category),
    scanType: "quality",
    filePath: cleanText(finding.filePath),
    lineStart: positiveNumber(finding.startLine),
    lineEnd: positiveNumber(finding.endLine),
    evidence: firstQualityEvidence(finding.evidence),
    explanation: cleanText(finding.problem) || cleanText(finding.whyItMatters) || finding.title,
    recommendedFix: cleanText(finding.recommendation) || "Review and fix this quality finding.",
    confidence: normalizeQualityConfidence(finding.confidence),
    ruleId: finding.ruleId,
  }));
}

export function countNormalizedSeverities(findings: NormalizedFinding[]): {
  criticalCount: number;
  highCount: number;
  mediumCount: number;
  lowCount: number;
  infoCount: number;
} {
  return {
    criticalCount: findings.filter((finding) => finding.severity === CRITICAL_TEXT).length,
    highCount: findings.filter((finding) => finding.severity === "high").length,
    mediumCount: findings.filter((finding) => finding.severity === "medium").length,
    lowCount: findings.filter((finding) => finding.severity === "low").length,
    infoCount: findings.filter((finding) => finding.severity === "info").length,
  };
}

function normalizeAuditSeverity(value: string): NormalizedSeverity {
  if (value === CRITICAL_TEXT || value === "high" || value === "info") return value;
  if (value === "warning") return "medium";
  return "info";
}

function normalizeQualitySeverity(value: string): NormalizedSeverity {
  if (value === CRITICAL_TEXT) return CRITICAL_TEXT;
  if (value === "warning") return "medium";
  return "info";
}

function normalizeAuditConfidence(value: string): NormalizedConfidence | undefined {
  if (value === "high" || value === "medium" || value === "low") return value;
  return undefined;
}

function normalizeQualityConfidence(value: string): NormalizedConfidence | undefined {
  if (value === "confirmed") return "high";
  if (value === "likely") return "medium";
  if (value === "possible") return "low";
  return undefined;
}

function firstQualityEvidence(evidence: QualityFinding["evidence"]): string | undefined {
  for (const item of evidence) {
    if (typeof item === "string") {
      const text = cleanText(item);
      if (text) return text;
      continue;
    }

    const record = item as Record<string, unknown>;
    const text = cleanText(record.message) ||
      cleanText(record.description) ||
      cleanText(record.reason) ||
      cleanText(record.snippet) ||
      cleanText(record.text);

    if (text) return text;
  }

  return undefined;
}

function positiveNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : undefined;
}

function cleanText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : undefined;
}

function stableTextHash(value: string): string {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * THRESHOLD_31 + value.charCodeAt(index)) >>> 0;
  }
  return hash.toString(THRESHOLD_16);
}
