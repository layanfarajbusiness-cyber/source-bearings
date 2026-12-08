import type { Finding } from "../findings/finding.types";
import {
  effortForSeverity,
  impactForSeverity,
  nonEmpty,
  normalizeEffort,
  normalizeImpact,
  normalizePath,
  normalizeSeverity,
  safeNumber,
  severityRank,
  stableId,
  unique,
} from "./recommendation-normalization-helpers";
const THRESHOLD_14 = 14;
const THRESHOLD_18 = 18;
const THRESHOLD_20 = 20;
const THRESHOLD_28 = 28;
const THRESHOLD_30 = 30;
const THRESHOLD_32 = 32;
const THRESHOLD_35 = 35;
const THRESHOLD_36 = 36;
const THRESHOLD_38 = 38;
const THRESHOLD_42 = 42;
const THRESHOLD_50 = 50;
const THRESHOLD_150 = 150;
const THRESHOLD_180 = 180;
const THRESHOLD_300 = 300;
const THRESHOLD_650 = 650;

const BUILD_RECOMMENDATIONS_900_THRESHOLD = 900;
const CRITICAL_TEXT = "critical";

type Severity = "critical" | "warning" | "info";
type Effort = "low" | "medium" | "high";
type Impact = "low" | "medium" | "high";

export type QualityRecommendation = {
  id: string;
  title: string;
  message: string;
  reason: string;
  category: string;
  severity: Severity;
  priority: number;
  effort: Effort;
  impact: Impact;
  filePaths: string[];
  ruleId: string;
  ruleIds: string[];
  findingFingerprints: string[];
  relatedFindingIds: string[];
  actions: string[];
};

export type RecommendationSummary = {
  totalRecommendations: number;
  criticalRecommendations: number;
  warningRecommendations: number;
  infoRecommendations: number;
  highImpactRecommendations: number;
  lowEffortRecommendations: number;
  byCategory: Record<string, number>;
  topPriority: number;
};

export type BuildRecommendationsInput = {
  findings?: Finding[];
  groupedFindings?: Array<{
    id?: string;
    category?: string;
    severity?: Severity;
    title?: string;
    message?: string;
    recommendation?: string;
    relatedFindingIds?: string[];
  }>;
  score?: {
    score?: number;
    overallScore?: number;
    subscores?: Record<string, number> | Array<{ category?: string; score?: number }>;
  };
  maxRecommendations?: number;
};

export type BuildRecommendationsResult = {
  recommendations: QualityRecommendation[];
  summary: RecommendationSummary;
  hasRecommendations: boolean;
};

export function buildRecommendations(
  input: BuildRecommendationsInput = {},
): BuildRecommendationsResult {
  const findings = Array.isArray(input.findings) ? input.findings : [];
  const groupedFindings = Array.isArray(input.groupedFindings)
    ? input.groupedFindings
    : [];

  const fromFindings = buildRecommendationsFromFindings(findings);
  const fromRootCauses = buildRootCauseRecommendationsFromFindings(findings);
  const fromTypeScriptStrictness = buildTypeScriptStrictnessRecommendationsFromFindings(findings);

  const rankingContext = createRecommendationRankingContext({
    findings,
    groupedFindings,
  });

  const fromGroups = groupedFindings
    .filter((group) => (group.relatedFindingIds?.length ?? 0) >= 3)
    .map((group, index) =>
      createRecommendation({
        id: stableId(`group:${group.id ?? index}`),
        title: group.title ?? "Address repeated quality issue",
        message:
          group.recommendation ??
          group.message ??
          "Several related findings point to the same underlying quality problem.",
        category: group.category ?? "general",
        severity: group.severity ?? "warning",
        priority: getGroupedRecommendationPriority(group, index, rankingContext),
        effort: "medium",
        impact: "high",
        filePaths: [],
        ruleId: "grouped",
        ruleIds: ["grouped"],
        findingFingerprints: [],
        relatedFindingIds: group.relatedFindingIds ?? [],
        actions: [
          group.recommendation ??
            "Fix the shared root cause instead of treating each finding separately.",
        ],
      }),
    );

  const recommendations = sortRecommendations(
    calibrateRecommendationPriorities(dedupeRecommendations([
      ...fromTypeScriptStrictness,
      ...fromRootCauses,
      ...fromFindings,
      ...fromGroups,
    ]), rankingContext),
  ).slice(0, Math.max(0, input.maxRecommendations ?? THRESHOLD_20));

  return {
    recommendations,
    summary: createRecommendationSummary(recommendations),
    hasRecommendations: recommendations.length > 0,
  };
}

