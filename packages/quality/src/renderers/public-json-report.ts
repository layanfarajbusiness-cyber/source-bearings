import type { QualityReport } from "../quality-result";
import type { Finding, GroupedFinding } from "../findings/finding.types";
import { adjustPublicAreaScoreForGroups, groupBelongsToPublicScoreArea } from "../scoring/public-score-adjustments";
import {
  classifyQualityFindingStatus,
  classifyQualityGroupedFindingStatus,
  qualityFindingStatusRank,
  summarizeQualityFindingStatuses,
  type QualityFindingStatus,
} from "../reporting/finding-status-summary";

const THRESHOLD_20 = 20;
const THRESHOLD_30 = 30;
const THRESHOLD_100 = 100;
const THRESHOLD_200 = 200;
const THRESHOLD_900 = 900;

type PublicJsonOptions = {
  includeRawFindings?: boolean;
  includeShadowFindings?: boolean;
  maxRecommendations?: number;
  maxHealthAreas?: number;
  maxGroups?: number;
  maxExamplesPerGroup?: number;
  pretty?: boolean;
};

type PublicJsonExample = {
  filePath: string;
  line?: number;
  column?: number;
};

type PublicJsonGroup = {
  key: string;
  title: string;
  severity: string;
  findingStatus: QualityFindingStatus;
  category?: string;
  count: number;
  affectedFiles: number;
  recommendation?: string;
  examples: PublicJsonExample[];
  relatedFindingIds: string[];
};

type PublicJsonHealthArea = {
  key: string;
  score: number;
  totalSignals: number;
  groups: PublicJsonGroup[];
};

function normalizePublicRecommendation(recommendation: unknown): Record<string, unknown> {
  const record = recommendation as Record<string, unknown>;

  const title =
    stringFromUnknown(record.title) ||
    stringFromUnknown(record.message) ||
    stringFromUnknown(record.ruleName) ||
    "Quality improvement recommended";

  const recommendationText =
    stringFromUnknown(record.recommendation) ||
    stringFromUnknown(record.action) ||
    stringFromUnknown(record.description) ||
    stringFromUnknown(record.problem) ||
    `Review and fix: ${title}`;

  const action =
    stringFromUnknown(record.action) ||
    recommendationText ||
    `Review the affected files and address this quality issue: ${title}`;

  const relatedFindingIds = uniqueStrings(record.relatedFindingIds);
  const affectedFiles = uniqueStrings(record.affectedFiles ?? record.files ?? record.exampleFiles);
  const exampleFiles = uniqueStrings(record.exampleFiles ?? record.affectedFiles ?? record.files).slice(0, 3);

  const findingCount =
    numberFromUnknown(record.findingCount) ??
    numberFromUnknown(record.count) ??
    relatedFindingIds.length ??
    affectedFiles.length ??
    1;
  const impact = normalizeImpactLabel(record.impact);

  return {
    title,
    severity: stringFromUnknown(record.severity) || "warning",
    ...(impact ? { impact } : {}),
    priority: numberFromUnknown(record.priority) ?? 0,
    findingCount,
    affectedFiles,
    action,
    whyItMatters: getRecommendationWhyItMatters(record),
    exampleFiles,
    relatedFindingIds,
  };
}

function mergePublicRecommendations(recommendations: unknown[]): Array<Record<string, unknown>> {
  const map = new Map<string, Record<string, unknown>>();

  for (const item of recommendations) {
    const normalized = normalizePublicRecommendation(item);
    const key = normalizeRecommendationMergeKey(normalized);

    const existing = map.get(key);
    if (!existing) {
      map.set(key, normalized);
      continue;
    }

    const existingFindingCount = numberFromUnknown(existing.findingCount) ?? 0;
    const incomingFindingCount = numberFromUnknown(normalized.findingCount) ?? 0;

    existing.findingCount = existingFindingCount + incomingFindingCount;
    existing.priority = Math.max(
      numberFromUnknown(existing.priority) ?? 0,
      numberFromUnknown(normalized.priority) ?? 0,
    );

    existing.affectedFiles = uniqueStrings([
      ...(Array.isArray(existing.affectedFiles) ? existing.affectedFiles : []),
      ...(Array.isArray(normalized.affectedFiles) ? normalized.affectedFiles : []),
    ]);

    existing.exampleFiles = uniqueStrings([
      ...(Array.isArray(existing.exampleFiles) ? existing.exampleFiles : []),
      ...(Array.isArray(normalized.exampleFiles) ? normalized.exampleFiles : []),
    ]).slice(0, 3);

    existing.relatedFindingIds = uniqueStrings([
      ...(Array.isArray(existing.relatedFindingIds) ? existing.relatedFindingIds : []),
      ...(Array.isArray(normalized.relatedFindingIds) ? normalized.relatedFindingIds : []),
    ]);
  }

  return [...map.values()].sort((left, right) => {
    return (
      (numberFromUnknown(right.priority) ?? 0) -
        (numberFromUnknown(left.priority) ?? 0) ||
      (numberFromUnknown(right.findingCount) ?? 0) -
        (numberFromUnknown(left.findingCount) ?? 0) ||
      stringFromUnknown(left.title).localeCompare(stringFromUnknown(right.title))
    );
  });
}

function normalizeRecommendationMergeKey(recommendation: Record<string, unknown>): string {
  return [
    stringFromUnknown(recommendation.title).toLowerCase(),
    stringFromUnknown(recommendation.action).toLowerCase(),
  ]
    .join("::")
    .replace(/\s+/g, " ")
    .trim();
}

