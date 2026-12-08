import type {
  Finding,
  FindingConfidence,
  FindingEvidence,
  FindingFilter,
  FindingSeverity,
  FindingSummary,
} from "./finding.types";
import { enrichFindingEvidence } from "./finding-evidence-quality";
import {
  classifyFindingRisk,
  compareFindingRisk,
  countFindingsByImpact,
  countFindingsByPriority,
  fromLegacySeverity,
  toLegacySeverity,
  type FindingRiskClassification,
} from "../classification";
const THRESHOLD_16 = 16;
const THRESHOLD_33 = 33;
const THRESHOLD_5381 = 5381;

const CRITICAL_TEXT = "critical";
const POSSIBLE_TEXT = "possible";

const SEVERITY_ORDER: FindingSeverity[] = [CRITICAL_TEXT, "warning", "info"];
const CONFIDENCE_ORDER: FindingConfidence[] = ["confirmed", "likely", POSSIBLE_TEXT];

const SEVERITY_RANK: Record<FindingSeverity, number> = { critical: 3, warning: 2, info: 1 };

const CONFIDENCE_RANK: Record<FindingConfidence, number> = {
  confirmed: 3,
  likely: 2,
  possible: 1,
};

export type NormalizeFindingsOptions = {
  dedupe?: boolean;
  sort?: boolean;
  filter?: FindingFilter;
  maxFindings?: number;
};

export type NormalizedFindingsResult = {
  findings: Finding[];
  summary: FindingSummary;
  droppedDuplicateCount: number;
  filteredOutCount: number;
};

export function normalizeFindings(
  findings: Finding[],
  options: NormalizeFindingsOptions = {},
): NormalizedFindingsResult {
  const sanitizedFindings = findings
    .map(normalizeFinding)
    .filter((finding): finding is Finding => Boolean(finding));

  const filteredFindings = applyFindingFilter(
    sanitizedFindings,
    options.filter ?? {},
  );

  const dedupeResult =
    options.dedupe === false
      ? {
          findings: filteredFindings,
          droppedDuplicateCount: 0,
        }
      : dedupeFindings(filteredFindings);

  const sortedFindings =
    options.sort === false
      ? dedupeResult.findings
      : sortFindings(dedupeResult.findings);

  const limitedFindings =
    typeof options.maxFindings === "number" && options.maxFindings > 0
      ? sortedFindings.slice(0, options.maxFindings)
      : sortedFindings;

  return {
    findings: limitedFindings,
    summary: summarizeFindings(limitedFindings),
    droppedDuplicateCount: dedupeResult.droppedDuplicateCount,
    filteredOutCount: sanitizedFindings.length - filteredFindings.length,
  };
}

export function normalizeFinding(finding: Finding): Finding | undefined {
  if (!finding || typeof finding !== "object") {
    return undefined;
  }

  const filePath = normalizePath(finding.filePath);

  if (!filePath) {
    return undefined;
  }

  const ruleId = normalizeText(finding.ruleId);
  const ruleName = normalizeText(finding.ruleName);
  const title = normalizeText(finding.title);
  const problem = normalizeText(finding.problem);

  if (!ruleId || !ruleName || !title || !problem) {
    return undefined;
  }

  const confidence = normalizeConfidence(finding.confidence);
  const severity = normalizeSeverity(finding.severity);
  const risk = normalizeFindingRisk(finding, severity, confidence);

  const normalizedFinding = {
    ...finding,
    id: normalizeText(finding.id) || buildFindingId(finding),
    ruleId,
    ruleName,
    category: normalizeText(String(finding.category)) || "unknown",
    severity: toLegacySeverity(risk.impact),
    confidence: risk.confidence,
    maturity: finding.maturity,
    filePath,
    startLine: normalizeOptionalPositiveInteger(finding.startLine),
    endLine: normalizeOptionalPositiveInteger(finding.endLine),
    startColumn: normalizeOptionalPositiveInteger(finding.startColumn),
    endColumn: normalizeOptionalPositiveInteger(finding.endColumn),
    title,
    problem,
    evidence: normalizeEvidence(finding.evidence),
    whyItMatters: normalizeText(finding.whyItMatters),
    recommendation: normalizeText(finding.recommendation),
    impactAreas: uniqueSorted((finding.impactAreas ?? []).map(String).map(normalizeText)),
    relatedFiles: uniqueSorted((finding.relatedFiles ?? []).map(normalizePath)),
    tags: uniqueSorted((finding.tags ?? []).map(normalizeTag)),
    dedupeKey: normalizeText(finding.dedupeKey) || buildDedupeKey(finding),
    evidenceStrength: risk.evidenceStrength,
    risk,
  } as Finding;

  return enrichFindingEvidence(normalizedFinding);
}

