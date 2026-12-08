import type {
  NormalizedSummaryOptions,
  SummaryRendererOptions,
  SummaryRenderResult,
  SummarySection,
} from "./summary/summary-renderer.types";
import {
  isQualityReportLike,
  renderQualityReportSummary,
} from "./summary/quality-report-summary";
type AnyRecord = Record<string, unknown>;

const SUMMARY_BIGINT_ERROR_MESSAGE =
  "Summary payload contains BigInt and cannot be rendered safely.";
const SUMMARY_SCORE_MAX = 100;
const MS_PER_SECOND = 1000;
const MS_PER_MINUTE = 60000;
const SECONDS_PER_MINUTE = 60;

export type {
  NormalizedSummaryOptions,
  SummaryRenderMode,
  SummaryRendererOptions,
  SummaryRenderResult,
  SummarySection,
} from "./summary/summary-renderer.types";

export function renderSummary(
  result: unknown,
  options: SummaryRendererOptions = {},
): string {
  const normalized = normalizeSummaryRenderOptions(options);

  if (isQualityReportLike(result)) {
    return renderQualityReportSummary(result, normalized);
  }

  return normalized.mode === "compact"
    ? renderSummaryCompact(result, normalized)
    : renderSummaryDetailed(result, normalized);
}

export function renderSummaryCompact(
  result: unknown,
  options: SummaryRendererOptions = {},
): string {
  const normalized = normalizeSummaryRenderOptions({
    ...options,
    mode: "compact",
  });

  const report = asRecord(result);
  const lines: string[] = [];

  lines.push("Quality Summary");
  lines.push(`- ${formatSummaryQualityGate(report)}`);
  lines.push(`- Project: ${getRootPath(report)}`);
  lines.push(`- ${formatSummaryScore(getScore(report))}`);

  if (normalized.includeRecommendations) {
    const recommendations = getRecommendations(report);
    appendRecommendations(lines, recommendations, normalized.maxRecommendations);
  }

  if (normalized.includeWarnings) {
    appendMessages(lines, "Warnings", getStringArray(report.warnings));
  }

  if (normalized.includeErrors) {
    appendMessages(lines, "Errors", getStringArray(report.errors));
  }

  return lines.join("\n");
}

export function renderSummaryDetailed(
  result: unknown,
  options: SummaryRendererOptions = {},
): string {
  const normalized = normalizeSummaryRenderOptions({
    ...options,
    mode: "detailed",
  });

  const report = asRecord(result);
  const lines: string[] = [];

  lines.push("Quality Summary");
  lines.push(`- ${formatSummaryQualityGate(report)}`);
  lines.push(`- Project: ${getRootPath(report)}`);
  lines.push(`- ${formatSummaryScore(getScore(report))}`);
  lines.push(`- Duration: ${formatSummaryDuration(getDurationMs(report))}`);

  if (normalized.includeStats) {
    const stats = asRecord(report.stats);
    const files = asRecord(stats.files);
    const rules = asRecord(stats.rules);
    const findings = asRecord(stats.findings);

    lines.push("");
    lines.push(
      createSummarySection({
        title: "Files",
        lines: [
          `${num(files.discoveredFiles)} discovered`,
          `${num(files.includedFiles)} included`,
          `${num(files.parsedFiles)} parsed`,
          `${num(files.skippedFiles)} skipped`,
          `${num(files.totalLines)} lines`,
          `${num(files.totalBytes)} bytes`,
        ],
      }).rendered,
    );

    lines.push("");
    lines.push(
      createSummarySection({
        title: "Rules",
        lines: [
          `${num(rules.registeredRules)} registered`,
          `${num(rules.enabledRules)} enabled`,
          `${num(rules.executedRules)} executed`,
          `${num(rules.erroredRules)} errored`,
          `${num(rules.findingsProduced)} findings produced`,
        ],
      }).rendered,
    );

    lines.push("");
    lines.push(
      createSummarySection({
        title: "Findings",
        lines: [formatSummaryFindingCounts(findings)],
      }).rendered,
    );
  }

  if (normalized.includeRecommendations) {
    const recommendations = getRecommendations(report);

    if (recommendations.length > 0 || normalized.maxRecommendations > 0) {
      lines.push("");
      appendRecommendations(lines, recommendations, normalized.maxRecommendations);
    }
  }

  if (normalized.includeWarnings) {
    appendMessages(lines, "Warnings", getStringArray(report.warnings));
  }

  if (normalized.includeErrors) {
    appendMessages(lines, "Errors", getStringArray(report.errors));
  }

  return lines.join("\n");
}

