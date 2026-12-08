import type {
  Finding,
  FindingCategory,
  FindingEvidence,
  FindingConfidence,
  FindingEvidenceStrength,
  FindingImpactArea,
  FindingMaturity,
  FindingSeverity,
} from "./finding.types";
import {
  assertFindingImpact,
  classifyExternalSeverityAlias,
  classifyFindingRisk,
  fromLegacySeverity,
  toLegacySeverity,
  type FindingImpact,
  type FindingRiskClassification,
  type FindingRiskSource,
  type FindingScope,
} from "../classification";
import {
  createFindingFingerprint,
  normalizeFingerprintPath,
} from "./finding-fingerprint";

const CONFIRMED_TEXT = "confirmed";
const CRITICAL_TEXT = "critical";
const POSSIBLE_TEXT = "possible";

export type CreateFindingInput = Partial<Finding> & {
  message?: unknown;
  line?: unknown;
  column?: unknown;
  fingerprint?: unknown;
  createdAt?: unknown;
  evidence?: unknown;
  impact?: unknown;
  scope?: unknown;
  riskSource?: FindingRiskSource;
  riskReasons?: unknown;
};

export type CreateFindingOptions = {
  requireEvidence?: boolean;
};

type CompatFinding = Finding & {
  line: number;
  column: number;
  message: string;
  fingerprint: string;
  createdAt: string;
};

export function createFinding(
  input: CreateFindingInput,
  options: CreateFindingOptions = {},
): CompatFinding {
  const normalized = normalizeCreateFindingInput(input);

  const fingerprint =
    normalizeText(input.fingerprint) ||
    createFindingFingerprint({
      ruleId: normalized.ruleId,
      filePath: normalized.filePath,
      line: normalized.line,
      column: normalized.column,
      message: normalized.message,
    });

  const risk = resolveFindingRisk(input, normalized);

  const finding = {
    id:
      normalizeText(input.id) ||
      createFindingId({
        ruleId: normalized.ruleId,
        filePath: normalized.filePath,
        line: normalized.line,
        column: normalized.column,
        message: normalized.message,
        fingerprint,
      }),
    ruleId: normalized.ruleId,
    ruleName: normalized.ruleName,
    category: normalized.category,
    severity: toLegacySeverity(risk.impact),
    confidence: risk.confidence,
    maturity: normalized.maturity,
    filePath: normalized.filePath,
    startLine: normalized.line,
    startColumn: normalized.column,
    line: normalized.line,
    column: normalized.column,
    title: normalized.title,
    problem: normalized.message,
    message: normalized.message,
    evidence: normalized.evidence,
    whyItMatters: normalized.whyItMatters,
    recommendation: normalized.recommendation,
    impactAreas: normalized.impactAreas,
    relatedFiles: normalized.relatedFiles,
    tags: normalized.tags,
    dedupeKey: "",
    visibility: input.visibility,
    detectionScore: input.detectionScore,
    evidenceStrength: risk.evidenceStrength,
    risk,
    fingerprint,
    createdAt: normalizeText(input.createdAt) || new Date().toISOString(),
  } as CompatFinding;

  if (options.requireEvidence && finding.evidence.length === 0) {
    throw new Error(
      `Finding ${finding.ruleId} in ${finding.filePath} must include evidence.`,
    );
  }

  finding.dedupeKey = `${finding.ruleId}:${finding.filePath}:${finding.line}:${finding.column}`;

  return finding;
}

export function createFileFinding(input: CreateFindingInput): CompatFinding {
  return createFinding(input);
}

export function createLineFinding(input: CreateFindingInput): CompatFinding {
  return createFinding(input);
}

export function createRuleFindingFactory(
  input: CreateFindingInput,
): (overrides?: CreateFindingInput) => CompatFinding {
  return (overrides: CreateFindingInput = {}) =>
    createFinding({ ...input, ...overrides });
}

export function createFindings(inputs: CreateFindingInput[]): CompatFinding[] {
  return inputs.map((input) => createFinding(input));
}

