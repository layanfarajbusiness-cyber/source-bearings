import type { Finding } from "../../findings/finding.types";
import type { QualityConfig } from "../../config/quality-config.types";
import type { QualityCommandOptions } from "../../command/quality-command-options";
import type { ProjectProfile } from "../../profiler/project-profile.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import { applyRuleConfig } from "./apply-rule-config";
import { getAllQualityRules } from "../registry/rule-manifest";
import {
  createRulePerformanceProfiles,
  summarizeRulePerformance,
} from "../../performance/rule-performance";
import type {
  RulePerformanceProfile,
  RulePerformanceSummary,
} from "../../performance/rule-performance.types";
import type {
  QualityRule,
  RuleCategory,
  RuleContextLike,
  RuleExecutionError,
  RuleExecutionResult,
} from "./rule.types";
import { applyFindingQualityGate } from "../shared/finding-quality-gate";
import {
  isConstrainingAppliesTo,
  ruleAppliesToFile,
} from "./applies-to-match";
import type { RuleAppliesTo } from "./rule.types";

export type RunRulesInput = {
  rootPath?: string;
  project?: ProjectProfile;
  files?: unknown[];
  classifiedFiles?: unknown[];
  parsedFiles?: ParsedFileResult[];
  config?: QualityConfig;
  options?: Partial<QualityCommandOptions> & {
    filePath?: string;
    category?: RuleCategory | "all";
    includeExperimental?: boolean;
    includeHeuristic?: boolean;
  };
  rules?: unknown[];
  shared?: RuleContextLike["shared"];
  context?: Partial<RuleExecutionContext>;
  enabledRuleIds?: string[];
  disabledRuleIds?: string[];
};

export type RunRulesResult = {
  ok: boolean;
  findings: Finding[];
  results: LegacyRuleExecutionResult[];
  errors: string[];
  durationMs: number;
  rulesRun: number;
  rulesFailed: number;
  context: RuleExecutionContext;
  summary: RuleExecutionSummary;
  performance: RulePerformanceReport;
};

export type RulePerformanceReport = {
  profiles: RulePerformanceProfile[];
  summary: RulePerformanceSummary;
};

export type RuleExecutionContext = {
  rootPath: string;
  files: unknown[];
  classifiedFiles: unknown[];
  parsedFiles: unknown[];
  enabledRuleIds: string[];
  disabledRuleIds: string[];
  includeGenerated: boolean;
  includeTests: boolean;
  metadata: Record<string, unknown>;
  options: Record<string, unknown>;
  shared: RuleContextLike["shared"];
  project?: ProjectProfile;
};

export type LegacyRuleExecutionResult = {
  ok: boolean;
  rule: unknown;
  ruleId: string;
  ruleName: string;
  category: string;
  findings: Finding[];
  error?: string;
  durationMs: number;
};

export type RuleExecutionSummary = {
  totalRules: number;
  enabledRules: number;
  disabledRules: number;
  executedRules: number;
  skippedRules: number;
  erroredRules: number;
  findingsProduced: number;
  criticalFindings: number;
  warningFindings: number;
  infoFindings: number;
  durationMs: number;
};