type FindingCompat = Finding & {
  message?: string;
  fingerprint?: string;
  line?: number;
  column?: number;
};

function asFindingCompat(finding: Finding): FindingCompat {
  return finding as FindingCompat;
}



function buildTypeScriptStrictnessRecommendationsFromFindings(
  findings: Finding[] = [],
): QualityRecommendation[] {
  const strictnessRuleIds = new Set(["E-006", "G-001", "E-007", "E-008"]);
  const items = findings.filter((finding) => strictnessRuleIds.has(finding.ruleId));

  if (items.length < 2) {
    return [];
  }

  const ruleIds = unique(items.map((finding) => finding.ruleId).filter(Boolean));
  const filePaths = unique(
    items
      .map((finding) => normalizePath(finding.filePath))
      .filter(Boolean),
  );

  return [
    createRecommendation({
      id: stableId(`root-cause:typescript-strictness:${ruleIds.join(":")}`),
      title: "Enable strict TypeScript settings",
      message:
        "Several findings point to the same root issue: TypeScript strictness is disabled or incomplete. Fix the tsconfig once instead of treating strict, noImplicitAny, and strictNullChecks as separate actions.",
      reason:
        `This groups ${items.length} related TypeScript strictness finding(s) across ${ruleIds.join(", ")}. It is more actionable to fix the shared tsconfig boundary once than to show separate recommendations for each strictness symptom.`,
      category: "typescript",
      severity: highestSeverity(items),
      priority: getSeniorRecommendationPriority(items) + 1_750,
      effort: "medium",
      impact: "high",
      filePaths,
      ruleId: items[0]?.ruleId || "typescript-strictness",
      ruleIds,
      findingFingerprints: unique(
        items
          .map((finding) => asFindingCompat(finding).fingerprint || finding.id)
          .filter(Boolean)
          .map(String),
      ),
      relatedFindingIds: unique(items.map((finding) => finding.id).filter(Boolean)),
      actions: [
        "Enable strict: true in the primary tsconfig.",
        "Avoid disabling noImplicitAny and strictNullChecks unless there is a documented migration reason.",
        "If migration is needed, enable strictness incrementally and track remaining unsafe files deliberately.",
      ],
    }),
  ];
}

function buildRootCauseRecommendationsFromFindings(
  findings: Finding[] = [],
): QualityRecommendation[] {
  const rootCauseGroups = new Map<string, Finding[]>();

  for (const finding of findings) {
    const key = getRootCauseGroupKey(finding);

    if (!key) {
      continue;
    }

    rootCauseGroups.set(key, [...(rootCauseGroups.get(key) ?? []), finding]);
  }

  return [...rootCauseGroups.entries()]
    .filter(([, items]) => unique(items.map((item) => item.ruleId)).length >= 2)
    .map(([key, items]) => {
      const first = chooseRootCauseLeadFinding(items);
      const ruleIds = unique(items.map((finding) => finding.ruleId).filter(Boolean));
      const filePaths = unique(
        items
          .flatMap((finding) => [
            normalizePath(finding.filePath),
            ...(finding.relatedFiles ?? []).map(normalizePath),
          ])
          .filter(Boolean),
      );

      const featureName = getRootCauseDisplayName(key);

      return createRecommendation({
        id: stableId(`root-cause:${key}:${ruleIds.join(":")}`),
        title: `Fix the ${featureName} root quality boundary`,
        message:
          `Several related findings point to the same ${featureName} boundary problem. Fix the shared boundary/contract once instead of treating each symptom separately.`,
        reason:
          `This groups ${items.length} related finding(s) across ${ruleIds.join(", ")}. This is first because the fastest improvement is to fix the shared feature/API/data contract boundary before treating each symptom separately.`,
        category: "crossFile",
        severity: highestSeverity(items),
        priority: getSeniorRecommendationPriority(items) + 1_500,
        effort: effortForRecommendation(items),
        impact: "high",
        filePaths,
        ruleId: first.ruleId || "root-cause",
        ruleIds,
        findingFingerprints: unique(
          items
            .map((finding) => asFindingCompat(finding).fingerprint || finding.id)
            .filter(Boolean)
            .map(String),
        ),
        relatedFindingIds: unique(items.map((finding) => finding.id).filter(Boolean)),
        actions: [
          `Split client-safe code, server-only code, API access, and shared DTO/contracts inside the ${featureName} area.`,
          "Move shared contracts into one module and import them from API, service, and UI files.",
          "Fix the boundary first, then re-run procli quality to clear the dependent symptoms.",
        ],
      });
    });
}