export function createFindingFromIssue(raw: Record<string, unknown>): Finding {
  const input: Record<string, unknown> =
    raw.issue && typeof raw.issue === "object" && !Array.isArray(raw.issue)
      ? { ...raw, ...(raw.issue as Record<string, unknown>) }
      : raw;

  const get = (key: string): unknown => input[key];

  const text = (value: unknown, fallback = ""): string => {
    return typeof value === "string" && value.trim()
      ? value.trim()
      : fallback;
  };

  const rawSeverity = text(
    get("severity") ?? get("level") ?? get("priority") ?? get("impact") ?? get("type"),
  ).toLowerCase();

  const alias = classifyExternalSeverityAlias(rawSeverity);

  const rawConfidence = text(
    get("confidence") ?? get("certainty") ?? get("likelihood"),
  ).toLowerCase();

  const confidence: FindingConfidence =
    alias.warnings.length > 0
      ? alias.confidence
      :
    rawConfidence === CONFIRMED_TEXT ||
    rawConfidence === "high" ||
    rawConfidence === "certain"
      ? CONFIRMED_TEXT
      : rawConfidence === "likely" || rawConfidence === "medium"
        ? "likely"
        : POSSIBLE_TEXT;

  const message =
    text(get("message")) ||
    text(get("problem")) ||
    text(get("description")) ||
    text(get("title")) ||
    "Issue detected.";

  const finding = createFinding({
    ruleId: text(get("ruleId"), "UNKNOWN"),
    ruleName: text(get("ruleName"), text(get("ruleId"), "UNKNOWN")),
    category: text(get("category"), "general"),
    severity: toLegacySeverity(alias.impact),
    impact: alias.impact,
    scope: alias.scope,
    riskSource: alias.source,
    riskReasons: alias.reasons,
    confidence,
    maturity: text(get("maturity"), "heuristic") as FindingMaturity,
    filePath: text(
      get("filePath") ?? get("path") ?? get("file") ?? get("filename"),
      "unknown",
    ),
    line: get("line") ?? get("startLine"),
    column: get("column") ?? get("startColumn"),
    message,
    title: text(get("title"), createFindingTitle({ message })),
    evidence: get("evidence") as CreateFindingInput["evidence"],
    recommendation: get("recommendation") as CreateFindingInput["recommendation"],
    whyItMatters: get("whyItMatters") as CreateFindingInput["whyItMatters"],
    impactAreas: Array.isArray(get("impactAreas"))
      ? (get("impactAreas") as string[])
      : [],
    relatedFiles: Array.isArray(get("relatedFiles"))
      ? (get("relatedFiles") as string[])
      : [],
    tags: Array.isArray(get("tags")) ? (get("tags") as string[]) : [],
    visibility: alias.visibility,
    evidenceStrength: alias.evidenceStrength,
  });

  const risk = finding.risk ?? classifyFindingRisk({
    impact: alias.impact,
    confidence,
    evidenceStrength: alias.evidenceStrength,
    scope: alias.scope,
    source: alias.source,
    reasons: alias.reasons,
  });

  return {
    ...finding,
    risk,
    severity: toLegacySeverity(risk.impact),
    confidence: risk.confidence,
  };
}

export function createFindingId(finding: {
  ruleId?: unknown;
  filePath?: unknown;
  line?: unknown;
  column?: unknown;
  startLine?: unknown;
  startColumn?: unknown;
  message?: unknown;
  problem?: unknown;
  fingerprint?: unknown;
}): string {
  const ruleId = normalizeText(finding.ruleId) || "unknown";
  const filePath = normalizeFingerprintPath(finding.filePath);
  const line = normalizePositiveInteger(finding.line ?? finding.startLine);
  const column = normalizePositiveInteger(finding.column ?? finding.startColumn);
  const fingerprint =
    normalizeText(finding.fingerprint) ||
    createFindingFingerprint({
      ruleId,
      filePath,
      line,
      column,
      message: normalizeText(finding.message ?? finding.problem),
    });

  return `${ruleId}:${filePath}:${line}:${column}:${fingerprint}`;
}

export function createFindingTitle(input: { title?: unknown; message?: unknown; problem?: unknown }): string {
  const value =
    normalizeText(input.title) ||
    normalizeText(input.message) ||
    normalizeText(input.problem) ||
    "Quality finding";

  return value.length > 120 ? `${value.slice(0, 117)}...` : value;
}

export function createFindingRecommendation(value: unknown): string | undefined {
  const normalized = normalizeText(value);
  return normalized || undefined;
}

export function createFindingLocation(input: {
  filePath?: unknown;
  line?: unknown;
  column?: unknown;
  startLine?: unknown;
  startColumn?: unknown;
}): { filePath: string; line: number; column: number } {
  return {
    filePath: normalizeFingerprintPath(input.filePath),
    line: normalizePositiveInteger(input.line ?? input.startLine),
    column: normalizePositiveInteger(input.column ?? input.startColumn),
  };
}