export function renderSummaryReport(
  result: unknown,
  options: SummaryRendererOptions = {},
): SummaryRenderResult {
  const startedAt = Date.now();

  try {
    if (
      result &&
      typeof result === "object" &&
      "result" in result &&
      (result as { result?: unknown }).result === undefined
    ) {
      throw new TypeError("Summary payload cannot be rendered safely.");
    }

    if (
      result &&
      typeof result === "object" &&
      "payload" in result &&
      containsBigInt((result as { payload?: unknown }).payload)
    ) {
      throw new TypeError(SUMMARY_BIGINT_ERROR_MESSAGE);
    }

    if (containsBigInt(result)) {
      throw new TypeError(SUMMARY_BIGINT_ERROR_MESSAGE);
    }

    const renderInput = unwrapSummaryReportInput(result);

    if (containsBigInt(renderInput)) {
      throw new TypeError(SUMMARY_BIGINT_ERROR_MESSAGE);
    }

    const rendered = renderSummary(renderInput, options);

    return createSummaryRenderResult({
      ok: true,
      rendered,
      bytes: byteLength(rendered),
      durationMs: Date.now() - startedAt,
    });
  } catch (error) {
    return createSummaryRenderResult({
      ok: false,
      rendered: "",
      bytes: 0,
      durationMs: Date.now() - startedAt,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export function formatSummaryQualityGate(result: unknown): string {
  const report = asRecord(result);
  const ok = Boolean(report.ok ?? false);
  const exitCode = normalizeExitCode(report.exitCode);

  return ok
    ? `Quality gate passed with exit code ${exitCode}.`
    : `Quality gate failed with exit code ${exitCode}.`;
}

export function formatSummaryExitCode(value: unknown): string {
  return `exit code ${normalizeExitCode(value)}`;
}

export function formatSummaryScore(scoreInput: unknown): string {
  const score = asRecord(scoreInput);
  const numericScore = clampScore(score.score);
  const grade = stringOr(score.grade, "N/A");
  const summary = stringOr(score.summary, "");

  return summary
    ? `Score: ${numericScore}/100 (${grade}) — ${summary}`
    : `Score: ${numericScore}/100 (${grade})`;
}

export function formatSummaryDuration(value: unknown): string {
  const duration = Math.max(0, Number.isFinite(Number(value)) ? Number(value) : 0);

  if (duration < MS_PER_SECOND) return `${Math.round(duration)}ms`;

  if (duration >= MS_PER_MINUTE) {
    const totalSeconds = Math.floor(duration / MS_PER_SECOND);
    const minutes = Math.floor(totalSeconds / SECONDS_PER_MINUTE);
    const seconds = totalSeconds % SECONDS_PER_MINUTE;
    return `${minutes}m ${seconds}s`;
  }

  return `${trimNumber(duration / MS_PER_SECOND)}s`;
}

export function formatSummaryFindingCounts(input: unknown): string {
  const findings = asRecord(input);
  const total = num(findings.totalFindings);

  if (total === 0) return "0 findings";

  const parts = [
    `${total} findings`,
    `${num(findings.criticalFindings)} critical`,
    `${num(findings.warningFindings)} warning`,
    `${num(findings.infoFindings)} info`,
  ];

  return parts.join(", ");
}

export function createSummarySection(input: Partial<SummarySection> = {}): SummarySection {
  return normalizeSummarySection(input);
}

export function normalizeSummarySection(input: Partial<SummarySection> = {}): SummarySection {
  const title = stringOr(input.title, "Summary").trim() || "Summary";
  const lines = Array.isArray(input.lines)
    ? input.lines
        .map((line) => String(line ?? "").trim())
        .filter((line) => line.length > 0)
    : [];

  const renderedLines = [title, ...lines.map((line) => `- ${line}`)];

  return {
    title,
    lines,
    rendered: renderedLines.join("\n"),
  };
}

export function normalizeSummaryRenderOptions(
  options: SummaryRendererOptions = {},
): NormalizedSummaryOptions {
  const mode =
    options.mode === "compact" || options.mode === "detailed"
      ? options.mode
      : "detailed";

  const includeRecommendations = Boolean(options.includeRecommendations ?? true);

  const maxRecommendations = !includeRecommendations
    ? 0
    : typeof options.maxRecommendations === "number" &&
        Number.isFinite(options.maxRecommendations)
      ? options.maxRecommendations < 0
        ? 5
        : Math.round(options.maxRecommendations)
      : 5;

  return {
    mode,
    useColor: Boolean(options.useColor ?? false),
    includeStats: Boolean(options.includeStats ?? true),
    includeRecommendations,
    includeWarnings: Boolean(options.includeWarnings ?? true),
    includeErrors: Boolean(options.includeErrors ?? true),
    maxRecommendations,
    maxTopFiles:
      typeof options.maxTopFiles === "number" && Number.isFinite(options.maxTopFiles)
        ? Math.max(0, Math.round(options.maxTopFiles))
        : 5,
    showMetadata: Boolean(options.showMetadata ?? true),
  };
}

export function createSummaryRenderResult(
  input: Partial<SummaryRenderResult> = {},
): SummaryRenderResult {
  const rendered = String(input.rendered ?? "");
  const errorText =
    typeof input.error === "string" && input.error.trim().length > 0
      ? input.error
      : undefined;

  return {
    ok: Boolean(input.ok ?? false),
    format: "summary",
    contentType: "text/plain",
    extension: ".txt",
    rendered,
    bytes: normalizeNonNegativeInteger(input.bytes, 0),
    durationMs: normalizeNonNegativeInteger(input.durationMs, 0),
    ...(errorText ? { error: errorText } : {}),
  };
}

function appendRecommendations(
  lines: string[],
  recommendations: AnyRecord[],
  maxRecommendations: number,
): void {
  if (recommendations.length === 0) return;

  lines.push("Recommendations");

  const safeMax =
    typeof maxRecommendations === "number" && Number.isFinite(maxRecommendations)
      ? Math.max(0, Math.round(maxRecommendations))
      : 5;

  const visible = recommendations.slice(0, safeMax);

  visible.forEach((recommendation, index) => {
    const title = stringOr(recommendation.title, `Recommendation ${index + 1}`);
    lines.push(`- ${index + 1}. ${title}`);
  });

  const remaining = recommendations.length - visible.length;

  if (remaining > 0) {
    lines.push(`- ${remaining} more`);
  }
}

function appendMessages(lines: string[], title: string, messages: string[]): void {
  if (messages.length === 0) return;

  lines.push("");
  lines.push(title);

  for (const message of messages) {
    lines.push(`- ${message}`);
  }
}

function getRootPath(report: AnyRecord): string {
  return normalizePath(
    stringOr(
      report.rootPath,
      stringOr(asRecord(report.project).rootPath, "Project"),
    ),
  );
}

function getScore(report: AnyRecord): AnyRecord {
  return asRecord(report.score);
}

function getDurationMs(report: AnyRecord): number {
  const stats = asRecord(report.stats);
  return num(stats.durationMs);
}

function getRecommendations(report: AnyRecord): AnyRecord[] {
  return Array.isArray(report.recommendations)
    ? report.recommendations.map(asRecord)
    : [];
}

function asRecord(value: unknown): AnyRecord {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as AnyRecord)
    : {};
}

function getStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.map((item) => String(item ?? "")).filter((item) => item.length > 0)
    : [];
}

function stringOr(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim().length > 0
    ? value
    : fallback;
}

function num(value: unknown): number {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? Math.max(0, Math.round(numberValue)) : 0;
}

function normalizeExitCode(value: unknown): number {
  const code = Number(value);
  return Number.isFinite(code) && code === 0 ? 0 : 1;
}

function clampScore(value: unknown): number {
  const score = Number(value);
  if (!Number.isFinite(score)) return 0;
  return Math.max(0, Math.min(SUMMARY_SCORE_MAX, Math.round(score)));
}

function normalizeMaxRecommendations(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 5;
  if (value < 0) return 5;
  return Math.round(value);
}

function normalizeNonNegativeInteger(value: unknown, fallback: number): number {
  const numberValue = Number(value);
  if (!Number.isFinite(numberValue) || numberValue < 0) return fallback;
  return Math.round(numberValue);
}

function trimNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2)));
}

