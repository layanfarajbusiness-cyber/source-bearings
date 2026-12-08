import type { QualityReport } from "../quality-result";
import type { QualitySubscores } from "../scoring/scoring.types";
import { buildProjectProfileFromParsedFiles } from "../project-profile-from-parsed-files";

function createZeroQualitySubscores(): QualitySubscores {
  return {
    architecture: 0,
    configuration: 0,
    maintainability: 0,
    performance: 0,
    testing: 0,
    typeSafety: 0,
    uiQuality: 0,
    dataApiQuality: 0,
  };
}

export function buildScanBlockedReport(input: {
  rootPath: string;
  scannedAt: string;
  durationMs: number;
  reason: string;
}): QualityReport {
  const subscores = createZeroQualitySubscores();
  const project = buildProjectProfileFromParsedFiles([], input.rootPath);

  return {
    tool: "procli-quality",
    version: "0.1.0",
    schemaVersion: "1.0.0",
    scannedAt: input.scannedAt,
    project: {
      ...project,
      riskLevel: "high",
      summary: "Quality scan was blocked before project analysis.",
    },
    summary: {
      overallScore: 0,
      grade: "F",
      criticalCount: 0,
      warningCount: 0,
      infoCount: 0,
      totalFindings: 0,
      filesScanned: 0,
      filesSkipped: 0,
      linesAnalyzed: 0,
      subscores,
    },
    findings: [],
    groupedFindings: [],
    skippedFiles: [],
    recommendations: [],
    baseline: undefined,
    errors: [input.reason],
    warnings: [],
    metadata: {
      durationMs: input.durationMs,
      configPath: undefined,
      baselineUsed: false,
      baselinePath: undefined,
      parserErrors: 0,
      ruleErrors: 0,
      unsupportedFiles: 0,
    },
  };
}

export function buildConfigFailureReport(input: {
  rootPath: string;
  scannedAt: string;
  durationMs: number;
  errors: string[];
  warnings: string[];
}): QualityReport {
  const subscores = createZeroQualitySubscores();
  const project = buildProjectProfileFromParsedFiles([], input.rootPath);

  return {
    tool: "procli-quality",
    version: "0.1.0",
    schemaVersion: "1.0.0",
    scannedAt: input.scannedAt,
    project: {
      ...project,
      riskLevel: "high",
      summary: "Quality scan was blocked because the quality configuration is invalid.",
    },
    summary: {
      overallScore: 0,
      grade: "F",
      criticalCount: 0,
      warningCount: 0,
      infoCount: 0,
      totalFindings: 0,
      filesScanned: 0,
      filesSkipped: 0,
      linesAnalyzed: 0,
      subscores,
    },
    findings: [],
    groupedFindings: [],
    skippedFiles: [],
    recommendations: [],
    baseline: undefined,
    errors: [...input.errors],
    warnings: [...input.warnings],
    metadata: {
      durationMs: input.durationMs,
      configPath: undefined,
      baselineUsed: false,
      baselinePath: undefined,
      parserErrors: 0,
      ruleErrors: 0,
      unsupportedFiles: 0,
    },
  };
}