export function runRules(input: RunRulesInput = {}): RunRulesResult {
  const startedAt = Date.now();

  const context = normalizeRuleExecutionContext(
    input.context ?? {
      rootPath: input.rootPath,
      files: input.files,
      classifiedFiles: input.classifiedFiles,
      parsedFiles: input.parsedFiles,
      enabledRuleIds: input.enabledRuleIds,
      disabledRuleIds: input.disabledRuleIds,
      options: input.options,
      shared: input.shared,
      project: input.project,
    },
  );

  const rawRules = normalizeRules(input.rules ?? getAllQualityRules());

  const configuredRules =
    input.config && input.options
      ? normalizeAppliedRuleConfigResult(
          applyRuleConfig({
            rules: rawRules as QualityRule[],
            config: input.config,
            options: {
              category: input.options.category ?? "all",
              includeExperimental:
                input.options.includeExperimental ??
                input.config.includeExperimentalRules ??
                false,
              includeHeuristic:
                input.options.includeHeuristic ??
                input.config.includeHeuristicRules ??
                true,
            },
          }),
        )
      : rawRules;

  const runnableRules = configuredRules.filter((rule) =>
    shouldRunRule(rule, context),
  );

  const results: LegacyRuleExecutionResult[] = [];

  for (let index = 0; index < runnableRules.length; index += 1) {
    const rule = runnableRules[index];
    const ruleStartedAt = Date.now();

    const result = runRule({ rule, context });
    results.push(result);
  }
  const rawFindings = dedupeFindings(
    results.flatMap((result) => result.findings),
  );
  const findings = input.config
    ? dedupeFindings(
        applyRuleConfig({
          findings: rawFindings,
          config: input.config,
        }).findings as Finding[],
      )
    : rawFindings;
  const errors = results
    .map((result) => result.error)
    .filter((error): error is string => typeof error === "string" && error.length > 0);

  const durationMs = Math.max(0, Date.now() - startedAt);

  const summary = createRuleExecutionSummary({
    totalRules: rawRules.length,
    enabledRules: runnableRules.length,
    disabledRules: rawRules.length - runnableRules.length,
    executedRules: results.length,
    skippedRules: rawRules.length - runnableRules.length,
    erroredRules: errors.length,
    findingsProduced: findings.length,
    criticalFindings: findings.filter((finding) => finding.severity === "critical").length,
    warningFindings: findings.filter((finding) => finding.severity === "warning").length,
    infoFindings: findings.filter((finding) => finding.severity === "info").length,
    durationMs,
  });
  const performanceProfiles = createRulePerformanceProfiles(results);
  const performance = {
    profiles: performanceProfiles,
    summary: summarizeRulePerformance(performanceProfiles),
  };

  return {
    ok: errors.length === 0,
    findings,
    results,
    errors,
    durationMs,
    rulesRun: results.length,
    rulesFailed: errors.length,
    context,
    summary,
    performance,
  };
}

export function runRule(input: {
  rule: unknown;
  context?: Partial<RuleExecutionContext>;
}): LegacyRuleExecutionResult {
  const startedAt = Date.now();
  const context = normalizeRuleExecutionContext(input.context ?? {});
  const rule = input.rule;

  if (!isRunnableRule(rule)) {
    return normalizeRuleExecutionResult({
      ok: false,
      rule,
      error: "Invalid rule shape.",
      durationMs: Date.now() - startedAt,
    });
  }

  try {
    const scopedContext = scopeContextAwayFromTestFiles(
      rule,
      scopeContextToRuleAppliesTo(rule, context),
    );
    const findings = rule.detect(scopedContext as RuleContextLike)
      .map((finding) => applyFindingQualityGate(finding, {
        ruleId: rule.id,
        ruleName: rule.name,
        category: rule.category,
        maturity: rule.maturity,
      }).finding)
      .filter((finding): finding is Finding => Boolean(finding));

    return normalizeRuleExecutionResult({
      ok: true,
      rule,
      findings,
      durationMs: Date.now() - startedAt,
    });
  } catch (error) {
    return normalizeRuleExecutionResult({
      ok: false,
      rule,
      findings: [],
      error: getErrorMessage(error),
      durationMs: Date.now() - startedAt,
    });
  }
}

export function runSingleRule(input: {
  rule: QualityRule;
  context: RuleContextLike;
}): RuleExecutionResult {
  const result = runRule({
    rule: input.rule,
    context: input.context as Partial<RuleExecutionContext>,
  });

  return {
    ruleId: result.ruleId,
    findings: result.findings,
    durationMs: result.durationMs,
    error: result.error
      ? {
          ruleId: result.ruleId,
          message: result.error,
        }
      : undefined,
  };
}