function uniqueStrings(value: unknown): string[] {
  const values = Array.isArray(value) ? value : [];
  return [...new Set(values.map(String).map((item) => item.trim()).filter(Boolean))];
}

function stringFromUnknown(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function isBarePriorityOrImpactLabel(value: unknown): boolean {
  return /^(critical|high|medium|low|info|warning|possible|likely|confirmed)$/i.test(
    stringFromUnknown(value),
  );
}

function normalizeImpactLabel(value: unknown): string | undefined {
  const text = stringFromUnknown(value).toLowerCase();

  if (text === "high" || text === "medium" || text === "low") {
    return text;
  }

  return undefined;
}

function explanatoryTextFromUnknown(value: unknown): string {
  const text = stringFromUnknown(value);

  if (text.length === 0 || isBarePriorityOrImpactLabel(text)) {
    return "";
  }

  return text;
}

function getRecommendationWhyItMatters(record: Record<string, unknown>): string {
  return (
    explanatoryTextFromUnknown(record.whyItMatters) ||
    explanatoryTextFromUnknown(record.reason) ||
    explanatoryTextFromUnknown(record.message) ||
    explanatoryTextFromUnknown(record.description) ||
    explanatoryTextFromUnknown(record.problem) ||
    "This issue can increase maintenance cost, confuse future changes, or hide defects."
  );
}

function numberFromUnknown(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) {
    return Number(value);
  }

  return undefined;
}

function getPublicJsonRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function normalizePublicJsonKey(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[—–-]/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function publicJsonKeysMatch(left: unknown, right: unknown): boolean {
  const a = normalizePublicJsonKey(left);
  const b = normalizePublicJsonKey(right);

  if (!a || !b) return false;
  if (a === b) return true;

  return a.includes(b) || b.includes(a);
}

function getPublicJsonTitle(value: unknown): string {
  const record = getPublicJsonRecord(value);

  return (
    stringFromUnknown(record.title) ||
    stringFromUnknown(record.message) ||
    stringFromUnknown(record.ruleName) ||
    stringFromUnknown(record.key) ||
    "Quality improvement recommended"
  );
}

function getPublicJsonAction(value: unknown): string {
  const record = getPublicJsonRecord(value);

  return (
    stringFromUnknown(record.action) ||
    stringFromUnknown(record.recommendation) ||
    stringFromUnknown(record.fix) ||
    stringFromUnknown(record.fixSummary) ||
    stringFromUnknown(record.guidance) ||
    stringFromUnknown(record.description) ||
    stringFromUnknown(record.problem) ||
    ""
  );
}

function isGenericPublicJsonAction(value: unknown): boolean {
  const text = stringFromUnknown(value);
  return text.length === 0 || /^Review and fix:/i.test(text);
}

function getPublicGroupedFindingMetadata(input: {
  report: QualityReport;
  shownGroups: number;
  maxGroups: number;
}): Record<string, unknown> {
  const existing = getPublicJsonRecord(input.report.metadata?.groupedFindings);
  const total =
    numberFromUnknown(existing.total) ??
    numberFromUnknown(existing.totalGroupedFindings) ??
    (Array.isArray(input.report.groupedFindings)
      ? input.report.groupedFindings.length
      : Array.isArray(input.report.groups)
        ? input.report.groups.length
        : input.shownGroups);
  const shown = input.shownGroups;
  const hidden = Math.max(0, total - shown);
  const cap = numberFromUnknown(existing.cap) ?? input.maxGroups;

  return {
    total,
    shown,
    hidden,
    capped: hidden > 0,
    cap,
    totalGroupedFindings: total,
    shownGroupedFindings: shown,
    hiddenGroupedFindings: hidden,
    outputCapped: hidden > 0,
  };
}

function hasPublicJsonRelatedFindingOverlap(
  left: unknown[],
  right: unknown[],
): boolean {
  const leftSet = new Set(left.map(String).filter(Boolean));

  for (const value of right.map(String).filter(Boolean)) {
    if (leftSet.has(value)) return true;
  }

  return false;
}


function collectPublicGroupEvidence(input: {
  group: unknown;
  findings: Finding[];
  maxExamples: number;
}): {
  affectedFiles: number;
  examples: PublicJsonExample[];
} {
  const group = getPublicJsonRecord(input.group);
  const maxExamples = Math.max(1, input.maxExamples);

  const directExamples = collectPublicJsonExamplesFromGroup(group).slice(0, maxExamples);
  const directFiles = collectPublicJsonExampleFiles(group);

  const relatedFindingIds = uniqueStrings(group.relatedFindingIds);
  const relatedIdSet = new Set(relatedFindingIds);

  const relatedFindings = input.findings.filter((finding) => {
    const id = String((finding as Record<string, unknown>).id ?? "").trim();
    if (id && relatedIdSet.has(id)) return true;

    const fingerprint = String(
      (finding as Record<string, unknown>).fingerprint ??
        (finding as Record<string, unknown>).stableId ??
        "",
    ).trim();

    return Boolean(fingerprint && relatedIdSet.has(fingerprint));
  });

  const relatedExamples = relatedFindings
    .map((finding) => publicJsonExampleFromFinding(finding))
    .filter((example): example is PublicJsonExample => example !== undefined);

  const examples = dedupePublicJsonExamples([
    ...directExamples,
    ...relatedExamples,
  ]).slice(0, maxExamples);

  const affectedFileSet = new Set<string>();

  for (const file of directFiles) {
    affectedFileSet.add(file);
  }

  for (const example of examples) {
    affectedFileSet.add(example.filePath);
  }

  for (const finding of relatedFindings) {
    const filePath = stringFromUnknown((finding as Record<string, unknown>).filePath);
    if (filePath) affectedFileSet.add(filePath);
  }

  const existingAffectedFiles =
    numberFromUnknown(group.affectedFiles) ??
    numberFromUnknown(group.affectedFileCount) ??
    numberFromUnknown(group.fileCount) ??
    0;

  return {
    affectedFiles: Math.max(existingAffectedFiles, affectedFileSet.size),
    examples,
  };
}

function collectPublicJsonExamplesFromGroup(group: Record<string, unknown>): PublicJsonExample[] {
  const examples: PublicJsonExample[] = [];

  const rawExamples = Array.isArray(group.examples) ? group.examples : [];
  for (const item of rawExamples) {
    const record = getPublicJsonRecord(item);
    const filePath =
      stringFromUnknown(record.filePath) ||
      stringFromUnknown(record.path) ||
      stringFromUnknown(record.file);

    if (!filePath) continue;

    examples.push({
      filePath,
      line: numberFromUnknown(record.line),
      column: numberFromUnknown(record.column),
    });
  }

  for (const filePath of collectPublicJsonExampleFiles(group)) {
    examples.push({ filePath });
  }

  return dedupePublicJsonExamples(examples);
}

function publicJsonExampleFromFinding(finding: Finding): PublicJsonExample | undefined {
  const record = finding as Record<string, unknown>;
  const filePath = stringFromUnknown(record.filePath);

  if (!filePath) return undefined;

  const location = getPublicJsonRecord(record.location);

  return {
    filePath,
    line:
      numberFromUnknown(location.line) ??
      numberFromUnknown(record.line),
    column:
      numberFromUnknown(location.column) ??
      numberFromUnknown(record.column),
  };
}

function dedupePublicJsonExamples(examples: PublicJsonExample[]): PublicJsonExample[] {
  const seen = new Set<string>();
  const result: PublicJsonExample[] = [];

  for (const example of examples) {
    const filePath = stringFromUnknown(example.filePath);
    if (!filePath) continue;

    const line = numberFromUnknown(example.line);
    const column = numberFromUnknown(example.column);
    const key = `${filePath}:${line ?? ""}:${column ?? ""}`;

    if (seen.has(key)) continue;

    seen.add(key);
    result.push({
      filePath,
      ...(line !== undefined ? { line } : {}),
      ...(column !== undefined ? { column } : {}),
    });
  }

  return result;
}

function collectPublicJsonExampleFiles(value: unknown): string[] {
  const record = getPublicJsonRecord(value);
  const files: string[] = [];

  const pushFile = (candidate: unknown) => {
    const filePath = String(candidate ?? "").trim();
    if (filePath.length > 0) {
      files.push(filePath);
    }
  };

  for (const key of [
    "filePath",
    "path",
    "exampleFile",
  ]) {
    pushFile(record[key]);
  }

  for (const key of [
    "exampleFiles",
    "affectedFiles",
    "files",
    "filePaths",
    "relatedFiles",
  ]) {
    const values = record[key];
    if (Array.isArray(values)) {
      for (const item of values) {
        if (typeof item === "string") {
          pushFile(item);
          continue;
        }

        const itemRecord = getPublicJsonRecord(item);
        pushFile(itemRecord.filePath ?? itemRecord.path);
      }
    }
  }

  const nestedFindings = record.findings;
  if (Array.isArray(nestedFindings)) {
    for (const finding of nestedFindings) {
      const findingRecord = getPublicJsonRecord(finding);
      pushFile(findingRecord.filePath ?? findingRecord.path);
    }
  }

  return [...new Set(files)].slice(0, 5);
}

function getPublicJsonFallbackAction(title: string): string {
  const normalized = normalizePublicJsonKey(title);

  if (normalized.includes("server only") || normalized.includes("server-only") && normalized.includes("barrel")) {
    return "Split server-only exports from client-safe barrels. Do not export server modules from shared indexes used by client components.";
  }

  if (normalized.includes("circular dependency")) {
    return "Break the cycle by extracting shared contracts/utilities into a lower-level module, moving shared types to a neutral file, or reversing the dependency direction.";
  }

  if (normalized.includes("missing test coverage")) {
    return "Add focused behavior tests for the affected production files, starting with the highest-risk modules.";
  }

  if (normalized.includes("explicit any")) {
    return "Replace any with a specific type, unknown plus a type guard, or a named interface/type alias.";
  }

  if (normalized.includes("throwing production code") && normalized.includes("error path")) {
    return "Add tests for the error path so thrown failures are intentional, observable, and safely handled.";
  }

  if (normalized.includes("api/data boundary") || normalized.includes("result contract")) {
    return "Define an explicit result contract, such as a typed success/error union, and handle both outcomes at the call site.";
  }

  if (normalized.includes("non null assertion") || normalized.includes("non-null assertion")) {
    return "Replace non-null assertions with explicit guards, safe defaults, or narrower types before access.";
  }

  if (normalized.includes("component imports api route")) {
    return "Move shared API logic into a service/client module and keep UI components from importing route handlers directly.";
  }

  if (
    normalized.includes("typescript error is suppressed") ||
    normalized.includes("type error is suppressed") ||
    normalized.includes("ts ignore") ||
    normalized.includes("ts-ignore")
  ) {
    return "Remove the suppression or replace it with a typed fix; if suppression is unavoidable, document the reason and owner.";
  }

  if (normalized.includes("placeholder test")) {
    return "Replace placeholder assertions with behavior-focused expectations that would fail if the feature breaks.";
  }

  if (normalized.includes("brittle timing")) {
    return "Replace timing-based waits with deterministic signals, mocks, fake timers, or explicit state assertions.";
  }

  if (normalized.includes("skipped test") || normalized.includes("focused test")) {
    return "Remove committed skip/focus markers or convert them into tracked work before merging.";
  }

  if (normalized.includes("readme")) {
    return "Add a root README that explains setup, scripts, architecture notes, and quality expectations.";
  }

  if (normalized.includes("gitignore")) {
    return "Add or update .gitignore so dependencies, build output, cache files, and local environment artifacts are not committed.";
  }

  return `Fix this root cause in the listed example files: ${title}`;
}



function ensurePublicCompatibilityAliases(payload: Record<string, unknown>): void {
  const summary = payload.summary;

  if (summary && typeof summary === "object" && !Array.isArray(summary)) {
    const record = summary as Record<string, unknown>;

    if (typeof record.score !== "number" && typeof record.overallScore === "number") {
      record.score = record.overallScore;
    }

    if (typeof record.overallScore !== "number" && typeof record.score === "number") {
      record.overallScore = record.score;
    }
  }

  if (!Array.isArray(payload.groupedFindings) && Array.isArray(payload.groups)) {
    payload.groupedFindings = payload.groups;
  }

  if (!Array.isArray(payload.groups) && Array.isArray(payload.groupedFindings)) {
    payload.groups = payload.groupedFindings;
  }

  if (!Array.isArray(payload.topRecommendations) && Array.isArray(payload.recommendations)) {
    payload.topRecommendations = payload.recommendations;
  }

  if (!Array.isArray(payload.recommendations) && Array.isArray(payload.topRecommendations)) {
    payload.recommendations = payload.topRecommendations;
  }
}



function stripStablePublicJsonAliases(payload: Record<string, unknown>): void {
  delete payload.groupedFindings;
  delete payload.recommendations;
}


function isProtectedSkippedPath(path: unknown): boolean {
  const normalized = String(path ?? "").replace(/\\/g, "/");

  return (
    normalized.includes("/node_modules/") ||
    normalized.startsWith("node_modules/") ||
    normalized.includes("/.git/") ||
    normalized.startsWith(".git/") ||
    normalized.includes("/tests/fixtures/") ||
    normalized.startsWith("tests/fixtures/") ||
    normalized.includes("/test/fixtures/") ||
    normalized.startsWith("test/fixtures/") ||
    normalized.includes("/__fixtures__/") ||
    normalized.startsWith("__fixtures__/")
  );
}

function filterPublicSkippedFiles<T extends { path?: unknown; filePath?: unknown }>(
  skippedFiles: T[],
): T[] {
  return skippedFiles.filter((file) => {
    const path = file.path ?? file.filePath;
    return !isProtectedSkippedPath(path);
  });
}



function stripInternalPublicCodes(value: string): string {
  return value
    .replace(/\s*\(([A-Z]-\d{3}|P\d{2}-V2)\)/g, "")
    .replace(/\bP\d{2}-V2\b/g, "security check")
    .replace(/\b[A-Z]-\d{3}\b/g, "")
    .replace(/\s+::\s+/g, "::")
    .replace(/:{2,}/g, "::")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+\./g, ".")
    .trim();
}


