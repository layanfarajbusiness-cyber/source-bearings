import type { ClassifiedFile } from "./types/file-role";
import {
  auditV2PatternDetectors,
  getRegisteredAuditV2DetectorIds,
} from "./patterns/pattern-detector-registry";
import { createAuditV2DeepAnalysisContext } from "./deep-analysis/deep-analysis-context";
import { createAuditFindingFingerprint } from "./findings/fingerprint";
import type { AuditV2PatternDetector } from "./patterns/detector-contract";
import {
  getAuditV2PatternContract,
  type AuditV2Confidence,
  type AuditV2PatternId,
  type AuditV2Severity,
} from "./patterns/pattern-registry";

export type AuditV2ContractFindingStatus = "found" | "low_confidence";

export type AuditV2ContractFinding = {
  status: AuditV2ContractFindingStatus;
  patternId: AuditV2PatternId;
  patternName: string;
  severity: AuditV2Severity;
  confidence: AuditV2Confidence;
  file: string;
  line: number;
  evidence: string;
  whatIsWrong: string;
  whyThisHappened: string;
  whatToDo: string;
  limitations: string;
  fingerprint: string;
};

export type AuditV2ContractSummary = {
  fileCount: number;
  patternsRun: number;
  findingCount: number;
  criticalCount: number;
  highCount: number;
  warningCount: number;
  infoCount: number;
  detectorErrorCount: number;
};

export type AuditV2DetectorError = {
  patternId: AuditV2PatternId;
  file: string;
  message: string;
};

export type AuditV2RunDiagnostics = {
  rootDir: string;
  includeCrossFileTaint: boolean;
  crossFileTaintFlowCount: number;
  detectorErrorCount: number;
  failedDetectorIds: AuditV2PatternId[];
  detectorErrors: AuditV2DetectorError[];
  scanLimitations: string[];
};

export type AuditV2ContractRunResult = {
  findings: AuditV2ContractFinding[];
  summary: AuditV2ContractSummary;
  patternIdsRun: AuditV2PatternId[];
  diagnostics: AuditV2RunDiagnostics;
};

export type AuditV2ContractRunOptions = {
  rootDir?: string;
  includeCrossFileTaint?: boolean;
  detectors?: readonly AuditV2PatternDetector[];
};

export function runAuditV2ContractDetectors(
  files: ClassifiedFile[],
  options: AuditV2ContractRunOptions = {},
): AuditV2ContractRunResult {
  const findings: AuditV2ContractFinding[] = [];
  const detectorErrors: AuditV2DetectorError[] = [];
  const detectors = options.detectors ?? auditV2PatternDetectors;
  const patternIdsRun = detectors.map((detector) => detector.patternId);
  if (!options.detectors) {
    const registeredDetectorIds = getRegisteredAuditV2DetectorIds();
    if (registeredDetectorIds.join("\n") !== patternIdsRun.join("\n")) {
      throw new Error(
        "Audit V2 detector execution order drifted from the registered detector ids.",
      );
    }
  }
  const deepContext = createAuditV2DeepAnalysisContext(files, {
    rootDir: options.rootDir,
    includeCrossFileTaint: options.includeCrossFileTaint === true,
  });

  for (const detector of detectors) {
    const contract = getAuditV2PatternContract(detector.patternId);

    for (const file of files) {
      if (
        typeof file.content !== "string" ||
        file.content.trim().length === 0
      ) {
        continue;
      }

      try {
        const rawFindings = detector
          .detect(file, files, deepContext)
          .filter(isReportableContractFinding);

        for (const rawFinding of rawFindings) {
          findings.push({
            status: rawFinding.status,
            patternId: rawFinding.patternId,
            patternName: contract.patternName,
            severity: rawFinding.severity ?? contract.severity,
            confidence: rawFinding.confidence,
            file: file.path,
            line: rawFinding.line,
            evidence: rawFinding.evidence ?? "",
            whatIsWrong: contract.whatIsWrong,
            whyThisHappened: contract.whyThisHappened,
            whatToDo: contract.whatToDo,
            limitations: contract.limitations,
            fingerprint: createAuditFindingFingerprint({
              ruleId: rawFinding.patternId,
              file: file.path,
              rootDir: deepContext.rootDir,
              evidence: rawFinding.evidence ?? "",
              line: rawFinding.line,
            }),
          });
        }
      } catch (error) {
        detectorErrors.push({
          patternId: detector.patternId,
          file: file.path,
          message: safeDetectorErrorMessage(error, deepContext.rootDir),
        });
      }
    }
  }

  const sortedFindings = sortContractFindings(dedupeContractFindings(findings));
  const diagnostics = buildDiagnostics({
    rootDir: deepContext.rootDir,
    includeCrossFileTaint: options.includeCrossFileTaint === true,
    crossFileTaintFlowCount: deepContext.crossFileTaint.length,
    detectorErrors,
  });

  return {
    findings: sortedFindings,
    patternIdsRun,
    diagnostics,
    summary: {
      fileCount: files.length,
      patternsRun: patternIdsRun.length,
      findingCount: sortedFindings.length,
      criticalCount: sortedFindings.filter(
        (finding) => finding.severity === "critical",
      ).length,
      highCount: sortedFindings.filter((finding) => finding.severity === "high")
        .length,
      warningCount: sortedFindings.filter(
        (finding) => finding.severity === "warning",
      ).length,
      infoCount: sortedFindings.filter((finding) => finding.severity === "info")
        .length,
      detectorErrorCount: diagnostics.detectorErrorCount,
    },
  };
}