export function runRulesForFiles(input: {
  files?: unknown[];
  rules?: unknown[];
  rootPath?: string;
  enabledRuleIds?: string[];
  disabledRuleIds?: string[];
} = {}): RunRulesResult {
  return runRules({
    rules: input.rules,
    context: {
      rootPath: input.rootPath,
      files: input.files,
      enabledRuleIds: input.enabledRuleIds,
      disabledRuleIds: input.disabledRuleIds,
    },
  });
}

export function shouldRunRule(
  rule: unknown,
  context: Partial<RuleExecutionContext> = {},
): boolean {
  if (!isRecord(rule)) return false;

  const ruleId = normalizeRuleId(rule.id);
  if (!ruleId) return false;

  if (rule.enabled === false) return false;

  const disabled = new Set(context.disabledRuleIds ?? []);
  if (disabled.has(ruleId)) return false;

  const enabled = new Set(context.enabledRuleIds ?? []);
  if (enabled.size > 0 && !enabled.has(ruleId)) return false;

  return true;
}

export function createRuleExecutionContext(
  input: Partial<RuleExecutionContext> = {},
): RuleExecutionContext {
  return normalizeRuleExecutionContext(input);
}

export function normalizeRuleExecutionContext(
  input: Partial<RuleExecutionContext> = {},
): RuleExecutionContext {
  const files = Array.isArray(input.files) ? [...input.files] : [];

  return {
    rootPath: normalizeRootPath(input.rootPath),
    files,
    classifiedFiles: Array.isArray(input.classifiedFiles)
      ? [...input.classifiedFiles]
      : files,
    parsedFiles: Array.isArray(input.parsedFiles) ? [...input.parsedFiles] : [],
    enabledRuleIds: normalizeRuleIds(input.enabledRuleIds),
    disabledRuleIds: normalizeRuleIds(input.disabledRuleIds),
    includeGenerated: input.includeGenerated === true,
    includeTests: input.includeTests === true,
    metadata: isRecord(input.metadata) ? { ...input.metadata } : {},
    options: isRecord(input.options) ? { ...input.options } : {},
    shared: input.shared ?? {
      ruleCache: new Map<string, unknown>(),
    },
    project: input.project,
  };
}

export function createRuleExecutionResult(
  input: Partial<LegacyRuleExecutionResult> = {},
): LegacyRuleExecutionResult {
  return normalizeRuleExecutionResult(input, { preserveRawFindings: true });
}

export function normalizeRuleExecutionResult(
  input: Partial<LegacyRuleExecutionResult> = {},
  options: { preserveRawFindings?: boolean } = {},
): LegacyRuleExecutionResult {
  const ruleRecord = isRecord(input.rule) ? input.rule : {};

  const ruleId = normalizeRuleId(
    input.ruleId ?? (typeof ruleRecord.id === "string" ? ruleRecord.id : "unknown"),
  );

  const ruleName = normalizeText(
    input.ruleName ??
      (typeof ruleRecord.name === "string" ? ruleRecord.name : ruleId),
    ruleId,
  );

  const category = normalizeText(
    input.category ??
      (typeof ruleRecord.category === "string" ? ruleRecord.category : "uncategorized"),
    "uncategorized",
  );

  const ok = input.ok !== false;
  const error = normalizeOptionalText(input.error);

  return {
    ok,
    rule: input.rule,
    ruleId,
    ruleName,
    category,
    findings: ok
      ? options.preserveRawFindings
        ? input.findings ?? []
        : dedupeFindings(normalizeRuleFindings(input.findings ?? []))
      : [],
    error,
    durationMs: normalizeNonNegativeNumber(input.durationMs),
  };
}

export function createRuleExecutionSummary(
  input: Partial<RuleExecutionSummary> = {},
): RuleExecutionSummary {
  return normalizeRuleExecutionSummary(input);
}