function inferPublicGroupCategoryFromKey(value: unknown): string | undefined {
  const text = String(value ?? "").trim();
  const firstPart = text.split("::")[0]?.trim();

  return firstPart || undefined;
}

function inferPublicGroupRecommendation(value: Record<string, unknown>): string | undefined {
  if (typeof value.recommendation === "string" && value.recommendation.trim()) {
    return value.recommendation.trim();
  }

  const explanation = value.publicExplanation;

  if (explanation && typeof explanation === "object") {
    const record = explanation as Record<string, unknown>;

    if (typeof record.recommendedFix === "string" && record.recommendedFix.trim()) {
      return record.recommendedFix.trim();
    }

    if (typeof record.problem === "string" && record.problem.trim()) {
      return record.problem.trim();
    }
  }

  return undefined;
}

function enrichPublicGroupFields(value: Record<string, unknown>): Record<string, unknown> {
  const looksLikeGroup =
    typeof value.title === "string" &&
    (typeof value.count === "number" || Array.isArray(value.examples));

  if (!looksLikeGroup) return value;

  const enriched = { ...value };

  if (typeof enriched.category !== "string" || !enriched.category.trim()) {
    const category = inferPublicGroupCategoryFromKey(enriched.key);
    if (category) enriched.category = category;
  }

  if (typeof enriched.recommendation !== "string" || !enriched.recommendation.trim()) {
    const recommendation = inferPublicGroupRecommendation(enriched);
    if (recommendation) enriched.recommendation = recommendation;
  }

  return enriched;
}


function sanitizePublicJsonPayload(value: unknown): unknown {
  const privateKeys = new Set([
    "ruleId",
    "ruleIds",
    "relatedRuleIds",
    "relatedFindingIds",
    "dedupeKey",
    "fingerprint",
    "stableId",
    "maturity",
    "slowestRules",
  ]);

  if (typeof value === "string") {
    return stripInternalPublicCodes(value);
  }

  if (Array.isArray(value)) {
    return value.map(sanitizePublicJsonPayload);
  }

  if (!value || typeof value !== "object") {
    return value;
  }

  const sanitized: Record<string, unknown> = {};

  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (privateKeys.has(key)) continue;
    sanitized[key] = sanitizePublicJsonPayload(child);
  }

  return enrichPublicGroupFields(sanitized);
}


