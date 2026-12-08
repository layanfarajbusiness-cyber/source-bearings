import type { ScanTarget } from "../scan-target";

export type ProcliCommand = "audit" | "quality" | "manifest";

export type ProcliSeverity = "low" | "medium" | "high" | "critical";

export type ProcliConfidence = "low" | "medium" | "high";

export type ProcliAnalysisFile = {
  path: string;
  language?: string;
  content?: string;
  sizeBytes: number;
};

export type ProcliAnalysisRequest = {
  command: ProcliCommand;
  cliVersion: string;
  payloadVersion: "1";
  project: {
    name?: string;
    rootPath?: string;
    framework?: string;
    packageManager?: string;
  };
  files: ProcliAnalysisFile[];
  options: {
    ci?: boolean;
    local?: boolean;
    maxFindings?: number;
    target?: ScanTarget;
  };
};

export type ProcliFinding = {
  id: string;
  engine: ProcliCommand;
  severity: ProcliSeverity;
  title: string;
  message: string;
  file?: string;
  line?: number;
  recommendation?: string;
  confidence?: ProcliConfidence;
  launchBlocking?: boolean;
  evidence?: string;
  fingerprint?: string;
  fingerprints?: string[];
};

export type ProcliAnalysisResponse = {
  summary: {
    risk: ProcliSeverity;
    findingsCount: number;
    criticalCount: number;
    highCount: number;
    mediumCount: number;
    lowCount: number;
  };
  findings: ProcliFinding[];
  pagination?: {
    total: number;
    returned: number;
    truncated: boolean;
  };
  scan?: Record<string, unknown>;
  contractCoverage?: Record<string, unknown>;
  scanLimitations?: string[];
  metrics?: Record<string, unknown>;
  terminalReport?: string;
  serverBuild?: string;
  metadata?: {
    requestedScope?: ScanTarget;
    resolvedCommitSha?: string;
    filesDiscovered?: number;
    filesEligible?: number;
    filesScanned?: number;
    filesSkipped?: number;
    bytesScanned?: number;
    durationMs?: number;
    partialAnalysis?: boolean;
    unavailableChecks?: string[];
    warnings?: Array<{
      code: string;
      message: string;
      path?: string;
    }>;
  };
};