function getRootCauseGroupKey(finding: Finding): string | undefined {
  const text = findingToPriorityText(finding).toLowerCase();

  if (!/cross-file|client-server|server-only|barrel|api-contract|data-contract|type-shape|internal api|api-caller|boundary|architecture/.test(text)) {
    return undefined;
  }

  const paths = [
    finding.filePath,
    ...(finding.relatedFiles ?? []),
  ]
    .map((item) => normalizePath(item))
    .filter(Boolean);

  for (const path of paths) {
    const featureMatch = /src\/features\/([^/]+)\//.exec(path);
    if (featureMatch?.[1]) return `feature:${featureMatch[1]}`;

    const appApiMatch = /src\/app\/api\/([^/]+)\//.exec(path);
    if (appApiMatch?.[1]) return `feature:${appApiMatch[1]}`;

    const pagesApiMatch = /src\/pages\/api\/([^/]+)(?:\/|\.|$)/.exec(path);
    if (pagesApiMatch?.[1]) return `feature:${pagesApiMatch[1]}`;
  }

  return undefined;
}

function getRootCauseDisplayName(key: string): string {
  const [, value = "project"] = key.split(":");
  return value.replace(/[-_]+/g, " ");
}

function chooseRootCauseLeadFinding(findings: Finding[]): Finding {
  return [...findings].sort((left, right) => {
    return getSeniorRecommendationPriority([right]) - getSeniorRecommendationPriority([left]);
  })[0]!;
}

function highestSeverity(findings: Finding[]): Severity {
  if (findings.some((finding) => normalizeSeverity(finding.severity) === CRITICAL_TEXT)) {
    return CRITICAL_TEXT;
  }

  if (findings.some((finding) => normalizeSeverity(finding.severity) === "warning")) {
    return "warning";
  }

  return "info";
}

export function buildRecommendationsFromFindings(
  findings: Finding[] = [],
): QualityRecommendation[] {
  const groups = new Map<string, Finding[]>();

  for (const finding of findings) {
    const key = `${finding.ruleId || "rule"}:${finding.category || "general"}:${
      finding.recommendation ||
        finding.title ||
        asFindingCompat(finding).message ||
        "recommendation"
    }`;
    groups.set(key, [...(groups.get(key) ?? []), finding]);
  }

  return [...groups.values()].map((items) => {
    const first = items[0]!;
    const filePaths = unique(
      items.map((finding) => normalizePath(finding.filePath)).filter(Boolean),
    );

    return createRecommendation({
      id: stableId(
        `${first.ruleId}:${first.category}:${asFindingCompat(first).fingerprint ?? first.id ?? first.title}`,
      ),
      title: createRecommendationTitle(first),
      message:
        first.recommendation ||
        asFindingCompat(first).message ||
        "Review and address this quality finding.",
      category: String(first.category || "general").trim() || "general",
      severity: normalizeSeverity(first.severity),
      priority: getSeniorRecommendationPriority(items),
      effort: effortForRecommendation(items),
      impact: impactForRecommendation(items),
      filePaths,
      ruleId: String(first.ruleId || "unknown"),
      ruleIds: unique(items.map((finding) => finding.ruleId).filter(Boolean)),
      findingFingerprints: unique(
        items
          .map((finding) => asFindingCompat(finding).fingerprint || finding.id)
          .filter(Boolean)
          .map(String),
      ),
      relatedFindingIds: unique(items.map((finding) => finding.id).filter(Boolean)),
      actions: [
        first.recommendation ||
          "Review the affected code and apply the recommended fix.",
      ],
    });
  });
}

