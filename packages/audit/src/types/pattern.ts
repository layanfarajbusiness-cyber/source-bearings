import type { AuditContext } from "./audit-context";
import type { ClassifiedFile, FileRole } from "./file-role";
import type { Confidence, Severity } from "./finding";

export type DetectionStatus = "found" | "not_found" | "low_confidence";

export type DetectionResult = {
  /**
   * Pattern id.
   * Example: P06
   */
  patternId: string;

  /**
   * Pattern machine name.
   * Example: user-data-no-ownership
   */
  patternName: string;

  /**
   * Whether the pattern was detected.
   */
  status: DetectionStatus;

  /**
   * Security impact level.
   */
  severity: Severity;

  /**
   * Confidence of the detection.
   */
  confidence: Confidence;

  /**
   * Short plain-language finding title.
   */
  title: string;

  /**
   * Relative file path.
   */
  file: string;

  /**
   * 1-based line number.
   */
  line: number;

  /**
   * Plain-language explanation of the issue.
   */
  whatIsWrong: string;

  /**
   * Mental model explanation.
   */
  whyThisHappened: string;

  /**
   * Directional fix guidance.
   */
  whatToDo: string;

  /**
   * Whether this issue should block launch.
   */
  launchBlocking: boolean;

  /**
   * Stable internal identifier used for audit review/calibration tracking.
   * This is separate from public display IDs such as SEC-001.
   */
  fingerprint?: string;

  /**
   * Optional note for medium/low confidence findings.
   */
  note?: string;
};

export type Pattern = {
  /**
   * Stable pattern id.
   * Example: P06
   */
  id: string;

  /**
   * Machine-readable pattern name.
   * Example: user-data-no-ownership
   */
  name: string;

  /**
   * Human-readable terminal title.
   */
  title: string;

  /**
   * Default severity for this pattern.
   */
  severity: Severity;

  /**
   * File roles this pattern should run against.
   */
  appliesToRoles: FileRole[];

  /**
   * Detect dangerous pattern presence and safety pattern absence.
   *
   * Important:
   * - Must never throw intentionally.
   * - Must never mutate files.
   * - Must never print output.
   * - Must never expose full secrets.
   */
  detect: (file: ClassifiedFile, context: AuditContext) => DetectionResult[];

  /**
   * Default explanation used by the assembler/reporter.
   */
  whatIsWrong: string;

  /**
   * Explains the likely mental model failure.
   */
  whyThisHappened: string;

  /**
   * Directional fix guidance, not an automatic fix.
   */
  whatToDo: string;

  /**
   * What this pattern cannot prove or may miss.
   */
  limitations: string;
};

export function createNotFoundResult(
  pattern: Pattern,
  file: ClassifiedFile,
): DetectionResult {
  return {
    patternId: pattern.id,
    patternName: pattern.name,
    status: "not_found",
    severity: pattern.severity,
    confidence: "low",
    title: pattern.title,
    file: file.path,
    line: 1,
    whatIsWrong: pattern.whatIsWrong,
    whyThisHappened: pattern.whyThisHappened,
    whatToDo: pattern.whatToDo,
    launchBlocking: false,
  };
}