export function normalizeRuleExecutionSummary(
  input: Partial<RuleExecutionSummary> = {},
): RuleExecutionSummary {
  return {
    totalRules: normalizeNonNegativeNumber(input.totalRules),
    enabledRules: normalizeNonNegativeNumber(input.enabledRules),
    disabledRules: normalizeNonNegativeNumber(input.disabledRules),
    executedRules: normalizeNonNegativeNumber(input.executedRules),
    skippedRules: normalizeNonNegativeNumber(input.skippedRules),
    erroredRules: normalizeNonNegativeNumber(input.erroredRules),
    findingsProduced: normalizeNonNegativeNumber(input.findingsProduced),
    criticalFindings: normalizeNonNegativeNumber(input.criticalFindings),
    warningFindings: normalizeNonNegativeNumber(input.warningFindings),
    infoFindings: normalizeNonNegativeNumber(input.infoFindings),
    durationMs: normalizeNonNegativeNumber(input.durationMs),
  };
}

export function dedupeFindings(findings: Finding[]): Finding[] {
  const byKey = new Map<string, Finding>();

  for (const finding of findings) {
    const legacyFinding = finding as Finding & { fingerprint?: string };
    const key =
      legacyFinding.fingerprint || finding.dedupeKey || fallbackFindingKey(finding);

    const existing = byKey.get(key);

    if (!existing) {
      byKey.set(key, finding);
      continue;
    }

    byKey.set(key, mergeDuplicateFindings(existing, finding));
  }

  return [...byKey.values()].sort(compareFindings);
}

export function normalizeRuleFindings(findings: Finding[] = []): Finding[] {
  return dedupeFindings(
    findings.filter(isValidFindingLike).map((finding) => {
      const legacyFinding = finding as Finding & {
        filePath?: string;
        line?: number;
        column?: number;
        fingerprint?: string;
      };

      return {
        ...finding,
        filePath: normalizeRulePath(legacyFinding.filePath ?? finding.filePath ?? ""),
        evidence: uniqueSorted(finding.evidence),
        impactAreas: uniqueSorted(finding.impactAreas) as Finding["impactAreas"],
        relatedFiles: uniqueSorted(finding.relatedFiles),
        tags: uniqueSorted(finding.tags),
      };
    }),
  );
}

export function getRuleRunSummary(result: RunRulesResult): {
  rulesRun: number;
  rulesFailed: number;
  findings: number;
  critical: number;
  warning: number;
  info: number;
  durationMs: number;
} {
  return {
    rulesRun: result.rulesRun,
    rulesFailed: result.rulesFailed,
    findings: result.findings.length,
    critical: result.findings.filter((finding) => finding.severity === "critical").length,
    warning: result.findings.filter((finding) => finding.severity === "warning").length,
    info: result.findings.filter((finding) => finding.severity === "info").length,
    durationMs: result.durationMs,
  };
}

export function formatRuleErrors(errors: RuleExecutionError[] | string[]): string {
  if (errors.length === 0) {
    return "No rule execution errors.";
  }

  return errors
    .map((error) => {
      if (typeof error === "string") return error;
      return `${error.ruleId}: ${error.message}`;
    })
    .join("\n");
}

function normalizeAppliedRuleConfigResult(value: unknown): unknown[] {
  if (Array.isArray(value)) {
    return [...value];
  }

  if (isRecord(value) && Array.isArray(value.rules)) {
    return [...value.rules];
  }

  return [];
}

function normalizeRules(rules: unknown): unknown[] {
  return Array.isArray(rules) ? [...rules] : [];
}

/**
 * Returns a context whose file lists are narrowed to the files a rule's
 * `appliesTo` actually targets. Only applied to per-file rules
 * (`supportsSingleFile === true`); project/absence rules
 * (`supportsSingleFile === false`, e.g. "missing README") keep the full context
 * because they reason about what is missing across all files. Cross-file rules
 * run through a separate pipeline and are never reached here.
 */