export function createRecommendation(
  input: Partial<QualityRecommendation> = {},
): QualityRecommendation {
  return normalizeRecommendation({
    id: input.id ?? stableId(`${input.category ?? "general"}:${input.title ?? ""}`),
    title: input.title ?? "Review quality finding",
    message: input.message ?? "Review this recommendation.",
    reason: (input as Partial<QualityRecommendation> & { reason?: string }).reason,
    category: input.category ?? "general",
    severity: input.severity ?? "warning",
    priority: input.priority ?? 0,
    effort: input.effort ?? "medium",
    impact: input.impact ?? "medium",
    filePaths: input.filePaths ?? [],
    ruleId: (input as Partial<QualityRecommendation> & { ruleId?: string }).ruleId ?? "unknown",
    ruleIds: input.ruleIds ?? [],
    findingFingerprints:
      (input as Partial<QualityRecommendation> & { findingFingerprints?: string[] })
        .findingFingerprints ?? [],
    relatedFindingIds: input.relatedFindingIds ?? [],
    actions: input.actions ?? [],
  });
}

export function normalizeRecommendation(
  input: Partial<QualityRecommendation> = {},
): QualityRecommendation {
  const severity = normalizeSeverity(input.severity);

  return {
    id: nonEmpty(input.id, stableId(`${input.category ?? "general"}:${input.title ?? ""}`)),
    title: nonEmpty(input.title, "Review quality finding"),
    message: nonEmpty(
      input.message,
      "Review the related finding and improve the affected code.",
    ),
    reason: nonEmpty(
      (input as Partial<QualityRecommendation> & { reason?: string }).reason ?? input.message,
      "Review the related finding and improve the affected code.",
    ),
    category: nonEmpty(input.category, "general"),
    severity,
    priority: Math.max(0, safeNumber(input.priority, 0)),
    effort: normalizeEffort(input.effort ?? effortForSeverity(severity)),
    impact: normalizeImpact(input.impact ?? impactForSeverity(severity)),
    filePaths: unique(
      (input.filePaths ?? [])
        .map((item) => normalizePath(item).trim())
        .filter(Boolean),
    ),
    ruleId: nonEmpty((input as Partial<QualityRecommendation> & { ruleId?: string }).ruleId, "unknown"),
    ruleIds: unique((input.ruleIds ?? []).map(String).filter(Boolean)),
    findingFingerprints: unique(
      (
        (input as Partial<QualityRecommendation> & {
          findingFingerprints?: string[];
        }).findingFingerprints ?? []
      )
        .map((item) => String(item).trim())
        .filter(Boolean),
    ),
    relatedFindingIds: unique(
      (input.relatedFindingIds ?? []).map(String).filter(Boolean),
    ),
    actions: unique((input.actions ?? []).map((item) => item.trim()).filter(Boolean)),
  };
}

export function createRecommendationSummary(
  recommendations: QualityRecommendation[] = [],
): RecommendationSummary {
  const normalized = recommendations.map(normalizeRecommendation);
  const byCategory: Record<string, number> = {};

  for (const item of normalized) {
    byCategory[item.category] = (byCategory[item.category] ?? 0) + 1;
  }

  return {
    totalRecommendations: normalized.length,
    criticalRecommendations: normalized.filter((item) => item.severity === CRITICAL_TEXT).length,
    warningRecommendations: normalized.filter((item) => item.severity === "warning").length,
    infoRecommendations: normalized.filter((item) => item.severity === "info").length,
    highImpactRecommendations: normalized.filter((item) => item.impact === "high").length,
    lowEffortRecommendations: normalized.filter((item) => item.effort === "low").length,
    byCategory,
    topPriority:
      normalized.length === 0
        ? 0
        : normalized.reduce(
            (highest, item) => Math.max(highest, item.priority),
            1,
          ),
  };
}