export function normalizeCreateFindingInput(input: CreateFindingInput): {
  ruleId: string;
  ruleName: string;
  category: FindingCategory | string;
  severity: FindingSeverity;
  confidence: FindingConfidence;
  maturity: FindingMaturity;
  filePath: string;
  line: number;
  column: number;
  title: string;
  message: string;
  evidence: FindingEvidence[];
  evidenceStrength?: FindingEvidenceStrength;
  whyItMatters: string;
  recommendation?: string;
  impactAreas: FindingImpactArea[] | string[];
  relatedFiles: string[];
  tags: string[];
} {
  const location = createFindingLocation(input);

  const ruleId = normalizeText(input.ruleId) || "unknown";
  const message =
    normalizeText(input.message) ||
    normalizeText(input.problem) ||
    normalizeText(input.title) ||
    "Quality finding";

  return {
    ruleId,
    ruleName:
      normalizeText(input.ruleName) ||
      ruleId ||
      "Unknown Rule",
    category: normalizeText(input.category) || "general",
    severity: normalizeSeverity(input.severity),
    confidence: normalizeConfidence(input.confidence),
    maturity: normalizeMaturity(input.maturity),
    filePath: location.filePath,
    line: location.line,
    column: location.column,
    title: createFindingTitle({
      title: input.title,
      message,
    }),
    message,
    evidence: normalizeEvidence(input.evidence, location),
    evidenceStrength: normalizeEvidenceStrength(input.evidenceStrength),
    whyItMatters:
      normalizeText(input.whyItMatters) ||
      "This finding affects project quality.",
    recommendation:
      normalizeText(input.recommendation) ||
      undefined,
    impactAreas: normalizeStringArray(input.impactAreas),
    relatedFiles: normalizeStringArray(input.relatedFiles).map((file) =>
      normalizeFingerprintPath(file),
    ),
    tags: normalizeStringArray(input.tags),
  };
}

export function normalizeFinding(finding: Finding): Finding {
  return createFinding(finding as CreateFindingInput) as Finding;
}

export function normalizeFindingsInput(findings: Finding[]): Finding[] {
  return findings.map((finding) => normalizeFinding(finding));
}

export function assertValidFinding(finding: Finding): void {
  if (!normalizeText(finding.ruleId)) {
    throw new Error("Finding ruleId is required.");
  }

  if (!normalizeText(finding.filePath)) {
    throw new Error("Finding filePath is required.");
  }
}

export function isFinding(value: unknown): value is Finding {
  return Boolean(
    value &&
      typeof value === "object" &&
      "ruleId" in value &&
      "filePath" in value,
  );
}

function normalizeEvidence(
  evidence: unknown,
  location: { filePath: string; line: number; column: number },
): FindingEvidence[] {
  if (Array.isArray(evidence)) {
    return evidence
      .map((item) => normalizeEvidenceItem(item, location))
      .filter((item): item is FindingEvidence => Boolean(item));
  }

  if (typeof evidence === "string") {
    const message = normalizeText(evidence);
    return message ? [{ kind: "text", message, ...location }] : [];
  }

  if (evidence && typeof evidence === "object") {
    const item = normalizeEvidenceItem(evidence, location);
    return item ? [item] : [];
  }

  return [];
}

function normalizeEvidenceItem(
  item: unknown,
  fallback: { filePath: string; line: number; column: number },
): FindingEvidence | undefined {
  if (typeof item === "string") {
    const message = normalizeText(item);

    return message
      ? {
          kind: "text",
          message,
          filePath: fallback.filePath,
          line: fallback.line,
          column: fallback.column,
        }
      : undefined;
  }

  if (!item || typeof item !== "object" || Array.isArray(item)) {
    return undefined;
  }

  const record = item as Record<string, unknown>;
  const nestedLocation =
    record.location && typeof record.location === "object" && !Array.isArray(record.location)
      ? (record.location as Record<string, unknown>)
      : {};

  const message =
    normalizeText(record.message) ||
    normalizeText(record.pattern) ||
    normalizeText(record.detectedPattern) ||
    normalizeText(record.description) ||
    normalizeText(record.snippet) ||
    normalizeText(record.text);

  if (!message) return undefined;

  const location = createFindingLocation({
    filePath:
      record.filePath ??
      record.path ??
      nestedLocation.filePath ??
      nestedLocation.path ??
      fallback.filePath,
    line:
      record.line ??
      record.startLine ??
      nestedLocation.line ??
      nestedLocation.startLine ??
      fallback.line,
    column:
      record.column ??
      record.startColumn ??
      nestedLocation.column ??
      nestedLocation.startColumn ??
      fallback.column,
  });

  const normalized: FindingEvidence = {
    ...record,
    kind: normalizeText(record.kind) || "source",
    message,
    filePath: location.filePath,
    line: location.line,
    column: location.column,
    location: {
      filePath: location.filePath,
      line: location.line,
      column: location.column,
    },
  } as FindingEvidence;

  return normalized;
}

