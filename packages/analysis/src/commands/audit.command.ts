import fs from "node:fs";
import path from "node:path";
import { Command } from "commander";
import { buildMinimalCloudRequest } from "@procli/api-client/cloud/build-analysis-request";
import { runCloudAnalysis } from "@procli/api-client/cloud/client";
import { scanProject } from "@procli/audit/engine/scanner";
import { classifyFiles } from "@procli/audit/engine/classifier";
import type { AuditContext } from "@procli/audit/types/audit-context";
import type { DetectionResult } from "@procli/audit/types/pattern";
import {
  groupAuditFindings,
  type AuditFindingGroup,
} from "@procli/audit/reporting/finding-groups";
import {
  calculateAuditSecurityScore,
  formatAuditCliReport,
  getLaunchReadinessLabel,
  gradeAuditSecurityScore,
} from "@procli/audit/reporting/cli-audit-report";
import {
  describeAuditFindingForUsers,
  summarizeAuditFindingPresentations,
} from "@procli/audit/reporting/finding-presentation";
import {
  type AuditV2ContractFinding,
  type AuditV2RunDiagnostics,
} from "@procli/audit/contract-runner";
import { runAuditV2ContractFromContext } from "@procli/audit/contract-runner-adapter";
import { renderAgentAuditJsonReport } from "../reporting/agent-json-report";
import {
  buildAuditAccuracyMetrics,
  type AuditAccuracyMetrics,
} from "@procli/audit/metrics/accuracy-metrics";
import { createAuditFindingFingerprint } from "@procli/audit/findings/fingerprint";
import type {
  AuditCommandOptions,
  AuditCommandResult,
  AuditCommandSummary,
} from "./audit-command.types";

