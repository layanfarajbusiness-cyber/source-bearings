import type { ClassifiedFile } from "../types/file-role";
import type { AuditV2DeepAnalysisContext } from "../deep-analysis/deep-analysis-context";
import type { AuditV2PatternId, AuditV2Severity } from "./pattern-registry";

export type AuditV2DetectionStatus = "found" | "not_found" | "low_confidence";

export type AuditV2DetectionResult = {
  status: AuditV2DetectionStatus;
  patternId: AuditV2PatternId;
  severity?: AuditV2Severity;
  line: number;
  confidence: "high" | "medium" | "low";
  evidence?: string;
};

export type AuditV2PatternDetector = {
  patternId: AuditV2PatternId;
  detect: (
    file: ClassifiedFile,
    projectFiles?: ClassifiedFile[],
    deepContext?: AuditV2DeepAnalysisContext,
  ) => AuditV2DetectionResult[];
};

export type AuditV2FindingDraft = {
  patternId: AuditV2PatternId;
  severity: AuditV2Severity;
  confidence: "high" | "medium" | "low";
  title: string;
  file: string;
  line: number;
  evidence?: string;
  whatIsWrong: string;
  whyThisHappened: string;
  whatToDo: string;
  limitations: string;
  launchBlocking: boolean;
};