function scopeContextToRuleAppliesTo(
  rule: QualityRule,
  context: RuleExecutionContext,
): RuleExecutionContext {
  const appliesTo = rule.appliesTo as RuleAppliesTo | undefined;

  if (rule.supportsSingleFile !== true || !isConstrainingAppliesTo(appliesTo)) {
    return context;
  }

  const keep = (file: unknown): boolean =>
    ruleAppliesToFile(appliesTo, (file ?? {}) as Parameters<typeof ruleAppliesToFile>[1]);

  return {
    ...context,
    files: Array.isArray(context.files) ? context.files.filter(keep) : context.files,
    classifiedFiles: Array.isArray(context.classifiedFiles)
      ? context.classifiedFiles.filter(keep)
      : context.classifiedFiles,
    parsedFiles: Array.isArray(context.parsedFiles)
      ? context.parsedFiles.filter(keep)
      : context.parsedFiles,
  };
}

// Categories whose findings describe production-code concerns (file size,
// complexity, duplication, JSX structure, render performance). Test files and
// example/demo/sandbox code legitimately break these conventions -- they are
// large, repetitive, use magic numbers, and build throwaway JSX to illustrate a
// point -- so flagging them for production-code quality is noise. Test-specific
// concerns are covered by the `testing` category, which is not scoped away, and
// security/correctness/type rules (other categories) still inspect this code.
const TEST_NOISE_CATEGORIES = new Set([
  "maintainability",
  "ui",
  "performance",
  "codeQuality",
]);

const TEST_FILE_PATH_RE =
  /(^|\/)(tests?|__tests__|__mocks__|integration|e2e|__e2e__|cypress|playwright|spec)\/|[.\-_](test|spec)\.[cm]?[jt]sx?$/i;

// Illustrative or throwaway code that ships alongside a library: intentionally
// minimal, tuned for a demo or a microbenchmark, not the author's production
// surface.
const EXAMPLE_FILE_PATH_RE =
  /(^|\/)(examples?|demos?|samples?|playground|sandbox|benchmarks?|bench)\//i;

function peripheralFilePath(file: unknown): string {
  const record = (file ?? {}) as {
    relativePath?: string;
    filePath?: string;
    path?: string;
  };

  return String(record.relativePath ?? record.filePath ?? record.path ?? "").replace(/\\/g, "/");
}

function fileIsTest(file: unknown): boolean {
  const record = (file ?? {}) as {
    role?: string;
    roles?: string[];
    classification?: { role?: string; roles?: string[] };
  };

  const filePath = peripheralFilePath(file);

  if (filePath && TEST_FILE_PATH_RE.test(filePath)) {
    return true;
  }

  const roles = [
    record.role,
    ...(record.roles ?? []),
    record.classification?.role,
    ...(record.classification?.roles ?? []),
  ];

  return roles.includes("test");
}

function fileIsExample(file: unknown): boolean {
  const filePath = peripheralFilePath(file);
  return Boolean(filePath) && EXAMPLE_FILE_PATH_RE.test(filePath);
}

// Keep production-code-quality categories from running on test and
// example/demo/sandbox files (see TEST_NOISE_CATEGORIES). Applied after
// appliesTo scoping.
function scopeContextAwayFromTestFiles(
  rule: QualityRule,
  context: RuleExecutionContext,
): RuleExecutionContext {
  if (rule.supportsSingleFile !== true || !TEST_NOISE_CATEGORIES.has(rule.category)) {
    return context;
  }

  const keep = (file: unknown): boolean => !fileIsTest(file) && !fileIsExample(file);

  return {
    ...context,
    files: Array.isArray(context.files) ? context.files.filter(keep) : context.files,
    classifiedFiles: Array.isArray(context.classifiedFiles)
      ? context.classifiedFiles.filter(keep)
      : context.classifiedFiles,
    parsedFiles: Array.isArray(context.parsedFiles)
      ? context.parsedFiles.filter(keep)
      : context.parsedFiles,
  };
}

