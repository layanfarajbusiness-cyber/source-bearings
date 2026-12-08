import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, normalize, resolve, sep } from "node:path";
import { runLocalAuditScan } from "../commands/audit.command";
import { formatAuditCliReport } from "@procli/audit/reporting/cli-audit-report";
import { runQualityScan } from "@procli/quality/run-quality-scan";
import { renderQualityReportContent } from "@procli/quality/renderers/render-quality-report";
import {
  normalizeScanTarget,
  qualityIncludePatternsForTarget,
  type ScanTarget,
} from "@procli/shared/scan-target";

import type {
  ProcliAnalysisFile,
  ProcliAnalysisRequest,
  ProcliAnalysisResponse,
  ProcliCommand,
  ProcliFinding,
  ProcliSeverity,
} from "@procli/shared/types/analysis";
const CRITICAL_TEXT = "critical";

function normalizeSeverity(value: unknown): ProcliSeverity {
  if (
    value === CRITICAL_TEXT ||
    value === "high" ||
    value === "medium" ||
    value === "low"
  ) {
    return value;
  }

  if (value === "warning") return "medium";
  if (value === "info") return "low";

  return "low";
}

function calculateRisk(findings: ProcliFinding[]): ProcliSeverity {
  if (findings.some((finding) => finding.severity === CRITICAL_TEXT)) return CRITICAL_TEXT;
  if (findings.some((finding) => finding.severity === "high")) return "high";
  if (findings.some((finding) => finding.severity === "medium")) return "medium";
  return "low";
}

function toSummary(findings: ProcliFinding[]): ProcliAnalysisResponse["summary"] {
  const criticalCount = findings.filter((finding) => finding.severity === CRITICAL_TEXT).length;
  const highCount = findings.filter((finding) => finding.severity === "high").length;
  const mediumCount = findings.filter((finding) => finding.severity === "medium").length;
  const lowCount = findings.filter((finding) => finding.severity === "low").length;

  return {
    risk: calculateRisk(findings),
    findingsCount: findings.length,
    criticalCount,
    highCount,
    mediumCount,
    lowCount,
  };
}

function toPagination(
  totalFindings: number,
  returnedFindings: number,
): NonNullable<ProcliAnalysisResponse["pagination"]> {
  return {
    total: totalFindings,
    returned: returnedFindings,
    truncated: totalFindings > returnedFindings,
  };
}

function getProjectRoot(request: ProcliAnalysisRequest): string {
  if (
    typeof request.project.rootPath === "string" &&
    request.project.rootPath.trim().length > 0
  ) {
    return request.project.rootPath;
  }

  return process.cwd();
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : {};
}

function firstString(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === "string" && value.trim().length > 0) {
      return value;
    }
  }

  return undefined;
}

function firstNumber(...values: unknown[]): number | undefined {
  for (const value of values) {
    if (typeof value === "number" && Number.isFinite(value)) {
      return value;
    }
  }

  return undefined;
}

function normalizeQualityFinding(value: unknown, index: number): ProcliFinding {
  const finding = asRecord(value);

  return {
    id: firstString(finding.id, finding.ruleId, finding.code) ?? `quality-${index + 1}`,
    engine: "quality",
    severity: normalizeSeverity(finding.severity),
    title:
      firstString(finding.title, finding.name, finding.ruleName) ??
      "Quality finding",
    message:
      firstString(
        finding.problem,
        finding.message,
        finding.description,
        finding.whyItMatters,
      ) ?? "A quality issue was detected.",
    file: firstString(finding.filePath, finding.file, finding.path),
    line: firstNumber(finding.line, finding.startLine),
    recommendation: firstString(
      finding.recommendation,
      finding.fix,
      finding.suggestion,
    ),
    confidence:
      finding.confidence === "high" ||
      finding.confidence === "medium" ||
      finding.confidence === "low"
        ? finding.confidence
        : undefined,
  };
}