export function renderPublicJsonReport(
  report: QualityReport,
  options: PublicJsonOptions = {},
): string {
  const includeRawFindings = options.includeRawFindings === true;
  const includeShadowFindings = options.includeShadowFindings === true;
  const maxRecommendations = positiveInteger(options.maxRecommendations, THRESHOLD_20);
  const maxHealthAreas = positiveInteger(options.maxHealthAreas, includeRawFindings ? 8 : 6);
  const maxGroups = positiveInteger(options.maxGroups, includeRawFindings ? THRESHOLD_200 : THRESHOLD_30);
  const maxExamplesPerGroup = positiveInteger(options.maxExamplesPerGroup, includeRawFindings ? 10 : 3);

  const groups = buildPublicGroups(report, {
    maxGroups,
    maxExamplesPerGroup,
  });

  const healthAreas = buildHealthAreas(
    report,
    groups,
  ).slice(0, maxHealthAreas);

  const summaryScore =
    typeof report.summary?.overallScore === "number"
      ? report.summary.overallScore
      : typeof (report.summary as Record<string, unknown>)?.score === "number"
        ? Number((report.summary as Record<string, unknown>).score)
        : undefined;

  const summary = {
    ...report.summary,
  };

  const topRecommendations = enrichPublicJsonRecommendations(
    report.recommendations ?? [],
    report,
  ).slice(0, maxRecommendations);

  const payload: Record<string, unknown> = {
    tool: report.tool,
    version: report.version,
    schemaVersion: report.schemaVersion ?? "1.0.0",
    scannedAt: report.scannedAt,
    project: report.project,
    summary,
    topRecommendations,
    healthAreas,
    groups,
    skippedFiles: filterPublicSkippedFiles(report.skippedFiles ?? []),
    errors: report.errors ?? [],
    warnings: report.warnings ?? [],
    metadata: {
      ...report.metadata,
      rawFindingsIncluded: includeRawFindings,
      shadowFindingsIncluded: includeShadowFindings,
      findingStatus: getPublicFindingStatusSummary(report),
      groupedFindings: getPublicGroupedFindingMetadata({
        report,
        shownGroups: groups.length,
        maxGroups,
      }),
    },
  };

  if (includeRawFindings) {
    payload.rawFindings = Array.isArray(report.findings) ? report.findings : [];
  }

  if (includeShadowFindings) {
    payload.shadowFindings = Array.isArray(report.shadowFindings) ? report.shadowFindings : [];
  }

  ensurePublicCompatibilityAliases(payload);

  if (options.includeRawFindings !== true) {
    stripStablePublicJsonAliases(payload);
  }

  const publicPayload = includeRawFindings ? payload : sanitizePublicJsonPayload(payload);

  return JSON.stringify(publicPayload, null, options.pretty === false ? 0 : 2);
}

function buildPublicJsonEvidenceIndex(
  report: QualityReport,
): Map<string, {
  action: string;
  exampleFiles: string[];
  relatedFindingIds: string[];
  findingCount: number;
}> {
  const index = new Map<string, {
    action: string;
    exampleFiles: string[];
    relatedFindingIds: string[];
    findingCount: number;
  }>();

  const upsert = (
    keyInput: unknown,
    payload: {
      action?: string;
      exampleFiles?: string[];
      relatedFindingIds?: string[];
      findingCount?: number;
    },
  ) => {
    const key = normalizePublicJsonKey(keyInput);
    if (!key) return;

    const existing = index.get(key) ?? {
      action: "",
      exampleFiles: [],
      relatedFindingIds: [],
      findingCount: 0,
    };

    index.set(key, {
      action: existing.action || payload.action || "",
      exampleFiles: [...new Set([
        ...existing.exampleFiles,
        ...(payload.exampleFiles ?? []),
      ])].slice(0, 5),
      relatedFindingIds: [...new Set([
        ...existing.relatedFindingIds,
        ...(payload.relatedFindingIds ?? []),
      ])],
      findingCount: Math.max(
        existing.findingCount,
        payload.findingCount ?? 0,
        payload.relatedFindingIds?.length ?? 0,
      ),
    });
  };

  const groups = Array.isArray(report.groupedFindings) ? report.groupedFindings : [];
  for (const group of groups) {
    const record = getPublicJsonRecord(group);
    const title = getPublicJsonTitle(group);
    const relatedFindingIds = uniqueStrings(record.relatedFindingIds);
    const exampleFiles = collectPublicJsonExampleFiles(group);

    const payload = {
      action: getPublicJsonAction(group),
      exampleFiles,
      relatedFindingIds,
      findingCount:
        numberFromUnknown(record.findingCount) ??
        numberFromUnknown(record.count) ??
        relatedFindingIds.length,
    };

    upsert(title, payload);
    upsert(record.key, payload);
    upsert(record.ruleId, payload);
    // Do not index by category. Categories are too broad and can mix
    // unrelated actions, e.g. README findings inheriting .gitignore actions.
  }

  const rawFindings = Array.isArray(report.findings) ? report.findings : [];
  for (const finding of rawFindings) {
    const record = getPublicJsonRecord(finding);
    const title = getPublicJsonTitle(finding);
    const findingId = stringFromUnknown(record.id);
    const filePath = stringFromUnknown(record.filePath) || stringFromUnknown(record.path);

    const payload = {
      action: getPublicJsonAction(finding),
      exampleFiles: filePath ? [filePath] : [],
      relatedFindingIds: findingId ? [findingId] : [],
      findingCount: 1,
    };

    upsert(title, payload);
    upsert(record.message, payload);
    upsert(record.ruleName, payload);
    upsert(record.ruleId, payload);
    // Do not index by category. Categories are too broad and can mix
    // unrelated actions between different finding titles.
  }

  return index;
}

