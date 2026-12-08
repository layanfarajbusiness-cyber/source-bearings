import { resolve } from "node:path";
import { runLocalAuditScan } from "../commands/audit.command";
import { runQualityScan } from "@procli/quality/run-quality-scan";
import { buildAiReadyReport } from "./ai-report";
import {
  countNormalizedSeverities,
  normalizeAuditFindings,
  normalizeQualityFindings,
} from "./normalize-findings";
import type {
  RunScanInput,
  RunScanResult,
  ScanMetadata,
  ScanSummary,
} from "./types";

export async function runScan(input: RunScanInput): Promise<RunScanResult> {
  const startedAt = Date.now();
  const repoPath = resolve(input.repoPath);
  const scannedAt = new Date().toISOString();

  if (input.scanType === "security") {
    const auditResult = await runLocalAuditScan({
      path: repoPath,
      auditV2: true,
    });
    const findings = normalizeAuditFindings(auditResult.findings);
    const summary = buildSummary({
      findings,
      filesScanned: auditResult.fileCount,
    });
    const metadata = buildMetadata({
      scannedAt,
      startedAt,
      sourceEngine: "audit-v2",
      limitations: [
        "Runs the local Audit V2 contract engine only.",
        "Does not clone repositories, authenticate users, or call cloud services.",
      ],
    });

    return {
      scanType: input.scanType,
      repoPath,
      branch: input.branch,
      summary,
      findings,
      aiReport: buildAiReadyReport({
        request: { ...input, repoPath },
        scannedAt,
        summary,
        findings,
      }),
      metadata,
    };
  }

  const qualityReport = await runQualityScan({
    rootPath: repoPath,
    options: {
      includeRawFindings: true,
      failOn: "none",
    },
  });
  const findings = normalizeQualityFindings(qualityReport.findings);
  const summary = buildSummary({
    findings,
    filesScanned: qualityReport.summary.filesScanned,
    score: qualityReport.summary.overallScore,
    grade: qualityReport.summary.grade,
  });
  const metadata = buildMetadata({
    scannedAt,
    startedAt,
    sourceEngine: "quality",
    limitations: [
      "Runs the local quality engine only.",
      "Does not clone repositories, authenticate users, or call cloud services.",
    ],
  });

  return {
    scanType: input.scanType,
    repoPath,
    branch: input.branch,
    summary,
    findings,
    aiReport: buildAiReadyReport({
      request: { ...input, repoPath },
      scannedAt,
      summary,
      findings,
    }),
    metadata,
  };
}

function buildSummary(input: {
  findings: RunScanResult["findings"];
  filesScanned: number;
  score?: number;
  grade?: string;
}): ScanSummary {
  return {
    totalFindings: input.findings.length,
    ...countNormalizedSeverities(input.findings),
    filesScanned: input.filesScanned,
    score: input.score,
    grade: input.grade,
  };
}

function buildMetadata(input: {
  scannedAt: string;
  startedAt: number;
  sourceEngine: ScanMetadata["sourceEngine"];
  limitations: string[];
}): ScanMetadata {
  return {
    schemaVersion: "1.0.0",
    scannedAt: input.scannedAt,
    durationMs: Date.now() - input.startedAt,
    sourceEngine: input.sourceEngine,
    limitations: input.limitations,
  };
}
