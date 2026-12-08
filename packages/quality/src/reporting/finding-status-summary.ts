import type {
  Finding,
  FindingConfidence,
  FindingSeverity,
  GroupedFinding,
} from "../findings/finding.types";
const CRITICAL_TEXT = "critical";

const CONFIRMED_TEXT = "confirmed";

export type QualityFindingStatus = "confirmed" | "likely" | "review";

export type QualityFindingStatusCounts = Record<QualityFindingStatus, number>;

export type QualityFindingStatusRuleSummary = {
  ruleId: string;
  title: string;
  category?: string;
  severity: FindingSeverity;
  count: number;
  affectedFiles: number;
};

export type QualityFindingStatusSummary = QualityFindingStatusCounts & {
  total: number;
  actionable: number;
  shadow: number;
  bySeverity: Record<FindingSeverity, QualityFindingStatusCounts>;
  reviewQueue: {
    total: number;
    shownRules: number;
    hiddenRules: number;
    ruleIds: string[];
    rules: QualityFindingStatusRuleSummary[];
  };
};

export const QUALITY_REVIEW_QUEUE_RULE_IDS = [
  "A-005",
  "B-003",
  "B-008",
  "B-015",
  "C-008",
  "D-015",
  "E-013",
  "M-001",
  "P-003",
  "P-005",
  "P-007",
  "P-008",
  "P-901",
  "T-001",
  "T-010",
  "T-011",
  "U-011",
  "U-012",
  "U-013",
  "U-014",
  "U-015",
  "X-004",
  "X-011",
] as const;

const QUALITY_REVIEW_QUEUE_RULE_ID_SET = new Set<string>(
  QUALITY_REVIEW_QUEUE_RULE_IDS,
);

const EMPTY_STATUS_COUNTS: QualityFindingStatusCounts = {
  confirmed: 0,
  likely: 0,
  review: 0,
};

export function isQualityReviewQueueRuleId(value: unknown): boolean {
  return QUALITY_REVIEW_QUEUE_RULE_ID_SET.has(clean(value));
}

export function classifyQualityFindingStatus(
  finding: Partial<Finding> | undefined,
): QualityFindingStatus {
  if (!finding) return "review";

  const severity = clean(finding.severity);
  const confidence = normalizeFindingConfidence(finding.confidence);

  if (finding.visibility === "shadow" || confidence === "possible") {
    return "review";
  }

  if (
    isQualityReviewQueueRuleId(finding.ruleId) &&
    !(severity === CRITICAL_TEXT && confidence === CONFIRMED_TEXT)
  ) {
    return "review";
  }

  if (confidence === CONFIRMED_TEXT) return CONFIRMED_TEXT;
  if (confidence === "likely") return "likely";
  return "review";
}

export function classifyQualityGroupedFindingStatus(
  group: Partial<GroupedFinding> | undefined,
): QualityFindingStatus {
  if (!group) return "review";

  const findings = Array.isArray(group.findings) ? group.findings : [];
  if (findings.length > 0) {
    return strongestQualityFindingStatus(
      findings.map((finding) => classifyQualityFindingStatus(finding)),
    );
  }

  if (isQualityReviewQueueRuleId(inferRuleIdFromGroupedFinding(group))) {
    return "review";
  }

  if (group.severity === CRITICAL_TEXT) return "likely";
  if (group.severity === "warning") return "likely";
  if (group.severity === "info") return "likely";
  return "review";
}