export function dedupeRecommendations(
  recommendations: QualityRecommendation[] = [],
): QualityRecommendation[] {
  const byId = new Map<string, QualityRecommendation>();

  for (const recommendation of recommendations.map(normalizeRecommendation)) {
    const existing = byId.get(recommendation.id);
    if (!existing) {
      byId.set(recommendation.id, recommendation);
      continue;
    }

    byId.set(recommendation.id, {
      ...existing,
      priority: Math.max(existing.priority, recommendation.priority),
      filePaths: unique([...existing.filePaths, ...recommendation.filePaths]),
      ruleId: existing.ruleId || recommendation.ruleId || "unknown",
      ruleIds: unique([...existing.ruleIds, ...recommendation.ruleIds]),
      findingFingerprints: unique([
        ...existing.findingFingerprints,
        ...recommendation.findingFingerprints,
      ]),
      relatedFindingIds: unique([
        ...existing.relatedFindingIds,
        ...recommendation.relatedFindingIds,
      ]),
      actions: unique([...existing.actions, ...recommendation.actions]),
    });
  }

  return [...byId.values()];
}

export function sortRecommendations(
  recommendations: QualityRecommendation[] = [],
): QualityRecommendation[] {
  return [...recommendations.map(normalizeRecommendation)].sort((left, right) => {
    const priority = right.priority - left.priority;
    if (priority !== 0) return priority;

    const severity =
      severityRank(right.severity) - severityRank(left.severity);
    if (severity !== 0) return severity;

    return left.id.localeCompare(right.id);
  });
}

type RecommendationRankingContext = {
  hasStrongEngineeringSignal: boolean;
};

function createRecommendationRankingContext(input: {
  findings: Finding[];
  groupedFindings: BuildRecommendationsInput["groupedFindings"];
}): RecommendationRankingContext {
  const strongFromFindings = input.findings.some((finding) =>
    isStrongEngineeringSignalText(findingToPriorityText(finding)),
  );

  const strongFromGroups = (input.groupedFindings ?? []).some((group) =>
    isStrongEngineeringSignalText(groupToPriorityText(group)),
  );

  return {
    hasStrongEngineeringSignal: strongFromFindings || strongFromGroups,
  };
}

function calibrateRecommendationPriorities(
  recommendations: QualityRecommendation[],
  context: RecommendationRankingContext,
): QualityRecommendation[] {
  return recommendations.map((recommendation) => {
    const text = recommendationToPriorityText(recommendation);
    const engineeringBoost = isStrongEngineeringSignalText(text) ? BUILD_RECOMMENDATIONS_900_THRESHOLD : 0;
    const hygienePenalty =
      context.hasStrongEngineeringSignal && isLowValueHygieneText(text)
        ? getContextualHygienePriorityPenalty(text)
        : 0;

    if (engineeringBoost === 0 && hygienePenalty === 0) {
      return recommendation;
    }

    return {
      ...recommendation,
      priority: Math.max(0, recommendation.priority + engineeringBoost - hygienePenalty),
    };
  });
}

function getGroupedRecommendationPriority(
  group: NonNullable<BuildRecommendationsInput["groupedFindings"]>[number],
  index: number,
  context: RecommendationRankingContext,
): number {
  const severity = normalizeSeverity(group.severity);
  const base =
    severity === CRITICAL_TEXT ? 10_000 : severity === "warning" ? 5_000 : 1_000;
  const text = groupToPriorityText(group);
  const engineeringBoost = isStrongEngineeringSignalText(text) ? 1_050 : 0;
  const hygienePenalty =
    context.hasStrongEngineeringSignal && isLowValueHygieneText(text)
      ? getContextualHygienePriorityPenalty(text)
      : 0;
  const repeatedEvidenceBoost = Math.min(
    THRESHOLD_650,
    Math.max(0, (group.relatedFindingIds?.length ?? 0) - 1) * THRESHOLD_35,
  );

  return Math.max(
    0,
    base + engineeringBoost + repeatedEvidenceBoost - hygienePenalty - index,
  );
}