function normalizePath(value: string): string {
  return value.replace(/\\/g, "/");
}

function byteLength(value: string): number {
  return Buffer.byteLength(value, "utf8");
}

function unwrapSummaryReportInput(value: unknown): unknown {
  const record = asRecord(value);

  if ("result" in record) {
    return record.result;
  }

  if ("payload" in record) {
    return record.payload;
  }

  return value;
}

function containsBigInt(value: unknown, seen = new WeakSet<object>()): boolean {
  if (typeof value === "bigint") return true;
  if (value === null || typeof value !== "object") return false;

  const objectValue = value as object;

  if (seen.has(objectValue)) return false;
  seen.add(objectValue);

  if (Array.isArray(value)) {
    return value.some((item) => containsBigInt(item, seen));
  }

  if (value instanceof Map) {
    for (const [key, item] of value.entries()) {
      if (containsBigInt(key, seen) || containsBigInt(item, seen)) return true;
    }

    return false;
  }

  if (value instanceof Set) {
    for (const item of value.values()) {
      if (containsBigInt(item, seen)) return true;
    }

    return false;
  }

  if (value instanceof Date || value instanceof Error) {
    return false;
  }

  return Object.values(value as Record<string, unknown>).some((item) =>
    containsBigInt(item, seen),
  );
}