export function dedupeFindings(findings: Finding[]): {
  findings: Finding[];
  droppedDuplicateCount: number;
} {
  const byKey = new Map<string, Finding>();
  let droppedDuplicateCount = 0;

  for (const finding of findings) {
    const key = finding.dedupeKey || buildDedupeKey(finding);
    const existing = byKey.get(key);

    if (!existing) {
      byKey.set(key, finding);
      continue;
    }

    droppedDuplicateCount += 1;
    byKey.set(key, chooseStrongerFinding(existing, finding));
  }

  return {
    findings: [...byKey.values()],
    droppedDuplicateCount,
  };
}

export function sortFindings(findings: Finding[]): Finding[] {
  return [...findings].sort((left, right) => {
    const riskDifference = compareFindingRisk(left, right);
    if (riskDifference !== 0) return riskDifference;

    const confidenceDifference =
      CONFIDENCE_RANK[right.confidence] - CONFIDENCE_RANK[left.confidence];

    if (confidenceDifference !== 0) {
      return confidenceDifference;
    }

    const categoryDifference = String(left.category).localeCompare(
      String(right.category),
    );

    if (categoryDifference !== 0) {
      return categoryDifference;
    }

    const ruleDifference = left.ruleId.localeCompare(right.ruleId);

    if (ruleDifference !== 0) {
      return ruleDifference;
    }

    const fileDifference = left.filePath.localeCompare(right.filePath);

    if (fileDifference !== 0) {
      return fileDifference;
    }

    const lineDifference = (left.startLine ?? 0) - (right.startLine ?? 0);

    if (lineDifference !== 0) {
      return lineDifference;
    }

    return left.title.localeCompare(right.title);
  });
}

export function summarizeFindings(findings: Finding[]): FindingSummary {
  const summary: FindingSummary = {
    total: findings.length,
    bySeverity: {
      info: 0,
      warning: 0,
      critical: 0,
    },
    byImpact: countFindingsByImpact(findings),
    byPriority: countFindingsByPriority(findings),
    byConfidence: {
      possible: 0,
      likely: 0,
      confirmed: 0,
    },
    byCategory: {},
    byRuleId: {},
  };

  for (const finding of findings) {
    summary.bySeverity[finding.severity] += 1;
    summary.byConfidence[finding.confidence] += 1;
    incrementRecord(summary.byCategory, String(finding.category));
    incrementRecord(summary.byRuleId, finding.ruleId);
  }

  return summary;
}

export function applyFindingFilter(
  findings: Finding[],
  filter: FindingFilter,
): Finding[] {
  return findings.filter((finding) => {
    if (
      filter.severities?.length &&
      !filter.severities.includes(finding.severity)
    ) {
      return false;
    }

    if (
      filter.confidences?.length &&
      !filter.confidences.includes(finding.confidence)
    ) {
      return false;
    }

    if (
      filter.categories?.length &&
      !filter.categories.includes(String(finding.category))
    ) {
      return false;
    }

    if (filter.ruleIds?.length && !filter.ruleIds.includes(finding.ruleId)) {
      return false;
    }

    if (
      filter.filePaths?.length &&
      !filter.filePaths.map(normalizePath).includes(finding.filePath)
    ) {
      return false;
    }

    if (
      filter.tags?.length &&
      !filter.tags.some((tag) => finding.tags.includes(normalizeTag(tag)))
    ) {
      return false;
    }

    return true;
  });
}

export function getFindingsBySeverity(
  findings: Finding[],
  severity: FindingSeverity,
): Finding[] {
  return findings.filter((finding) => finding.severity === severity);
}

export function getFindingsByRuleId(
  findings: Finding[],
  ruleId: string,
): Finding[] {
  return findings.filter((finding) => finding.ruleId === ruleId);
}

export function getFindingsByFilePath(
  findings: Finding[],
  filePath: string,
): Finding[] {
  const normalizedPath = normalizePath(filePath);

  return findings.filter((finding) => finding.filePath === normalizedPath);
}

export function hasBlockingFindings(findings: Finding[]): boolean {
  return findings.some((finding) => finding.severity === CRITICAL_TEXT);
}

export function getWorstSeverity(findings: Finding[]): FindingSeverity {
  for (const severity of SEVERITY_ORDER) {
    if (findings.some((finding) => finding.severity === severity)) {
      return severity;
    }
  }

  return "info";
}

export function getBestAvailableConfidence(
  findings: Finding[],
): FindingConfidence {
  for (const confidence of CONFIDENCE_ORDER) {
    if (findings.some((finding) => finding.confidence === confidence)) {
      return confidence;
    }
  }

  return POSSIBLE_TEXT;
}