export function groupRecommendationsByCategory(
  recommendations: QualityRecommendation[] = [],
): Record<string, QualityRecommendation[]> {
  return recommendations.map(normalizeRecommendation).reduce(
    (groups, item) => {
      groups[item.category] = [...(groups[item.category] ?? []), item];
      return groups;
    },
    {} as Record<string, QualityRecommendation[]>,
  );
}


function getSeniorRecommendationPriority(findings: Finding[]): number {
  const first = findings[0];
  if (!first) return 0;

  const base = getRecommendationPriority(first);
  const joined = findings.map(findingToPriorityText).join(" ").toLowerCase();

  const ruleBoost = getRootCauseRuleBoost(first.ruleId);
  const relationshipBoost = Math.min(
    THRESHOLD_30,
    Math.max(0, unique(findings.flatMap((finding) => finding.relatedFiles ?? [])).length) * 8,
  );
  const groupedFindingBoost = Math.min(THRESHOLD_20, Math.max(0, findings.length - 1) * 4);
  const dataContractBoost =
    /api-contract|data-contract|type-shape|response shape|dto|schema|contract/.test(joined)
      ? THRESHOLD_32
      : 0;
  const architectureBoost =
    /cross-file|client-server|server-only|barrel|boundary|architecture|monorepo|package-boundary|direct internal api/.test(joined)
      ? THRESHOLD_28
      : 0;
  const apiRuntimeBoost =
    /\/api\/|route\.ts|route\.tsx|internal api|fetch\(|runtime-safety/.test(joined)
      ? THRESHOLD_18
      : 0;
  const engineeringSignalBoost = getEngineeringSignalBoost(first.ruleId, joined);
  const lowValueHygienePenalty = getLowValueHygienePenalty(first.ruleId, joined);
  const repeatedCosmeticUiPenalty =
    /^M\d+/.test(String(first.ruleId ?? "")) &&
    /ui|component is too large|oversized|marketingblock/.test(joined)
      ? Math.min(4_500, 1_000 + Math.max(0, findings.length - 1) * THRESHOLD_180)
      : 0;

  return Math.max(
    0,
    base +
      ruleBoost +
      relationshipBoost +
      groupedFindingBoost +
      dataContractBoost +
      architectureBoost +
      apiRuntimeBoost -
      lowValueHygienePenalty +
      engineeringSignalBoost -
      repeatedCosmeticUiPenalty,
  );
}

function getEngineeringSignalBoost(ruleId: unknown, text: string): number {
  const normalizedRuleId = String(ruleId ?? "").trim();

  if (
    [
      "T-001",
      "T-010",
      "D-006",
      "D-007",
      "D-012",
      "D-014",
      "D-015",
      "E-001",
      "E-004",
      "M-001",
      "X-004",
    ].includes(normalizedRuleId)
  ) {
    return THRESHOLD_650;
  }

  if (isStrongEngineeringSignalText(text)) {
    return THRESHOLD_650;
  }

  return 0;
}

function getLowValueHygienePenalty(ruleId: unknown, text: string): number {
  const normalizedRuleId = String(ruleId ?? "").trim();

  if (isLowValueHygieneText(text)) {
    return BUILD_RECOMMENDATIONS_900_THRESHOLD;
  }

  if (/^(A|K|S)-/.test(normalizedRuleId) && /readme|gitignore|license|script|package/.test(text)) {
    return BUILD_RECOMMENDATIONS_900_THRESHOLD;
  }

  return 0;
}

function isStrongEngineeringSignalText(input: unknown): boolean {
  const text = String(input ?? "").toLowerCase();

  return /raw input|validation boundary|schema validation|api response|type boundary|explicit any|missing test coverage|missing api route test|route test|error path|source file is too large|large source file|risky source|orphaned|list rendering|missing key|accessibility risk|typescript strict|noimplicitany|strictnullchecks|strict mode/.test(text);
}

function isLowValueHygieneText(input: unknown): boolean {
  const text = String(input ?? "").toLowerCase();

  return /missing.*readme|root readme|missing.*gitignore|root\.gitignore|root \.gitignore|missing.*license|missing important project scripts|missing a test script|missing build script|missing start script|package name missing/.test(text);
}

function getContextualHygienePriorityPenalty(input: unknown): number {
  const text = String(input ?? "").toLowerCase();

  if (/missing important project scripts|missing a test script|missing build script|missing start script/.test(text)) {
    return 3_700;
  }

  return 4_400;
}

function getRootCauseRuleBoost(ruleId: unknown): number {
  switch (String(ruleId ?? "").trim()) {
    case "X-006":
      return 4_400;
    case "X-010":
      return THRESHOLD_42;
    case "X-011":
      return THRESHOLD_38;
    case "X-012":
      return 3_900;
    case "X-003":
      return THRESHOLD_36;
    case "X-004":
      return THRESHOLD_14;
    default:
      return 0;
  }
}

function effortForRecommendation(findings: Finding[]): Effort {
  const joined = findings.map(findingToPriorityText).join(" ").toLowerCase();

  if (/monorepo|package-boundary|circular|client-server|server-only|barrel/.test(joined)) {
    return "medium";
  }

  return effortForSeverity(normalizeSeverity(findings[0]?.severity));
}

function impactForRecommendation(findings: Finding[]): Impact {
  const first = findings[0];
  const joined = findings.map(findingToPriorityText).join(" ").toLowerCase();

  if (
    getRootCauseRuleBoost(first?.ruleId) >= THRESHOLD_36 ||
    /api-contract|data-contract|type-shape|client-server|server-only|barrel|architecture|monorepo|package-boundary|internal api|runtime-safety/.test(joined) ||
    unique(findings.flatMap((finding) => finding.relatedFiles ?? [])).length >= 2
  ) {
    return "high";
  }

  return impactForSeverity(normalizeSeverity(first?.severity));
}

function findingToPriorityText(finding: Finding): string {
  return [
    finding.ruleId,
    finding.ruleName,
    finding.category,
    finding.severity,
    finding.confidence,
    finding.filePath,
    finding.title,
    asFindingCompat(finding).message,
    finding.problem,
    finding.recommendation,
    ...(finding.evidence ?? []),
    ...(finding.relatedFiles ?? []),
    ...(finding.tags ?? []),
    ...(finding.impactAreas ?? []),
  ]
    .filter(Boolean)
    .join(" ");
}

function groupToPriorityText(
  group: NonNullable<BuildRecommendationsInput["groupedFindings"]>[number],
): string {
  return [
    group.id,
    group.category,
    group.severity,
    group.title,
    group.message,
    group.recommendation,
    ...(group.relatedFindingIds ?? []),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

function recommendationToPriorityText(recommendation: QualityRecommendation): string {
  return [
    recommendation.ruleId,
    ...recommendation.ruleIds,
    recommendation.category,
    recommendation.severity,
    recommendation.title,
    recommendation.message,
    recommendation.reason,
    ...recommendation.filePaths,
    ...recommendation.actions,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

export function getRecommendationPriority(finding: Finding): number {
  const severity = normalizeSeverity(finding.severity);
  const base =
    severity === CRITICAL_TEXT ? 10_000 : severity === "warning" ? 5_000 : 1_000;

  const confidence =
    finding.confidence === "confirmed"
      ? THRESHOLD_300
      : finding.confidence === "likely"
        ? THRESHOLD_150
        : THRESHOLD_50;

  return base + confidence;
}

function createRecommendationTitle(finding: Finding): string {
  const title = String(finding.title || finding.ruleName || "").trim();
  if (title) return title;

  const category = String(finding.category || "quality");
  return `Improve ${category} quality`;
}