function resolveFindingRisk(
  input: CreateFindingInput,
  normalized: {
    severity: FindingSeverity;
    confidence: FindingConfidence;
    evidenceStrength?: FindingEvidenceStrength;
  },
): FindingRiskClassification {
  if (isRiskClassification(input.risk)) {
    return classifyFindingRisk({
      impact: input.risk.impact,
      confidence: input.risk.confidence,
      evidenceStrength: input.risk.evidenceStrength,
      scope: input.risk.scope,
      source: input.risk.source,
      reasons: input.risk.reasons,
      legacySeverity: normalized.severity,
    });
  }

  if (input.impact !== undefined) {
    assertFindingImpact(input.impact);

    return classifyFindingRisk({
      impact: input.impact,
      confidence: normalized.confidence,
      evidenceStrength: normalized.evidenceStrength,
      scope: normalizeScope(input.scope),
      source: input.riskSource ?? "rule-threshold",
      reasons: normalizeRiskReasons(input.riskReasons),
      legacySeverity: normalized.severity,
    });
  }

  return classifyFindingRisk({
    impact: fromLegacySeverity(normalized.severity),
    confidence: normalized.confidence,
    evidenceStrength: normalized.evidenceStrength,
    scope: normalizeScope(input.scope),
    source: input.riskSource ?? "rule-default",
    reasons: normalizeRiskReasons(input.riskReasons),
    legacySeverity: normalized.severity,
  });
}

function isRiskClassification(value: unknown): value is FindingRiskClassification {
  if (!value || typeof value !== "object") return false;
  const record = value as Partial<FindingRiskClassification>;
  return record.version === 2 && typeof record.impact === "string";
}

function normalizeScope(value: unknown): FindingScope {
  if (
    value === "local" ||
    value === "component" ||
    value === "cross-file" ||
    value === "project"
  ) {
    return value;
  }

  return "local";
}

function normalizeRiskReasons(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map((item) => normalizeText(item)).filter(Boolean))];
}

function normalizeIssueSeverity(value: unknown): FindingSeverity {
  const normalized = normalizeText(value).toLowerCase();

  if (
    normalized === CRITICAL_TEXT ||
    normalized === "error" ||
    normalized === "high" ||
    normalized === "fatal" ||
    normalized === "blocker"
  ) {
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
    normalized === "low" ||
    normalized === "notice"
  ) {
    return "info";
  }

  return "warning";
}

function normalizeIssueConfidence(value: unknown): FindingConfidence {
  const normalized = normalizeText(value).toLowerCase();

  if (normalized === CONFIRMED_TEXT || normalized === "certain") return CONFIRMED_TEXT;
  if (normalized === "likely" || normalized === "probable") return "likely";

  return POSSIBLE_TEXT;
}

function normalizeSeverity(value: unknown): FindingSeverity {
  const normalized = normalizeText(value).toLowerCase();

  if (normalized === CRITICAL_TEXT) return CRITICAL_TEXT;
  if (normalized === "warning") return "warning";
  if (normalized === "info") return "info";

  return "warning";
}

function normalizeConfidence(value: unknown): FindingConfidence {
  const normalized = normalizeText(value).toLowerCase();

  if (normalized === CONFIRMED_TEXT) return CONFIRMED_TEXT;
  if (normalized === "likely") return "likely";
  if (normalized === POSSIBLE_TEXT) return POSSIBLE_TEXT;

  return POSSIBLE_TEXT;
}

function normalizeEvidenceStrength(value: unknown): FindingEvidenceStrength | undefined {
  if (value === "strong" || value === "medium" || value === "weak") {
    return value;
  }

  return undefined;
}

function normalizeMaturity(value: unknown): FindingMaturity {
  return value === "stable" || value === "heuristic" || value === "experimental"
    ? value
    : "heuristic";
}

function normalizePositiveInteger(value: unknown): number {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) && numberValue > 0
    ? Math.floor(numberValue)
    : 1;
}

function normalizeStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];

  return Array.from(
    new Set(
      value
        .map((item) => normalizeText(item))
        .filter(Boolean),
    ),
  );
}

function normalizeNumber(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.max(0, Math.floor(value));
  }

  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return Math.max(0, Math.floor(parsed));
    }
  }

  return 0;
}

function normalizeText(value: unknown): string {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}