function collectPublicJsonExampleFilesFromRawFindings(
  recommendation: Record<string, unknown>,
  report: QualityReport,
): string[] {
  const rawFindings = Array.isArray(report.findings) ? report.findings : [];
  const title = normalizePublicJsonKey(recommendation.title);
  const ruleId = normalizePublicJsonKey(recommendation.ruleId);
  const relatedFindingIds = new Set(uniqueStrings(recommendation.relatedFindingIds));

  const examples: string[] = [];

  for (const finding of rawFindings) {
    const record = getPublicJsonRecord(finding);
    const findingId = stringFromUnknown(record.id);
    const findingTitle = normalizePublicJsonKey(
      stringFromUnknown(record.title) ||
      stringFromUnknown(record.message) ||
      stringFromUnknown(record.ruleName),
    );
    const findingRuleId = normalizePublicJsonKey(record.ruleId);
    const filePath =
      stringFromUnknown(record.filePath) ||
      stringFromUnknown(record.path);

    if (!filePath) continue;

    const matchesRelatedId =
      findingId.length > 0 && relatedFindingIds.has(findingId);

    const matchesTitle =
      title.length > 0 &&
      findingTitle.length > 0 &&
      publicJsonKeysMatch(title, findingTitle);

    const matchesRule =
      ruleId.length > 0 &&
      findingRuleId.length > 0 &&
      ruleId === findingRuleId;

    if (matchesRelatedId || matchesTitle || matchesRule) {
      examples.push(filePath);
    }

    if (examples.length >= 5) break;
  }

  return [...new Set(examples)].slice(0, 5);
}

function enrichPublicJsonRecommendations(
  recommendations: unknown[],
  report: QualityReport,
): Array<Record<string, unknown>> {
  const evidenceIndex = buildPublicJsonEvidenceIndex(report);
  const evidenceEntries = [...evidenceIndex.entries()];

  return mergePublicRecommendations(recommendations).map((recommendation) => {
    const record = getPublicJsonRecord(recommendation);
    const title = getPublicJsonTitle(recommendation);

    const candidateKeys = [
      title,
      record.key,
      record.ruleId,
      record.ruleName,
      record.message,
    ]
      .map(normalizePublicJsonKey)
      .filter(Boolean);

    const recommendationRelatedIds = uniqueStrings(record.relatedFindingIds);

    const matchedEvidence = evidenceEntries
      .filter(([key, evidence]) => {
        if (candidateKeys.some((candidate) => publicJsonKeysMatch(candidate, key))) {
          return true;
        }

        return hasPublicJsonRelatedFindingOverlap(
          recommendationRelatedIds,
          evidence.relatedFindingIds,
        );
      })
      .map(([, evidence]) => evidence);

    const originalAction = getPublicJsonAction(recommendation);
    const evidenceAction =
      matchedEvidence.map((item) => item.action).find((item) => !isGenericPublicJsonAction(item)) ?? "";
    const fallbackAction = getPublicJsonFallbackAction(title);

    const action = !isGenericPublicJsonAction(originalAction)
      ? originalAction
      : !isGenericPublicJsonAction(evidenceAction)
        ? evidenceAction
        : fallbackAction;

    const relatedFindingIds = [
      ...recommendationRelatedIds,
      ...matchedEvidence.flatMap((item) => item.relatedFindingIds),
    ];
    const uniqueRelatedFindingIds = [...new Set(relatedFindingIds)];

    const baseRecommendation = {
      ...recommendation,
      action,
      recommendation: action,
      relatedFindingIds: uniqueRelatedFindingIds,
    };

    const exampleFiles = [
      ...collectPublicJsonExampleFiles(recommendation),
      ...matchedEvidence.flatMap((item) => item.exampleFiles),
      ...collectPublicJsonExampleFilesFromRawFindings(
        baseRecommendation as Record<string, unknown>,
        report,
      ),
    ];

    const uniqueExampleFiles = [...new Set(exampleFiles)].slice(0, 5);

    const existingCount =
      numberFromUnknown(record.findingCount) ??
      numberFromUnknown(record.count) ??
      0;

    return {
      ...baseRecommendation,
      findingCount: Math.max(
        existingCount,
        ...matchedEvidence.map((item) => item.findingCount),
        uniqueRelatedFindingIds.length,
        uniqueExampleFiles.length,
        1,
      ),
      exampleFiles: uniqueExampleFiles,
    };
  });
}


function buildPublicGroups(
  report: QualityReport,
  options: {
    maxGroups: number;
    maxExamplesPerGroup: number;
  },
): PublicJsonGroup[] {
  const rawFindings = Array.isArray(report.findings) ? report.findings : [];
  const groupedFindings = Array.isArray(report.groupedFindings) ? report.groupedFindings : [];

  if (groupedFindings.length > 0) {
    return sortPublicGroupsByRepairPriority(groupedFindings
      .map((group) => downgradePublicTypeTestGroup(groupToPublicGroup(group, rawFindings, options.maxExamplesPerGroup))))
      .slice(0, options.maxGroups);
  }

  return sortPublicGroupsByRepairPriority(rawFindings
    .map((finding) => downgradePublicTypeTestGroup(findingToPublicGroup(finding, options.maxExamplesPerGroup))))
    .slice(0, options.maxGroups);
}

function sortPublicGroupsByRepairPriority(groups: PublicJsonGroup[]): PublicJsonGroup[] {
  const context = {
    hasStrongEngineeringSignal: groups.some((group) =>
      isStrongEngineeringPublicGroup(group),
    ),
  };

  return [...groups].sort((left, right) => {
    const statusDelta =
      qualityFindingStatusRank(right.findingStatus) -
      qualityFindingStatusRank(left.findingStatus);

    if (statusDelta !== 0) return statusDelta;

    return (
      publicGroupPriority(right, context) - publicGroupPriority(left, context) ||
      right.count - left.count ||
      left.title.localeCompare(right.title)
    );
  });
}

