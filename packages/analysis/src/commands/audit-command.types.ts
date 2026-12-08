/**
 * The public shape of an audit run.
 *
 * These live apart from `audit.command.ts` because report renderers need the
 * result type while the command needs the renderers. Declaring the contract in
 * its own module lets both sides depend on the shape without depending on each
 * other.
 */
import type { AuditV2RunDiagnostics } from "@procli/audit/contract-runner";
import type { AuditAccuracyMetrics } from "@procli/audit/metrics/accuracy-metrics";
import type { AuditFindingGroup } from "@procli/audit/reporting/finding-groups";
import type { DetectionResult } from "@procli/audit/types/pattern";

export type AuditCommandOptions = {
  path?: string;
  file?: string;
  scopePath?: string;
  json?: boolean;
  agentJson?: boolean;
  local?: boolean;
  auditV2?: boolean;
  experimentalCrossFile?: boolean;
};

export type AuditCommandResult = {
  rootDir: string;
  fileCount: number;
  findingCount: number;
  launchBlockingCount: number;
  summary?: AuditCommandSummary;
  findingGroups: AuditFindingGroup[];
  auditV2Contract?: {
    patternsRun: number;
    patternIdsRun: string[];
    findingCount: number;
    detectorErrorCount?: number;
  };
  diagnostics?: AuditV2RunDiagnostics;
  scanLimitations?: string[];
  metrics?: AuditAccuracyMetrics;
  findings: DetectionResult[];
};

export type AuditCommandSummary = {
  securityScore: number;
  grade: string;
  launchReadiness: string;
  fileCount: number;
  findingCount: number;
  launchBlockingCount: number;
  criticalCount: number;
  highCount: number;
  warningCount: number;
  infoCount: number;
  mainRiskAreaCount: number;
  confirmedFindingCount?: number;
  likelyFindingCount?: number;
  reviewFindingCount?: number;
  unprovenFindingCount?: number;
  contractCoverage?: AuditCommandResult["auditV2Contract"];
};
