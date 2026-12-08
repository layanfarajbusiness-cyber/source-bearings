const CRITICAL_TEXT = "critical";

export type Severity = "critical" | "high" | "warning" | "info";

export type Confidence = "high" | "medium" | "low";

export type Finding = {
  /**
   * Unique finding id generated during assembly.
   * Example: P06-001
   */
  id: string;

  /**
   * Pattern machine name.
   * Example: user-data-no-ownership
   */
  pattern: string;

  /**
   * Security impact level.
   */
  severity: Severity;

  /**
   * How confident procli is that this is a real issue.
   */
  confidence: Confidence;

  /**
   * Short plain-language title shown in terminal output.
   */
  title: string;

  /**
   * Relative file path where the issue was found.
   */
  file: string;

  /**
   * 1-based line number.
   */
  line: number;

  /**
   * Plain-language explanation of the concrete problem.
   */
  whatIsWrong: string;

  /**
   * Mental model explanation: what the builder likely misunderstood.
   */
  whyThisHappened: string;

  /**
   * Directional fix guidance.
   * This should explain what to change, but should not auto-fix code.
   */
  whatToDo: string;

  /**
   * Whether this finding should block a public launch.
   */
  launchBlocking: boolean;
};

export function isLaunchBlockingSeverity(severity: Severity): boolean {
  return severity === CRITICAL_TEXT || severity === "high";
}

export function severityRank(severity: Severity): number {
  switch (severity) {
    case CRITICAL_TEXT:
      return 1;
    case "high":
      return 2;
    case "warning":
      return 3;
    case "info":
      return 4;
  }
}

export function confidenceRank(confidence: Confidence): number {
  switch (confidence) {
    case "high":
      return 1;
    case "medium":
      return 2;
    case "low":
      return 3;
  }
}