function publicGroupPriority(
  group: PublicJsonGroup,
  context: {
    hasStrongEngineeringSignal: boolean;
  },
): number {
  const severity = group.severity === "critical" ? 10_000 : group.severity === "warning" ? 5_000 : 1_000;
  const status = qualityFindingStatusRank(group.findingStatus) * 100_000;
  const text = `${group.key} ${group.title} ${group.category ?? ""}`.toLowerCase();
  const engineeringBoost = isStrongEngineeringPublicGroup(group) ? THRESHOLD_900 : 0;
  const hygienePenalty =
    context.hasStrongEngineeringSignal && isLowValueHygienePublicGroup(group)
      ? getPublicGroupHygienePenalty(text)
      : 0;

  return status + severity + engineeringBoost - hygienePenalty;
}

function isStrongEngineeringPublicGroup(group: PublicJsonGroup): boolean {
  const text = `${group.key} ${group.title} ${group.category ?? ""}`.toLowerCase();

  return /raw input|validation boundary|schema validation|api response|type boundary|explicit any|missing test coverage|missing api route test|route test|source file is too large|large source file|risky source|orphaned|error path|list rendering|missing key|accessibility risk|typescript strict|noimplicitany|strictnullchecks|strict mode/.test(text);
}

function isLowValueHygienePublicGroup(group: PublicJsonGroup): boolean {
  const text = `${group.key} ${group.title} ${group.category ?? ""}`.toLowerCase();

  return /missing.*readme|root readme|missing.*gitignore|root\.gitignore|root \.gitignore|missing.*license|missing important project scripts|missing a test script|missing build script|missing start script|package name/.test(text);
}

function getPublicGroupHygienePenalty(text: string): number {
  if (/missing important project scripts|missing a test script|missing build script|missing start script/.test(text)) {
    return 3_700;
  }

  return 4_400;
}

function groupToPublicGroup(
  group: GroupedFinding,
  rawFindings: Finding[],
  maxExamples: number,
): PublicJsonGroup {
  const relatedFindingIds = Array.isArray(group.relatedFindingIds)
    ? group.relatedFindingIds.map(String).filter(Boolean)
    : [];

  const relatedIdSet = new Set(relatedFindingIds);

  const relatedFindings = relatedFindingIds.length > 0
    ? rawFindings.filter((finding) => {
        const findingRecord = finding as Record<string, unknown>;
        const id = String(findingRecord.id ?? "").trim();
        const fingerprint = String(
          findingRecord.fingerprint ?? findingRecord.stableId ?? "",
        ).trim();

        return Boolean(
          (id && relatedIdSet.has(id)) ||
            (fingerprint && relatedIdSet.has(fingerprint)),
        );
      })
    : [];

  const groupFindings = Array.isArray(group.findings) ? group.findings : [];
  const fallbackFindings = relatedFindings.length > 0
    ? relatedFindings
    : groupFindings.length > 0
      ? groupFindings
      : rawFindings;
  const evidence = collectPublicGroupEvidence({
    group,
    findings: rawFindings,
    maxExamples,
  });

  const firstFinding = relatedFindings[0] ?? fallbackFindings[0];

  return withOptionalPublicExplanation({
    key: String(group.key ?? group.title ?? "group"),
    title: String(group.title ?? firstFinding?.title ?? group.key ?? "Grouped quality issue"),
    severity: String(group.severity ?? firstFinding?.severity ?? "info"),
    findingStatus:
      relatedFindings.length > 0
        ? strongestPublicGroupStatus(relatedFindings)
        : classifyQualityGroupedFindingStatus(group),
    category: firstFinding?.category ? String(firstFinding.category) : undefined,
    count: Math.max(
      Number(group.count ?? 0),
      relatedFindingIds.length,
      relatedFindings.length,
    ),
    affectedFiles: evidence.affectedFiles,
    recommendation: firstFinding?.recommendation,
    examples: evidence.examples,
    relatedFindingIds,
  }, group);
}


function findingToPublicGroup(
  finding: Finding,
  maxExamples: number,
): PublicJsonGroup {
  return {
    key: String(finding.dedupeKey || finding.id || finding.ruleId || finding.title),
    title: String(finding.title || finding.ruleName || "Quality issue"),
    severity: String(finding.severity ?? "info"),
    findingStatus: classifyQualityFindingStatus(finding),
    category: String(finding.category ?? "unknown"),
    count: 1,
    affectedFiles: finding.filePath ? 1 : 0,
    recommendation: finding.recommendation,
    examples: collectExamples([finding], maxExamples),
    relatedFindingIds: finding.id ? [String(finding.id)] : [],
  };
}


function isPublicTypeTestOnlyGroup(group: PublicJsonGroup): boolean {
  const examples = Array.isArray(group.examples) ? group.examples : [];

  if (examples.length === 0) return false;

  return examples.every((example) => isPublicTypeTestPath(example.filePath));
}

function isPublicTypeTestPath(value: unknown): boolean {
  const filePath = String(value ?? "").replace(/\\/g, "/");

  return (
    /(^|\/)test-d\//i.test(filePath) ||
    /(^|\/)(type-tests?|__type-tests__)\//i.test(filePath) ||
    /\.d\.ts$/i.test(filePath)
  );
}

