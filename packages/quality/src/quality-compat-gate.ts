const CRITICAL_TEXT = "critical";
type Severity = "critical" | "warning" | "info";
type FailOnSeverity = Severity | "none";

type QualityCompatGateInput = {
  failOn?: FailOnSeverity;
  failOnSeverity?: FailOnSeverity;
  minScore?: number;
};

function asCompatRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}


function getFindings(result: Record<string, unknown>): Array<Record<string, unknown>> {
  return Array.isArray(result.findings) ? (result.findings as Array<Record<string, unknown>>) : [];
}

function normalizeSeverity(value: unknown): Severity | undefined {
  if (value === CRITICAL_TEXT || value === "warning" || value === "info") return value;
  if (typeof value !== "string") return undefined;

  const lower = value.toLowerCase();
  if (lower === CRITICAL_TEXT || lower === "warning" || lower === "info") return lower;

  return undefined;
}

function severityRank(severity: Severity): number {
  if (severity === CRITICAL_TEXT) return 3;
  if (severity === "warning") return 2;
  return 1;
}

function hasFailingFinding(
  findings: Array<Record<string, unknown>>,
  failOnSeverity: FailOnSeverity,
): boolean {
  if (failOnSeverity === "none") return false;

  const threshold = severityRank(failOnSeverity);

  return findings.some((finding) => {
    const severity = normalizeSeverity(finding.severity);
    return severity ? severityRank(severity) >= threshold : false;
  });
}

function getScore(result: Record<string, unknown>): number | undefined {
  const score = asCompatRecord(result.score);

  for (const candidate of [
    result.overallScore,
    result.healthScore,
    score.overall,
    score.overallScore,
    score.value,
  ]) {
    if (typeof candidate === "number" && Number.isFinite(candidate)) {
      return candidate;
    }
  }

  return undefined;
}

function computeExitState(
  result: Record<string, unknown>,
  input: QualityCompatGateInput,
): { ok: boolean; exitCode: number } {
  if (typeof result.ok === "boolean" && typeof result.exitCode === "number") {
    return {
      ok: result.ok,
      exitCode: result.exitCode,
    };
  }

  const failOnSeverity = input.failOnSeverity ?? input.failOn ?? CRITICAL_TEXT;

  if (failOnSeverity !== "none") {
    if (hasFailingFinding(getFindings(result), failOnSeverity)) {
      return { ok: false, exitCode: 1 };
    }
  }

  if (typeof input.minScore === "number") {
    const score = getScore(result);
    if (typeof score === "number" && score < input.minScore) {
      return { ok: false, exitCode: 1 };
    }
  }

  return { ok: true, exitCode: 0 };
}

export {
  computeExitState,
  severityRank,
};