function normalizeAuditFinding(value: unknown, index: number): ProcliFinding {
  const finding = asRecord(value);

  return {
    id: firstString(finding.id) ?? `SEC-${String(index + 1).padStart(3, "0")}`,
    engine: "audit",
    severity: normalizeSeverity(finding.severity),
    title:
      firstString(finding.title, finding.patternName, finding.name) ??
      "Audit finding",
    message:
      firstString(
        finding.whatIsWrong,
        finding.message,
        finding.description,
        finding.risk,
      ) ?? "A security-sensitive implementation risk was detected.",
    file: firstString(finding.file, finding.filePath, finding.path),
    line: firstNumber(finding.line, finding.startLine),
    recommendation: firstString(
      finding.whatToDo,
      finding.recommendation,
      finding.fix,
    ),
    launchBlocking:
      typeof finding.launchBlocking === "boolean"
        ? finding.launchBlocking
        : undefined,
    evidence: firstString(finding.evidence, finding.note),
    fingerprint: firstString(finding.fingerprint),
    fingerprints: Array.isArray(finding.fingerprints)
      ? finding.fingerprints.filter(
          (fingerprint): fingerprint is string => typeof fingerprint === "string",
        )
      : undefined,
    confidence:
      finding.confidence === "high" ||
      finding.confidence === "medium" ||
      finding.confidence === "low"
        ? finding.confidence
        : undefined,
  };
}

function findArray(value: unknown, keys: string[]): unknown[] {
  const root = asRecord(value);

  for (const key of keys) {
    const candidate = root[key];
    if (Array.isArray(candidate)) return candidate;
  }

  const report = asRecord(root.report);
  for (const key of keys) {
    const candidate = report[key];
    if (Array.isArray(candidate)) return candidate;
  }

  return [];
}

function assertSafeUploadedFilePath(file: ProcliAnalysisFile): string {
  const normalized = normalize(file.path).split(sep).join("/");

  if (
    normalized.length === 0 ||
    normalized.startsWith("../") ||
    normalized === ".." ||
    isAbsolute(normalized) ||
    normalized.includes("\0")
  ) {
    throw new Error(`Unsafe uploaded file path rejected: ${file.path}`);
  }

  return normalized;
}

async function materializeUploadedFiles(
  files: ProcliAnalysisFile[],
): Promise<string | undefined> {
  if (files.length === 0) {
    return undefined;
  }

  const root = await mkdtemp(join(tmpdir(), "procli-cloud-scan-"));

  try {
    for (const file of files) {
      const safePath = assertSafeUploadedFilePath(file);
      const targetPath = resolve(root, safePath);

      if (!targetPath.startsWith(root + sep)) {
        throw new Error(`Unsafe uploaded file target rejected: ${file.path}`);
      }

      await mkdir(dirname(targetPath), { recursive: true });
      await writeFile(targetPath, file.content ?? "", "utf8");
    }

    return root;
  } catch (error) {
    await rm(root, { recursive: true, force: true });
    throw error;
  }
}

export async function runCloudAnalysisOnServer(input: {
  command: ProcliCommand;
  request: ProcliAnalysisRequest;
}): Promise<ProcliAnalysisResponse> {
  if (process.env.PROCLI_SERVER_ENGINE_MODE === "test-placeholder") {
    const finding: ProcliFinding = {
      id: `${input.command}-test-placeholder`,
      engine: input.command,
      severity: "low",
      title: "Cloud test placeholder",
      message: "Fast placeholder used only by server HTTP tests.",
      confidence: "high",
    };

    return {
      summary: toSummary([finding]),
      findings: [finding],
      terminalReport: [
        input.command === "quality" ? "PROCLI QUALITY REPORT" : "PROCLI AUDIT REPORT",
        "────────────────────────────────",
        "Cloud test placeholder",
        "",
        "Findings: 1",
      ].join("\n"),
    };
  }

  const uploadedRoot = await materializeUploadedFiles(input.request.files);
  const rootPath = uploadedRoot ?? getProjectRoot(input.request);
  const maxFindings = input.request.options.maxFindings ?? 50;
  const target = normalizeAnalysisTarget(input.request.options.target);
  const startedAt = Date.now();

  try {
    if (input.command === "quality") {
      return await runQualityAnalysis({
        rootPath,
        target,
        maxFindings,
        startedAt,
      });
    }

    return await runAuditAnalysis({
      rootPath,
      target,
      maxFindings,
      startedAt,
    });
  } finally {
    if (uploadedRoot) {
      await rm(uploadedRoot, { recursive: true, force: true });
    }
  }
}