function isReportableContractFinding(rawFinding: {
  status: string;
  patternId: AuditV2PatternId;
  confidence: AuditV2Confidence;
  line: number;
  severity?: AuditV2Severity;
  evidence?: string;
}): rawFinding is {
  status: AuditV2ContractFindingStatus;
  patternId: AuditV2PatternId;
  confidence: AuditV2Confidence;
  line: number;
  severity?: AuditV2Severity;
  evidence?: string;
} {
  return (
    rawFinding.status === "found" || rawFinding.status === "low_confidence"
  );
}

function dedupeContractFindings(
  findings: AuditV2ContractFinding[],
): AuditV2ContractFinding[] {
  const seen = new Set<string>();
  const deduped: AuditV2ContractFinding[] = [];

  for (const finding of findings) {
    const key = [
      finding.patternId,
      finding.file,
      finding.line,
      finding.evidence,
    ].join("::");

    if (seen.has(key)) continue;

    seen.add(key);
    deduped.push(finding);
  }

  return deduped;
}

function sortContractFindings(
  findings: AuditV2ContractFinding[],
): AuditV2ContractFinding[] {
  return [...findings].sort(
    (a, b) =>
      severityScore(b.severity) - severityScore(a.severity) ||
      confidenceScore(b.confidence) - confidenceScore(a.confidence) ||
      a.file.localeCompare(b.file) ||
      a.line - b.line ||
      a.patternId.localeCompare(b.patternId),
  );
}

function buildDiagnostics(input: {
  rootDir: string;
  includeCrossFileTaint: boolean;
  crossFileTaintFlowCount: number;
  detectorErrors: AuditV2DetectorError[];
}): AuditV2RunDiagnostics {
  const failedDetectorIds = [
    ...new Set(input.detectorErrors.map((error) => error.patternId)),
  ].sort();
  const detectorErrorCount = input.detectorErrors.length;

  return {
    rootDir: input.rootDir,
    includeCrossFileTaint: input.includeCrossFileTaint,
    crossFileTaintFlowCount: input.crossFileTaintFlowCount,
    detectorErrorCount,
    failedDetectorIds,
    detectorErrors: input.detectorErrors,
    scanLimitations:
      detectorErrorCount > 0
        ? [
            `${detectorErrorCount} detector failure(s) were recorded; findings may be missing for affected audit rules.`,
          ]
        : [],
  };
}

function safeDetectorErrorMessage(error: unknown, rootDir: string): string {
  const raw =
    error instanceof Error && error.message.trim().length > 0
      ? error.message
      : String(error);
  const normalizedRoot = rootDir.replace(/\\/g, "/");
  const redacted = raw
    .split(rootDir)
    .join("<audit-root>")
    .split(normalizedRoot)
    .join("<audit-root>")
    .replace(/[A-Za-z]:[\\/][^\s"'`)]+/g, "<path>")
    .replace(/\/(?:[^/\s"'`)]+\/){2,}[^/\s"'`)]+/g, "<path>")
    .replace(/\s+/g, " ")
    .trim();

  return redacted.length > 0 ? redacted.slice(0, 240) : "Detector failed";
}

function severityScore(severity: AuditV2Severity): number {
  switch (severity) {
    case "critical":
      return 4;
    case "high":
      return 3;
    case "warning":
      return 2;
    case "info":
      return 1;
  }
}

function confidenceScore(confidence: AuditV2Confidence): number {
  switch (confidence) {
    case "high":
      return 3;
    case "medium":
      return 2;
    case "low":
      return 1;
  }
}