function isRunnableRule(rule: unknown): rule is QualityRule {
  return (
    isRecord(rule) &&
    typeof rule.id === "string" &&
    typeof rule.name === "string" &&
    typeof rule.category === "string" &&
    typeof rule.detect === "function"
  );
}

function normalizeRootPath(value: unknown): string {
  return normalizeRulePath(String(value ?? ".")).replace(/^\.\//, "");
}

function normalizeRuleId(value: unknown): string {
  return String(value ?? "").trim();
}

function normalizeRuleIds(values: unknown): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const value of Array.isArray(values) ? values : []) {
    const ruleId = normalizeRuleId(value);

    if (!ruleId || seen.has(ruleId)) continue;

    seen.add(ruleId);
    result.push(ruleId);
  }

  return result;
}

function normalizeText(value: unknown, fallback: string): string {
  const normalized = String(value ?? "").trim();
  return normalized.length > 0 ? normalized : fallback;
}

function normalizeOptionalText(value: unknown): string | undefined {
  const normalized = String(value ?? "").trim();
  return normalized.length > 0 ? normalized : undefined;
}

function normalizeNonNegativeNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : 0;
}

function normalizeRulePath(value: string): string {
  return String(value).split("\\").join("/").replace(/^\.\//, "");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isValidFindingLike(finding: Finding): boolean {
  return Boolean(finding && finding.ruleId && finding.filePath && finding.title);
}

function uniqueSorted<T extends string>(values: readonly unknown[] | undefined): T[] {
  const normalized = (values ?? [])
    .map((value) => {
      if (typeof value === "string") return value.trim();
      if (typeof value === "number" || typeof value === "boolean") {
        return String(value).trim();
      }
      if (value && typeof value === "object") {
        const record = value as Record<string, unknown>;

        for (const key of ["text", "message", "description", "path", "filePath", "ruleId"]) {
          const candidate = record[key];
          if (typeof candidate === "string" && candidate.trim().length > 0) {
            return candidate.trim();
          }
        }

        try {
          return JSON.stringify(value);
        } catch {
          return "";
        }
      }

      return "";
    })
    .filter((value): value is string => value.length > 0);

  return [...new Set(normalized)].sort((left, right) =>
    left.localeCompare(right),
  ) as T[];
}

function compareFindings(left: Finding, right: Finding): number {
  return fallbackFindingKey(left).localeCompare(fallbackFindingKey(right));
}

function fallbackFindingKey(finding: Finding): string {
  const legacyFinding = finding as Finding & {
    fingerprint?: string;
    filePath?: string;
    line?: number;
    column?: number;
  };

  return [
    legacyFinding.fingerprint,
    finding.ruleId,
    normalizeRulePath(legacyFinding.filePath ?? finding.filePath ?? ""),
    legacyFinding.line ?? finding.startLine ?? 0,
    legacyFinding.column ?? finding.startColumn ?? 0,
    finding.title,
  ]
    .filter((part) => part !== undefined && part !== null && String(part).length > 0)
    .join(":");
}

function mergeDuplicateFindings(existing: Finding, incoming: Finding): Finding {
  return {
    ...existing,
    evidence: uniqueSorted([
      ...(existing.evidence ?? []),
      ...(incoming.evidence ?? []),
    ]),
    impactAreas: uniqueSorted([
      ...(existing.impactAreas ?? []),
      ...(incoming.impactAreas ?? []),
    ]) as Finding["impactAreas"],
    relatedFiles: uniqueSorted([
      ...(existing.relatedFiles ?? []),
      ...(incoming.relatedFiles ?? []),
    ]),
    tags: uniqueSorted([...(existing.tags ?? []), ...(incoming.tags ?? [])]),
  };
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}