function normalizeAnalysisTarget(target: ScanTarget | undefined): ScanTarget {
  return normalizeScanTarget({
    ...target,
    branch: target?.branch ?? "main",
  });
}

async function runQualityAnalysis(input: {
  rootPath: string;
  target: ScanTarget;
  maxFindings: number;
  startedAt: number;
}): Promise<ProcliAnalysisResponse> {
  const include = qualityIncludePatternsForTarget(input.target);
  const report = await runQualityScan({
    rootPath: input.rootPath,
    options: {
      includeRaw: true,
      includeRawFindings: true,
      failOn: "none",
      ...(include ? { include } : {}),
    } as never,
  });
  const rawFindings = findArray(report, ["rawFindings", "findings", "issues"]);
  const allFindings = rawFindings.map((finding, index) =>
    normalizeQualityFinding(finding, index),
  );
  const findings = allFindings.slice(0, input.maxFindings);
  const terminalReport = renderQualityReportContent(report, {
    format: "terminal",
    color: true,
    showEvidence: false,
  });
  const filesEligible = Number(report.summary.filesScanned ?? 0);
  const filesSkipped = Number(report.summary.filesSkipped ?? 0);

  return {
    summary: toSummary(allFindings),
    findings,
    pagination: toPagination(allFindings.length, findings.length),
    terminalReport,
    serverBuild: "in-process-scoped-engine-v1",
    metadata: {
      requestedScope: input.target,
      resolvedCommitSha: input.target.commitSha,
      filesDiscovered: Number(report.stats?.files?.discoveredFiles ?? filesEligible),
      filesEligible,
      filesScanned: filesEligible,
      filesSkipped,
      bytesScanned: Number(report.stats?.files?.totalBytes ?? 0),
      durationMs: Date.now() - input.startedAt,
      partialAnalysis: input.target.scopeType !== "repository",
      unavailableChecks:
        input.target.scopeType === "file"
          ? ["project-wide import graph checks are limited for single-file scans"]
          : undefined,
      warnings: (report.warnings ?? []).map((message) => ({
        code: "QUALITY_WARNING",
        message,
      })),
    },
  };
}

async function runAuditAnalysis(input: {
  rootPath: string;
  target: ScanTarget;
  maxFindings: number;
  startedAt: number;
}): Promise<ProcliAnalysisResponse> {
  const auditResult = await runLocalAuditScan({
    path: input.rootPath,
    auditV2: true,
    scopePath: input.target.scopeType === "repository" ? undefined : input.target.path,
  } as never);
  const allFindings = auditResult.findings.map((finding, index) =>
    normalizeAuditFinding(finding, index),
  );
  const findings = allFindings.slice(0, input.maxFindings);
  const filesScanned = Number(auditResult.fileCount ?? 0);
  const scanLimitations = auditResult.scanLimitations ?? [];
  const detectorErrorCount = auditResult.diagnostics?.detectorErrorCount ?? 0;

  return {
    summary: toSummary(allFindings),
    findings,
    pagination: toPagination(allFindings.length, findings.length),
    scan: {
      type: "audit",
      complete:
        filesScanned > 0 &&
        scanLimitations.length === 0 &&
        detectorErrorCount === 0,
      filesAnalyzed: filesScanned,
      detectorErrorCount,
      failedDetectorIds: auditResult.diagnostics?.failedDetectorIds,
      limitations: scanLimitations,
    },
    contractCoverage: auditResult.auditV2Contract as unknown as Record<string, unknown>,
    scanLimitations,
    metrics: auditResult.metrics as unknown as Record<string, unknown>,
    terminalReport: formatAuditCliReport(auditResult),
    serverBuild: "in-process-scoped-engine-v1",
    metadata: {
      requestedScope: input.target,
      resolvedCommitSha: input.target.commitSha,
      filesDiscovered: filesScanned,
      filesEligible: filesScanned,
      filesScanned,
      filesSkipped: 0,
      bytesScanned: Number((auditResult as { bytesScanned?: number }).bytesScanned ?? 0),
      durationMs: Date.now() - input.startedAt,
      partialAnalysis: input.target.scopeType !== "repository",
      unavailableChecks:
        input.target.scopeType === "file"
          ? ["repository-wide security context is bounded for single-file scans"]
          : undefined,
      warnings: [],
    },
  };
}