export function summarizeQualityFindingStatuses(input: {
  findings?: Finding[];
  shadowFindings?: Finding[];
  maxReviewRules?: number;
}): QualityFindingStatusSummary {
  const visibleFindings = Array.isArray(input.findings) ? input.findings : [];
  const shadowFindings = Array.isArray(input.shadowFindings)
    ? input.shadowFindings
    : [];
  const maxReviewRules = Math.max(1, Math.floor(input.maxReviewRules ?? 12));
  const allFindings = [
    ...visibleFindings,
    ...shadowFindings.map((finding) => ({
      ...finding,
      visibility: "shadow" as const,
    })),
  ];

  const counts = createStatusCounts();
  const bySeverity: Record<FindingSeverity, QualityFindingStatusCounts> = {
    critical: createStatusCounts(),
    warning: createStatusCounts(),
    info: createStatusCounts(),
  };
  const reviewRules = new Map<string, {
    ruleId: string;
    title: string;
    category?: string;
    severity: FindingSeverity;
    count: number;
    files: Set<string>;
  }>();

  let shadow = 0;

  for (const finding of allFindings) {
    const status = classifyQualityFindingStatus(finding);
    const severity = normalizeSeverity(finding.severity);

    counts[status] += 1;
    bySeverity[severity][status] += 1;

    if (finding.visibility === "shadow") {
      shadow += 1;
    }

    if (status !== "review") {
      continue;
    }

    const ruleId = clean(finding.ruleId) || "unknown";
    const existing = reviewRules.get(ruleId) ?? {
      ruleId,
      title:
        clean(finding.title) ||
        clean(finding.ruleName) ||
        "Review queue finding",
      category: clean(finding.category) || undefined,
      severity,
      count: 0,
      files: new Set<string>(),
    };

    existing.count += 1;
    existing.severity = higherSeverity(existing.severity, severity);

    const filePath = clean(finding.filePath);
    if (filePath) existing.files.add(filePath);

    reviewRules.set(ruleId, existing);
  }

  const reviewRuleSummaries = [...reviewRules.values()]
    .map((rule) => ({
      ruleId: rule.ruleId,
      title: rule.title,
      ...(rule.category ? { category: rule.category } : {}),
      severity: rule.severity,
      count: rule.count,
      affectedFiles: rule.files.size,
    }))
    .sort((left, right) =>
      right.count - left.count ||
      severityRank(right.severity) - severityRank(left.severity) ||
      left.ruleId.localeCompare(right.ruleId),
    );

  const shownRules = reviewRuleSummaries.slice(0, maxReviewRules);

  return {
    ...counts,
    total: counts.confirmed + counts.likely + counts.review,
    actionable: counts.confirmed + counts.likely,
    shadow,
    bySeverity,
    reviewQueue: {
      total: counts.review,
      shownRules: shownRules.length,
      hiddenRules: Math.max(0, reviewRuleSummaries.length - shownRules.length),
      ruleIds: QUALITY_REVIEW_QUEUE_RULE_IDS.slice(),
      rules: shownRules,
    },
  };
}

export function sortGroupedFindingsByQualityStatus(
  groups: GroupedFinding[],
): GroupedFinding[] {
  return [...groups].sort((left, right) => {
    const statusDelta =
      qualityFindingStatusRank(classifyQualityGroupedFindingStatus(right)) -
      qualityFindingStatusRank(classifyQualityGroupedFindingStatus(left));

    if (statusDelta !== 0) return statusDelta;

    const severityDelta =
      severityRank(right.severity) - severityRank(left.severity);

    if (severityDelta !== 0) return severityDelta;

    return (
      Number(right.count ?? 0) - Number(left.count ?? 0) ||
      clean(left.title).localeCompare(clean(right.title))
    );
  });
}

export function qualityFindingStatusRank(status: unknown): number {
  if (status === CONFIRMED_TEXT) return 3;
  if (status === "likely") return 2;
  if (status === "review") return 1;
  return 0;
}

export function strongestQualityFindingStatus(
  statuses: QualityFindingStatus[],
): QualityFindingStatus {
  if (statuses.includes(CONFIRMED_TEXT)) return CONFIRMED_TEXT;
  if (statuses.includes("likely")) return "likely";
  return "review";
}

export function inferRuleIdFromGroupedFinding(
  group: Partial<GroupedFinding> | undefined,
): string {
  if (!group) return "";

  const direct = clean((group as { ruleId?: unknown }).ruleId);
  if (direct) return direct;

  const text = [group.key, group.title].map(clean).join(" ");
  const match = text.match(/\b[A-Z]-\d{3}\b|\bP\d{2}-V2\b/);
  return match?.[0] ?? "";
}

function createStatusCounts(): QualityFindingStatusCounts {
  return { ...EMPTY_STATUS_COUNTS };
}

function normalizeSeverity(value: unknown): FindingSeverity {
  if (value === CRITICAL_TEXT || value === "warning" || value === "info") {
    return value;
  }

  return "info";
}

function normalizeFindingConfidence(
  value: unknown,
): FindingConfidence | "unknown" {
  const confidence = clean(value).toLowerCase();

  if (confidence === CONFIRMED_TEXT || confidence === "high") {
    return CONFIRMED_TEXT;
  }

  if (confidence === "likely" || confidence === "medium") {
    return "likely";
  }

  if (confidence === "possible" || confidence === "low") {
    return "possible";
  }

  return "unknown";
}

function higherSeverity(
  left: FindingSeverity,
  right: FindingSeverity,
): FindingSeverity {
  return severityRank(right) > severityRank(left) ? right : left;
}

function severityRank(value: unknown): number {
  if (value === CRITICAL_TEXT) return 3;
  if (value === "warning") return 2;
  if (value === "info") return 1;
  return 0;
}

function clean(value: unknown): string {
  return String(value ?? "").trim();
}