function downgradePublicTypeTestGroup(group: PublicJsonGroup): PublicJsonGroup {
  if (!isPublicTypeTestOnlyGroup(group)) {
    return group;
  }

  const title = String(group.title ?? "");

  if (
    /explicit any weakens typescript safety/i.test(title) ||
    /typescript error is suppressed/i.test(title) ||
    /ts-ignore/i.test(title) ||
    /non-null assertion/i.test(title) ||
    /public function is missing explicit types/i.test(title)
  ) {
    return {
      ...group,
      severity: "info",
      findingStatus: "review",
      recommendation:
        group.recommendation ??
        "Review this as type-test/declaration-file signal. Do not treat it as production implementation debt unless it appears outside type-test files.",
    };
  }

  return group;
}

function strongestPublicGroupStatus(findings: Finding[]): QualityFindingStatus {
  if (findings.some((finding) => classifyQualityFindingStatus(finding) === "confirmed")) {
    return "confirmed";
  }

  if (findings.some((finding) => classifyQualityFindingStatus(finding) === "likely")) {
    return "likely";
  }

  return "review";
}


function buildHealthAreas(
  report: QualityReport,
  groups: PublicJsonGroup[],
): PublicJsonHealthArea[] {
  const subscores = report.summary.subscores;
  const areaKeys = Object.keys(subscores) as Array<keyof typeof subscores>;

  return areaKeys
    .map((key) => {
      const areaGroups = groups.filter((group) => groupBelongsToPublicScoreArea(group, key));

      const baseScore = typeof subscores[key] === "number" ? subscores[key] : THRESHOLD_100;
      const score = adjustPublicAreaScoreForGroups(baseScore, areaGroups);

      return {
        key,
        score,
        totalSignals: areaGroups.reduce((sum, group) => sum + group.count, 0),
        groups: areaGroups.slice(0, 5),
      };
    })
    .filter((area) => area.totalSignals > 0 || area.score < THRESHOLD_100)
    .sort((left, right) => left.score - right.score || right.totalSignals - left.totalSignals);
}

function collectExamples(
  findings: Finding[],
  maxExamples: number,
): PublicJsonExample[] {
  const examples = new Map<string, PublicJsonExample>();

  for (const item of findings.slice(0, maxExamples)) {
    const filePath = String(item.filePath ?? "").trim();
    if (!filePath) continue;

    const findingRecord = item as Record<string, unknown>;
    const line = Number(findingRecord.line ?? findingRecord.startLine ?? 0);
    const column = Number(findingRecord.column ?? findingRecord.startColumn ?? 0);
    const key = `${filePath}:${line}:${column}`;

    if (!examples.has(key)) {
      examples.set(key, {
        filePath,
        ...(line > 0 ? { line } : {}),
        ...(column > 0 ? { column } : {}),
      });
    }

    if (examples.size >= maxExamples) break;
  }

  return [...examples.values()];
}

function countAffectedFiles(findings: Finding[]): number {
  return new Set(
    findings
      .map((finding) => String(finding.filePath ?? "").trim())
      .filter(Boolean),
  ).size;
}

function getPublicFindingStatusSummary(report: QualityReport): unknown {
  const existing = (report.metadata as Record<string, unknown> | undefined)?.findingStatus;
  if (existing && typeof existing === "object") {
    return existing;
  }

  const findings = collectFindingsForPublicStatusSummary(report);
  const shadowFindings = Array.isArray(report.shadowFindings) ? report.shadowFindings : [];

  return summarizeQualityFindingStatuses({
    findings,
    shadowFindings,
  });
}

function collectFindingsForPublicStatusSummary(report: QualityReport): Finding[] {
  if (Array.isArray(report.findings) && report.findings.length > 0) {
    return report.findings;
  }

  const findingsById = new Map<string, Finding>();
  const groups = Array.isArray(report.groupedFindings) ? report.groupedFindings : [];

  for (const group of groups) {
    const findings = Array.isArray(group.findings) ? group.findings : [];

    for (const finding of findings) {
      const key = String(finding.id || finding.dedupeKey || `${finding.ruleId}:${finding.filePath}:${finding.startLine ?? ""}`);
      if (!findingsById.has(key)) {
        findingsById.set(key, finding);
      }
    }
  }

  return [...findingsById.values()];
}

function positiveInteger(value: unknown, fallback: number): number {
  const numberValue = Number(value);

  if (!Number.isFinite(numberValue) || numberValue <= 0) {
    return fallback;
  }

  return Math.floor(numberValue);
}



function publicExplanationFromRecord(record: Record<string, unknown>): unknown {
  const value = record.publicExplanation;

  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }

  return value;
}

function withOptionalPublicExplanation<T extends Record<string, unknown>>(
  output: T,
  source: Record<string, unknown>,
): T {
  const publicExplanation = publicExplanationFromRecord(source);

  if (publicExplanation === undefined) {
    return output;
  }

  return {
    ...output,
    publicExplanation,
  };
}


function buildPublicFindings(
  findings: unknown[],
  options: { maxFindings?: number } = {},
): Array<Record<string, unknown>> {
  const maxFindings = Math.max(0, Number(options.maxFindings ?? THRESHOLD_30));

  return findings
    .slice(0, maxFindings)
    .map((finding) => {
      const item = finding as Record<string, unknown>;

      return {
        ruleId: item.ruleId,
        ruleName: item.ruleName,
        category: item.category,
        severity: item.severity,
        confidence: item.confidence,
        risk: item.risk,
        filePath: item.filePath,
        line: item.line ?? item.startLine,
        column: item.column ?? item.startColumn,
        title: item.title,
        recommendation: item.recommendation,
      };
    })
    .filter((finding) => typeof finding.ruleId === "string");
}