export type {
  AuditCommandOptions,
  AuditCommandResult,
  AuditCommandSummary,
} from "./audit-command.types";
import {
  FileRole,
  isCodeFile,
  isConfigFile,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";


function resolveAuditRootPath(inputPath: string | undefined): string {
  return path.resolve(inputPath ?? process.cwd());
}

function validateAuditRootPath(rootDir: string): void {
  if (!fs.existsSync(rootDir)) {
    throw new Error(`Project path does not exist: ${rootDir}`);
  }

  if (!fs.statSync(rootDir).isDirectory()) {
    throw new Error(`Project path is not a directory: ${rootDir}`);
  }
}

function isWebhookFilePath(file: string): boolean {
  const normalized = file.replace(/\\/g, "/").toLowerCase();

  return normalized.includes("/webhook/") || normalized.includes("/webhooks/");
}

function isRedundantWebhookValidationFinding(
  finding: DetectionResult,
  findings: readonly DetectionResult[],
): boolean {
  if (finding.patternId !== "P07-V2") {
    return false;
  }

  if (!isWebhookFilePath(finding.file)) {
    return false;
  }

  return findings.some(
    (candidate) =>
      candidate.file === finding.file && candidate.patternId === "P09-V2",
  );
}

function suppressRedundantAuditFindings(
  findings: readonly DetectionResult[],
): DetectionResult[] {
  return findings.filter(
    (finding) => !isRedundantWebhookValidationFinding(finding, findings),
  );
}

function hasAnalyzableAuditSurface(files: readonly ClassifiedFile[]): boolean {
  return files.some(
    (file) =>
      isCodeFile(file) ||
      isConfigFile(file) ||
      file.roles.some((role) => role !== FileRole.UNKNOWN),
  );
}

function buildAuditScanLimitations(
  files: readonly ClassifiedFile[],
  limitations: readonly string[],
): string[] {
  const result = [...limitations];

  if (!hasAnalyzableAuditSurface(files)) {
    result.unshift(
      "No analyzable application files were found, so security findings may be missing.",
    );
  }

  return result;
}

function buildAuditCommandSummary(input: {
  fileCount: number;
  findingCount: number;
  launchBlockingCount: number;
  findingGroups: AuditFindingGroup[];
  findings?: DetectionResult[];
  criticalCount?: number;
  highCount?: number;
  warningCount?: number;
  infoCount?: number;
  auditV2Contract?: AuditCommandResult["auditV2Contract"];
}): AuditCommandSummary {
  const securityScore = calculateAuditSecurityScore({
    fileCount: input.fileCount,
    findingCount: input.findingCount,
    launchBlockingCount: input.launchBlockingCount,
    findings: input.findings,
  });
  const criticalCount =
    input.criticalCount ?? countAuditFindingsBySeverity(input.findings, "critical");
  const highCount =
    input.highCount ?? countAuditFindingsBySeverity(input.findings, "high");
  const warningCount =
    input.warningCount ?? countAuditFindingsBySeverity(input.findings, "warning");
  const infoCount =
    input.infoCount ?? countAuditFindingsBySeverity(input.findings, "info");
  const findingStatusCounts = summarizeAuditFindingPresentations(
    input.findings ?? [],
  );

  return {
    securityScore,
    grade:
      input.fileCount === 0 ? "N/A" : gradeAuditSecurityScore(securityScore),
    launchReadiness: getLaunchReadinessLabel(
      input.launchBlockingCount,
      input.findingCount,
      input.fileCount,
    ),
    fileCount: input.fileCount,
    findingCount: input.findingCount,
    launchBlockingCount: input.launchBlockingCount,
    criticalCount,
    highCount,
    warningCount,
    infoCount,
    mainRiskAreaCount: input.findingGroups.length,
    confirmedFindingCount: findingStatusCounts.CONFIRMED,
    likelyFindingCount: findingStatusCounts.LIKELY,
    reviewFindingCount: findingStatusCounts.REVIEW,
    unprovenFindingCount: findingStatusCounts.UNPROVEN,
    contractCoverage: input.auditV2Contract,
  };
}

function countAuditFindingsBySeverity(
  findings: readonly DetectionResult[] | undefined,
  severity: DetectionResult["severity"],
): number {
  return (findings ?? []).filter((finding) => finding.severity === severity).length;
}

export async function runLocalAuditScan(
  options: AuditCommandOptions = {},
): Promise<AuditCommandResult> {
  const rootDir = resolveAuditRootPath(options.path);

  validateAuditRootPath(rootDir);

  const scannedFiles = await scanProject(rootDir, {
    scopePath: options.file ?? options.scopePath,
  });
  const classifiedFiles = classifyFiles(scannedFiles);

  const context: AuditContext = {
    rootDir,
    files: classifiedFiles,
    fileMap: new Map(classifiedFiles.map((file) => [file.path, file])),
  };

  const includeAuditV2 = options.auditV2 ?? true;

  if (!includeAuditV2) {
    const findingGroups: AuditFindingGroup[] = [];
    const scanLimitations = buildAuditScanLimitations(classifiedFiles, []);
    const metrics = buildAuditAccuracyMetrics({
      findings: [],
      patternIdsRun: [],
      scanLimitations,
    });

    return {
      rootDir,
      fileCount: classifiedFiles.length,
      findingCount: 0,
      launchBlockingCount: 0,
      summary: buildAuditCommandSummary({
        fileCount: classifiedFiles.length,
        findingCount: 0,
        launchBlockingCount: 0,
        findingGroups,
        findings: [],
      }),
      findingGroups,
      scanLimitations,
      metrics,
      findings: [],
    };
  }

  const contractResult = runAuditV2ContractFromContext(context, {
    includeCrossFileTaint: options.experimentalCrossFile === true,
  });
  const findings = suppressRedundantAuditFindings(
    contractResult.findings.map(toDetectionResult),
  );
  const findingGroups = groupAuditFindings(findings);
  const launchBlockingCount = findings.filter((finding) => finding.launchBlocking).length;
  const auditV2Contract = {
    patternsRun: contractResult.summary.patternsRun,
    patternIdsRun: contractResult.patternIdsRun,
    findingCount: contractResult.summary.findingCount,
    detectorErrorCount: contractResult.summary.detectorErrorCount,
  };
  const scanLimitations = buildAuditScanLimitations(
    classifiedFiles,
    contractResult.diagnostics.scanLimitations,
  );
  const metrics = buildAuditAccuracyMetrics({
    findings,
    patternIdsRun: contractResult.patternIdsRun,
    diagnostics: contractResult.diagnostics,
    scanLimitations,
  });

  return {
    rootDir,
    fileCount: classifiedFiles.length,
    findingCount: findings.length,
    launchBlockingCount,
    summary: buildAuditCommandSummary({
      fileCount: classifiedFiles.length,
      findingCount: findings.length,
      launchBlockingCount,
      findingGroups,
      findings,
      auditV2Contract,
    }),
    findingGroups,
    auditV2Contract,
    diagnostics: contractResult.diagnostics,
    scanLimitations,
    metrics,
    findings,
  };
}

function toDetectionResult(finding: AuditV2ContractFinding): DetectionResult {
  const limitationText = finding.limitations?.trim()
    ? `\n\nLimitations: ${finding.limitations.trim()}`
    : "";
  const launchBlocking =
    finding.status === "found" &&
    finding.confidence === "high" &&
    (finding.severity === "critical" || finding.severity === "high");

  return {
    patternId: finding.patternId,
    patternName: finding.patternName,
    status: finding.status,
    severity: finding.severity,
    confidence: finding.confidence,
    title: finding.patternName,
    file: finding.file,
    line: finding.line,
    whatIsWrong: finding.whatIsWrong,
    whyThisHappened: finding.whyThisHappened,
    whatToDo: finding.whatToDo.includes("Limitations:")
      ? finding.whatToDo
      : `${finding.whatToDo}${limitationText}`,
    launchBlocking,
    fingerprint:
      finding.fingerprint ??
      createAuditFindingFingerprint({
        ruleId: finding.patternId,
        file: finding.file,
        evidence: finding.evidence,
        line: finding.line,
      }),
    note: finding.evidence,
  };
}


function toPublicAuditFinding(finding: Partial<DetectionResult> & Record<string, unknown>): Record<string, unknown> {
  const presentation = describeAuditFindingForUsers({
    patternId: String(finding.patternId ?? ""),
    status: (finding.status as DetectionResult["status"]) ?? "found",
    severity: (finding.severity as DetectionResult["severity"]) ?? "info",
    confidence: (finding.confidence as DetectionResult["confidence"]) ?? "low",
    patternName: String(finding.patternName ?? ""),
    title: String(finding.title ?? ""),
    file: String(finding.file ?? ""),
    line: typeof finding.line === "number" ? finding.line : undefined,
    whatIsWrong: String(finding.whatIsWrong ?? ""),
    whyThisHappened: String(finding.whyThisHappened ?? ""),
    whatToDo: String(finding.whatToDo ?? ""),
    note: typeof finding.note === "string" ? finding.note : undefined,
  });

  return {
    title: finding.title,
    category: finding.patternName,
    status: finding.status,
    severity: finding.severity,
    confidence: finding.confidence,
    file: finding.file,
    line: finding.line,
    whatIsWrong: finding.whatIsWrong,
    whyThisHappened: finding.whyThisHappened,
    whatToDo: finding.whatToDo,
    launchBlocking: finding.launchBlocking,
    fingerprint: finding.fingerprint,
    evidence: finding.note,
    findingStatus: presentation.findingStatus,
    scoreImpact: presentation.scoreImpact,
    userFacingGroup: presentation.userFacingGroup,
    evidenceComplete: presentation.evidenceComplete,
    riskySource: presentation.riskySource,
    dangerousSink: presentation.dangerousSink,
    missingControl: presentation.missingControl,
    safePatternsChecked: presentation.safePatternsChecked,
    safePatternsFound: presentation.safePatternsFound,
    whatProcliFound: presentation.whatProcliFound,
    whyProcliBelievesThisIsReal: presentation.whyProcliBelievesThisIsReal,
    whyThisIsOnlyReview: presentation.whyThisIsOnlyReview,
    whatCouldHappen: presentation.whatCouldHappen,
    fix: presentation.fix,
    fixSteps: presentation.fixSteps,
    whatNotToDo: presentation.whatNotToDo,
    aiFixInstruction: presentation.aiFixInstruction,
    verificationSteps: presentation.verificationSteps,
  };
}

function sanitizeAuditSummary(value: string): string {
  return value.replace(/\s+across\s+P\d{2}-V2\b/g, "").replace(/\bP\d{2}-V2\b/g, "security check");
}

function toPublicAuditGroup(group: AuditFindingGroup): Record<string, unknown> {
  return {
    file: group.file,
    totalFindings: group.totalFindings,
    launchBlockingCount: group.launchBlockingCount,
    highestSeverity: group.highestSeverity,
    highestConfidence: group.highestConfidence,
    primaryFinding: toPublicAuditFinding(group.primaryFinding),
    summary: sanitizeAuditSummary(group.summary),
  };
}

function toPublicAuditScan(result: AuditCommandResult): Record<string, unknown> {
  const limitations = result.scanLimitations ?? [];
  const detectorErrorCount = result.diagnostics?.detectorErrorCount ?? 0;

  return {
    type: "audit",
    complete:
      result.fileCount > 0 && limitations.length === 0 && detectorErrorCount === 0,
    filesAnalyzed: result.fileCount,
    detectorErrorCount,
    failedDetectorIds: result.diagnostics?.failedDetectorIds,
    limitations,
  };
}

function toPublicAuditResult(result: AuditCommandResult): Record<string, unknown> {
  return {
    rootDir: result.rootDir,
    fileCount: result.fileCount,
    findingCount: result.findingCount,
    launchBlockingCount: result.launchBlockingCount,
    summary: result.summary,
    scan: toPublicAuditScan(result),
    contractCoverage: result.auditV2Contract,
    scanLimitations: result.scanLimitations,
    metrics: result.metrics,
    findingGroups: result.findingGroups.map(toPublicAuditGroup),
    findings: result.findings.map(toPublicAuditFinding),
  };
}


function assertPublicCloudOnly(options: { local?: boolean }): void {
  if (options.local === true && process.env.PROCLI_INTERNAL_LOCAL_ENGINE !== "1") {
    throw new Error(
      [
        "The public Procli beta CLI is cloud-only.",
        "",
        "Procli audit and quality engines run on Procli Cloud during beta.",
        "Please set your beta API key:",
        "",
        '  procli login',
        "",
        "Beta limits:",
        "  10 cloud scans per day",
        "  200 cloud scans per month",
      ].join("\n"),
    );
  }
}

export async function runAuditCommand(
  options: AuditCommandOptions = {},
): Promise<AuditCommandResult> {
  const rootDir = resolveAuditRootPath(options.path);

  validateAuditRootPath(rootDir);

  const shouldUseCloud =
    options.local !== true &&
    typeof process.env.PROCLI_API_KEY === "string" &&
    process.env.PROCLI_API_KEY.trim().length > 0;

  if (shouldUseCloud) {
    const response = await runCloudAnalysis(
      buildMinimalCloudRequest({
        command: "audit",
        projectRoot: rootDir,
        local: options.local === true,
      }),
    );

    console.log(JSON.stringify(response, null, 2));
    const cloudSummary = response.summary as typeof response.summary &
      Record<string, number | undefined>;

    return {
      rootDir,
      fileCount: 0,
      findingCount: response.summary.findingsCount,
      launchBlockingCount: response.summary.criticalCount + response.summary.highCount,
      summary: buildAuditCommandSummary({
        fileCount: 0,
        findingCount: response.summary.findingsCount,
        launchBlockingCount: response.summary.criticalCount + response.summary.highCount,
        criticalCount: response.summary.criticalCount,
        highCount: response.summary.highCount,
        warningCount: cloudSummary.mediumCount ?? cloudSummary.warningCount ?? 0,
        infoCount: cloudSummary.lowCount ?? cloudSummary.infoCount ?? 0,
        findingGroups: [],
      }),
      findingGroups: [],
      findings: [],
    };
  }

  const result = await runLocalAuditScan(options);

  if (options.json) {
    console.log(
      options.agentJson === true
        ? renderAgentAuditJsonReport(result, options)
        : JSON.stringify(toPublicAuditResult(result), null, 2),
    );
    return result;
  }


  console.log(formatAuditCliReport(result));

  return result;
}

export function parseAuditCommandArgs(args: string[]): AuditCommandOptions {
  const options: AuditCommandOptions = {};

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];

    if (arg === "--json") {
      options.json = true;
      continue;
    }

    if (arg === "--agent-json") {
      options.json = true;
      options.agentJson = true;
      continue;
    }

    if (arg === "--local") {
      options.local = true;
      continue;
    }

    if (arg === "--no-v2") {
      options.auditV2 = false;
      continue;
    }

    if (arg === "--v2") {
      options.auditV2 = true;
      continue;
    }

    if (arg === "--experimental-cross-file") {
      options.experimentalCrossFile = true;
      continue;
    }

    if (arg === "--path") {
      const value = args[index + 1];

      if (!value) {
        throw new Error("Missing value for --path");
      }

      options.path = value;
      index += 1;
      continue;
    }

    if (arg === "--file") {
      const value = args[index + 1];

      if (!value) {
        throw new Error("Missing value for --file");
      }

      options.file = value;
      index += 1;
      continue;
    }

    if (arg.startsWith("--path=")) {
      options.path = arg.slice("--path=".length);
      continue;
    }

    if (arg.startsWith("--file=")) {
      options.file = arg.slice("--file=".length);
      continue;
    }

    if (!arg.startsWith("-") && !options.path) {
      options.path = arg;
      continue;
    }

    throw new Error(`Unknown audit option: ${arg}`);
  }

  return options;
}

