export type ProcliScanType = "security" | "quality";

export type NormalizedSeverity = "critical" | "high" | "medium" | "low" | "info";

export type NormalizedConfidence = "high" | "medium" | "low";

export type RunScanInput = {
  repoPath: string;
  scanType: ProcliScanType;
  branch?: string;
  exclusions?: string[];
  limits?: {
    maxFiles?: number;
    maxFileSizeBytes?: number;
    timeoutMs?: number;
  };
};

export type ScanSummary = {
  totalFindings: number;
  criticalCount: number;
  highCount: number;
  mediumCount: number;
  lowCount: number;
  infoCount: number;
  filesScanned: number;
  score?: number;
  grade?: string;
};

export type NormalizedFinding = {
  id: string;
  title: string;
  severity: NormalizedSeverity;
  category: string;
  scanType: ProcliScanType;
  filePath?: string;
  lineStart?: number;
  lineEnd?: number;
  evidence?: string;
  explanation: string;
  recommendedFix: string;
  confidence?: NormalizedConfidence;
  ruleId?: string;
};

export type AiReadyReport = {
  schemaVersion: string;
  repoContext: {
    repoPath: string;
    branch?: string;
    scannedAt: string;
  };
  scanSummary: ScanSummary;
  fixOrder: string[];
  findings: NormalizedFinding[];
  aiInstructions: string[];
  acceptanceChecks: string[];
  doNotDo: string[];
};

export type ScanMetadata = {
  schemaVersion: string;
  scannedAt: string;
  durationMs: number;
  sourceEngine: "audit-v2" | "quality";
  limitations: string[];
};

export type RunScanResult = {
  scanType: ProcliScanType;
  repoPath: string;
  branch?: string;
  summary: ScanSummary;
  findings: NormalizedFinding[];
  aiReport: AiReadyReport;
  metadata: ScanMetadata;
};