function chooseStrongerFinding(left: Finding, right: Finding): Finding {
  const riskDifference = compareFindingRisk(right, left);

  if (riskDifference < 0) {
    return mergeFindingContext(right, left);
  }

  if (riskDifference > 0) {
    return mergeFindingContext(left, right);
  }

  const confidenceDifference =
    CONFIDENCE_RANK[right.confidence] - CONFIDENCE_RANK[left.confidence];

  if (confidenceDifference > 0) {
    return mergeFindingContext(right, left);
  }

  return mergeFindingContext(left, right);
}

function mergeFindingContext(primary: Finding, secondary: Finding): Finding {
  return {
    ...primary,
    evidence: uniqueEvidence([...primary.evidence, ...secondary.evidence]),
    impactAreas: uniqueSorted([
      ...primary.impactAreas.map(String),
      ...secondary.impactAreas.map(String),
    ]),
    relatedFiles: uniqueSorted([
      ...primary.relatedFiles.map(normalizePath),
      ...secondary.relatedFiles.map(normalizePath),
    ]),
    tags: uniqueSorted([...primary.tags, ...secondary.tags].map(normalizeTag)),
  };
}

function normalizeSeverity(value: FindingSeverity): FindingSeverity {
  if (value === CRITICAL_TEXT || value === "warning" || value === "info") {
    return value;
  }

  return "info";
}

function normalizeConfidence(value: FindingConfidence): FindingConfidence {
  if (value === "confirmed" || value === "likely" || value === POSSIBLE_TEXT) {
    return value;
  }

  return POSSIBLE_TEXT;
}

function normalizeEvidence(evidence: FindingEvidence[] | FindingEvidence | string): FindingEvidence[] {
  const values = Array.isArray(evidence) ? evidence : [evidence];

  const normalized = values
    .map((item): FindingEvidence | undefined => {
      if (typeof item === "string") {
        const text = normalizeText(item);
        return text || undefined;
      }

      if (item && typeof item === "object") {
        return item;
      }

      return undefined;
    })
    .filter((item): item is FindingEvidence => Boolean(item));

  return uniqueEvidence(normalized);
}

function uniqueEvidence(values: FindingEvidence[]): FindingEvidence[] {
  const seen = new Set<string>();
  const output: FindingEvidence[] = [];

  for (const value of values) {
    const key = typeof value === "string" ? value : stableStringify(value);

    if (seen.has(key)) continue;
    seen.add(key);
    output.push(value);
  }

  return output;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }

  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }

  const record = value as Record<string, unknown>;

  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
    .join(",")}}`;
}

function normalizeOptionalPositiveInteger(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return undefined;
  }

  const normalized = Math.floor(value);

  return normalized > 0 ? normalized : undefined;
}

function normalizeText(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }

  return value.replace(/\s+/g, " ").trim();
}

function normalizeTag(value: string): string {
  return normalizeText(value)
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-_]/g, "");
}

function normalizePath(filePath: string): string {
  return normalizeText(filePath).replace(/\\/g, "/").replace(/^\.\//, "");
}

function uniqueSorted<T extends string>(values: T[]): T[] {
  return [...new Set(values.filter(Boolean))].sort((left, right) =>
    left.localeCompare(right),
  );
}

function incrementRecord(record: Record<string, number>, key: string): void {
  const normalizedKey = key || "unknown";
  record[normalizedKey] = (record[normalizedKey] ?? 0) + 1;
}

function buildFindingId(finding: Finding): string {
  return stableHash(
    [
      finding.ruleId,
      finding.filePath,
      finding.startLine ?? "file",
      finding.startColumn ?? "col",
      finding.title,
    ].join(":"),
  );
}

function buildDedupeKey(finding: Finding): string {
  return [
    finding.ruleId,
    normalizePath(finding.filePath),
    finding.startLine ?? "file",
    finding.startColumn ?? "col",
    stableHash([finding.title, finding.problem].join(":")),
  ].join(":");
}

function stableHash(value: string): string {
  let hash = THRESHOLD_5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * THRESHOLD_33) ^ value.charCodeAt(index);
  }

  return (hash >>> 0).toString(THRESHOLD_16).padStart(8, "0");
}

function normalizeFindingRisk(
  finding: Finding,
  severity: FindingSeverity,
  confidence: FindingConfidence,
): FindingRiskClassification {
  if (finding.risk?.version === 2) {
    return classifyFindingRisk({
      impact: finding.risk.impact,
      confidence: finding.risk.confidence,
      evidenceStrength: finding.risk.evidenceStrength,
      scope: finding.risk.scope,
      source: finding.risk.source,
      reasons: finding.risk.reasons,
      legacySeverity: severity,
    });
  }

  return classifyFindingRisk({
    impact: fromLegacySeverity(severity),
    confidence,
    evidenceStrength: finding.evidenceStrength,
    scope: "local",
    source: "external-alias",
    reasons: ["Legacy finding adapted during normalization."],
    legacySeverity: severity,
  });
}