export async function runAuditCommandFromCli(args: string[]): Promise<void> {
  const options = parseAuditCommandArgs(args);
  const result = await runAuditCommand(options);

  if (result.launchBlockingCount > 0) {
    throw new Error(
      `Audit failed: ${result.launchBlockingCount} launch-blocking finding(s).`,
    );
  }
}

export function auditCommand(): Command {
  const cmd = new Command("audit");

  cmd
    .description("Audit a project using the Audit V2 contract engine.")
    .argument("[targetPath]", "Project path to audit", ".")
    .option("--path <path>", "Project path to audit")
    .option("--file <path>", "Scan one file while retaining project context")
    .option("--json", "Print JSON output", false)
    .option("--agent-json", "Print agent-oriented JSON output", false)
    .option("--no-v2", "Disable Audit V2 contract checks")
    .option("--v2", "Enable Audit V2 contract checks", true)
    .option(
      "--experimental-cross-file",
      "Accepted for compatibility; deep context decides what models are used",
      false,
    )
    .addHelpText(
      "after",
      [
        "",
        "Default behavior:",
        "  Runs local Audit V2 checks against supported project files and prints a terminal report.",
        "",
        "What audit checks:",
        "  Security-sensitive implementation risks such as auth, authorization, secrets, validation, uploads, webhooks, AI/tool abuse, and unsafe error exposure.",
        "",
        "Examples:",
        "  $ procli audit --path ./my-app",
        "  $ procli audit --path ./my-app --json",
        "",
        "Automation and exit behavior:",
        "  JSON output is parseable for automation. Findings are best-effort static signals; Procli audit does not execute penetration testing and does not prove an application is secure.",
        "",
      ].join("\n"),
    )
    .action(async (targetPath: string, opts: unknown) => {
      const parsed = opts as AuditCommandOptions;

      try {
        await runAuditCommand({
          path: parsed.path ?? targetPath,
          file: parsed.file,
          json: parsed.agentJson === true || parsed.json === true,
          agentJson: parsed.agentJson ?? false,
          local: parsed.local ?? false,
          auditV2: parsed.auditV2 ?? true,
          experimentalCrossFile: parsed.experimentalCrossFile ?? false,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`\n  Audit failed:\n  ${message}\n`);
        process.exit(1);
      }
    });

  return cmd;
}
