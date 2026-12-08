const COMPLETED_WITH_WARNINGS_MESSAGE = "completed-with-warnings";
const COMPLETED_TEXT = "completed";
const THRESHOLD_11 = 11;
const THRESHOLD_12 = 12;
const THRESHOLD_99 = 99;

export type ScanStatsStatus =
  | "not-started"
  | "running"
  | "completed"
  | "completed-with-warnings"
  | "failed";

export type ScanStatsPhase =
  | "config"
  | "ignore"
  | "discovery"
  | "classification"
  | "parsing"
  | "profiling"
  | "graph-building"
  | "rule-execution"
  | "normalization"
  | "scoring"
  | "rendering"
  | "output"
  | "unknown";

export type ScanStatsTiming = {
  startedAt?: string;
  completedAt?: string;
  durationMs: number;
};

export type ScanPhaseStats = ScanStatsTiming & {
  phase: ScanStatsPhase;
  status: ScanStatsStatus;
  itemCount: number;
  warningCount: number;
  errorCount: number;
};

export type ScanFileStats = {
  discoveredFiles: number;
  includedFiles: number;
  skippedFiles: number;
  parsedFiles: number;
  erroredFiles: number;
  generatedFiles: number;
  binaryFiles: number;
  tooLargeFiles: number;
  totalBytes: number;
  totalLines: number;
  totalNonEmptyLines: number;
};

export type ScanRuleStats = {
  registeredRules: number;
  enabledRules: number;
  disabledRules: number;
  executedRules: number;
  skippedRules: number;
  erroredRules: number;
  findingsProduced: number;
};

export type ScanFindingStats = {
  totalFindings: number;
  criticalFindings: number;
  warningFindings: number;
  infoFindings: number;
  confirmedFindings: number;
  likelyFindings: number;
  possibleFindings: number;
  dedupedFindings: number;
  removedDuplicateFindings: number;
};

export type ScanOutputStats = {
  renderedFormats: string[];
  writtenFiles: string[];
  failedWrites: number;
};

export type ScanStats = ScanStatsTiming & {
  status: ScanStatsStatus;
  rootPath: string;
  phases: ScanPhaseStats[];
  files: ScanFileStats;
  rules: ScanRuleStats;
  findings: ScanFindingStats;
  output: ScanOutputStats;
  warnings: string[];
  errors: string[];
  summary: string;
};

export type CreateScanStatsInput = {
  rootPath?: string;
  startedAt?: string;
};

export type UpdateScanStatsInput = Partial<
  Omit<
    ScanStats,
    | "phases"
    | "files"
    | "rules"
    | "findings"
    | "output"
    | "warnings"
    | "errors"
    | "summary"
  >
> & {
  phases?: ScanPhaseStats[];
  files?: Partial<ScanFileStats>;
  rules?: Partial<ScanRuleStats>;
  findings?: Partial<ScanFindingStats>;
  output?: Partial<ScanOutputStats>;
  warnings?: string[];
  errors?: string[];
};

export function createScanStats(input: CreateScanStatsInput = {}): ScanStats {
  const startedAt = input.startedAt ?? new Date().toISOString();

  return {
    status: "not-started",
    rootPath: normalizePath(input.rootPath ?? "."),
    startedAt,
    completedAt: undefined,
    durationMs: 0,
    phases: [],
    files: createEmptyScanFileStats(),
    rules: createEmptyScanRuleStats(),
    findings: createEmptyScanFindingStats(),
    output: createEmptyScanOutputStats(),
    warnings: [],
    errors: [],
    summary: "Scan has not started.",
  };
}

export function startScanStats(
  stats: ScanStats,
  startedAt = new Date().toISOString(),
): ScanStats {
  return {
    ...stats,
    status: "running",
    startedAt,
    completedAt: undefined,
    durationMs: 0,
    summary: "Scan is running.",
  };
}

export function completeScanStats(
  stats: ScanStats,
  completedAt = new Date().toISOString(),
): ScanStats {
  const status: ScanStatsStatus =
    stats.errors.length > 0
      ? "failed"
      : stats.warnings.length > 0
        ? COMPLETED_WITH_WARNINGS_MESSAGE
        : COMPLETED_TEXT;

  const nextStats: ScanStats = {
    ...stats,
    status,
    completedAt,
    durationMs: calculateDurationMs(stats.startedAt, completedAt),
  };

  return {
    ...nextStats,
    summary: buildScanStatsSummary(nextStats),
  };
}

export function failScanStats(
  stats: ScanStats,
  error: string,
  completedAt = new Date().toISOString(),
): ScanStats {
  const nextStats: ScanStats = {
    ...stats,
    status: "failed",
    completedAt,
    durationMs: calculateDurationMs(stats.startedAt, completedAt),
    errors: mergeStringArrays([...stats.errors, error]),
  };

  return {
    ...nextStats,
    summary: buildScanStatsSummary(nextStats),
  };
}

export function updateScanStats(
  stats: ScanStats,
  input: UpdateScanStatsInput,
): ScanStats {
  const nextStats: ScanStats = {
    ...stats,
    ...input,
    rootPath: input.rootPath ? normalizePath(input.rootPath) : stats.rootPath,
    phases: input.phases
      ? mergeScanPhaseStats(stats.phases, input.phases)
      : stats.phases,
    files: {
      ...stats.files,
      ...(input.files ?? {}),
    },
    rules: {
      ...stats.rules,
      ...(input.rules ?? {}),
    },
    findings: {
      ...stats.findings,
      ...(input.findings ?? {}),
    },
    output: {
      ...stats.output,
      ...(input.output ?? {}),
      renderedFormats: mergeStringArrays([
        ...stats.output.renderedFormats,
        ...(input.output?.renderedFormats ?? []),
      ]),
      writtenFiles: mergeStringArrays([
        ...stats.output.writtenFiles,
        ...(input.output?.writtenFiles ?? []),
      ]),
    },
    warnings: mergeStringArrays([
      ...stats.warnings,
      ...(input.warnings ?? []),
    ]),
    errors: mergeStringArrays([
      ...stats.errors,
      ...(input.errors ?? []),
    ]),
  };

  return {
    ...nextStats,
    summary: buildScanStatsSummary(nextStats),
  };
}

export function addScanPhase(
  stats: ScanStats,
  phase: ScanPhaseStats,
): ScanStats {
  return updateScanStats(stats, {
    phases: [phase],
  });
}

export function startScanPhase(
  phase: ScanStatsPhase,
  input: {
    itemCount?: number;
    startedAt?: string;
  } = {},
): ScanPhaseStats {
  return {
    phase,
    status: "running",
    startedAt: input.startedAt ?? new Date().toISOString(),
    completedAt: undefined,
    durationMs: 0,
    itemCount: input.itemCount ?? 0,
    warningCount: 0,
    errorCount: 0,
  };
}

export function completeScanPhase(
  phaseStats: ScanPhaseStats,
  input: {
    completedAt?: string;
    itemCount?: number;
    warningCount?: number;
    errorCount?: number;
  } = {},
): ScanPhaseStats {
  const completedAt = input.completedAt ?? new Date().toISOString();
  const errorCount = input.errorCount ?? phaseStats.errorCount;
  const warningCount = input.warningCount ?? phaseStats.warningCount;

  return {
    ...phaseStats,
    status:
      errorCount > 0
        ? "failed"
        : warningCount > 0
          ? COMPLETED_WITH_WARNINGS_MESSAGE
          : COMPLETED_TEXT,
    completedAt,
    durationMs: calculateDurationMs(phaseStats.startedAt, completedAt),
    itemCount: input.itemCount ?? phaseStats.itemCount,
    warningCount,
    errorCount,
  };
}

export function summarizeScanStats(stats: ScanStats): string {
  return buildScanStatsSummary(stats);
}

export function createEmptyScanFileStats(): ScanFileStats {
  return {
    discoveredFiles: 0,
    includedFiles: 0,
    skippedFiles: 0,
    parsedFiles: 0,
    erroredFiles: 0,
    generatedFiles: 0,
    binaryFiles: 0,
    tooLargeFiles: 0,
    totalBytes: 0,
    totalLines: 0,
    totalNonEmptyLines: 0,
  };
}

export function createEmptyScanRuleStats(): ScanRuleStats {
  return {
    registeredRules: 0,
    enabledRules: 0,
    disabledRules: 0,
    executedRules: 0,
    skippedRules: 0,
    erroredRules: 0,
    findingsProduced: 0,
  };
}

export function createEmptyScanFindingStats(): ScanFindingStats {
  return {
    totalFindings: 0,
    criticalFindings: 0,
    warningFindings: 0,
    infoFindings: 0,
    confirmedFindings: 0,
    likelyFindings: 0,
    possibleFindings: 0,
    dedupedFindings: 0,
    removedDuplicateFindings: 0,
  };
}

export function createEmptyScanOutputStats(): ScanOutputStats {
  return {
    renderedFormats: [],
    writtenFiles: [],
    failedWrites: 0,
  };
}

export function buildFileStatsFromEntries(
  entries: Array<{
    status?: string;
    sizeBytes?: number;
    lineCount?: number;
    nonEmptyLineCount?: number;
    isGenerated?: boolean;
    isBinary?: boolean;
    isTooLarge?: boolean;
  }>,
): ScanFileStats {
  return {
    discoveredFiles: entries.length,
    includedFiles: entries.filter((entry) => entry.status === "included").length,
    skippedFiles: entries.filter((entry) => entry.status === "skipped").length,
    parsedFiles: entries.filter((entry) => entry.status === "included").length,
    erroredFiles: entries.filter((entry) => entry.status === "read-error").length,
    generatedFiles: entries.filter((entry) => entry.isGenerated).length,
    binaryFiles: entries.filter((entry) => entry.isBinary).length,
    tooLargeFiles: entries.filter((entry) => entry.isTooLarge).length,
    totalBytes: sumNumbers(entries.map((entry) => entry.sizeBytes)),
    totalLines: sumNumbers(entries.map((entry) => entry.lineCount)),
    totalNonEmptyLines: sumNumbers(
      entries.map((entry) => entry.nonEmptyLineCount),
    ),
  };
}

export function buildFindingStatsFromFindings(
  findings: Array<{
    severity?: string;
    confidence?: string;
  }>,
  input: {
    dedupedFindings?: number;
    removedDuplicateFindings?: number;
  } = {},
): ScanFindingStats {
  return {
    totalFindings: findings.length,
    criticalFindings: findings.filter((finding) => finding.severity === "critical")
      .length,
    warningFindings: findings.filter((finding) => finding.severity === "warning")
      .length,
    infoFindings: findings.filter((finding) => finding.severity === "info").length,
    confirmedFindings: findings.filter(
      (finding) => finding.confidence === "confirmed",
    ).length,
    likelyFindings: findings.filter((finding) => finding.confidence === "likely")
      .length,
    possibleFindings: findings.filter(
      (finding) => finding.confidence === "possible",
    ).length,
    dedupedFindings: input.dedupedFindings ?? findings.length,
    removedDuplicateFindings: input.removedDuplicateFindings ?? 0,
  };
}

export function hasScanErrors(stats: ScanStats): boolean {
  return stats.errors.length > 0 || stats.status === "failed";
}

export function hasScanWarnings(stats: ScanStats): boolean {
  return stats.warnings.length > 0;
}

export function getFailedScanPhases(stats: ScanStats): ScanPhaseStats[] {
  return stats.phases.filter((phase) => phase.status === "failed");
}

export function getSlowScanPhases(
  stats: ScanStats,
  thresholdMs = 1_000,
): ScanPhaseStats[] {
  return stats.phases.filter((phase) => phase.durationMs >= thresholdMs);
}

function mergeScanPhaseStats(
  existing: ScanPhaseStats[],
  incoming: ScanPhaseStats[],
): ScanPhaseStats[] {
  const byPhase = new Map<ScanStatsPhase, ScanPhaseStats>();

  for (const phase of [...existing, ...incoming]) {
    const previous = byPhase.get(phase.phase);

    if (!previous || phase.durationMs >= previous.durationMs) {
      byPhase.set(phase.phase, phase);
    }
  }

  return [...byPhase.values()].sort(compareScanPhases);
}

function compareScanPhases(
  left: ScanPhaseStats,
  right: ScanPhaseStats,
): number {
  return (
    phaseRank(left.phase) - phaseRank(right.phase) ||
    left.phase.localeCompare(right.phase)
  );
}

function phaseRank(phase: ScanStatsPhase): number {
  const rank: Record<ScanStatsPhase, number> = {
    config: 1,
    ignore: 2,
    discovery: 3,
    classification: 4,
    parsing: 5,
    profiling: 6,
    "graph-building": 7,
    "rule-execution": 8,
    normalization: 9,
    scoring: 10,
    rendering: THRESHOLD_11,
    output: THRESHOLD_12,
    unknown: THRESHOLD_99,
  };

  return rank[phase];
}

function buildScanStatsSummary(stats: ScanStats): string {
  return [
    `Status: ${stats.status}.`,
    `Root: ${stats.rootPath}.`,
    `Duration: ${stats.durationMs}ms.`,
    `Files: ${stats.files.includedFiles}/${stats.files.discoveredFiles} included.`,
    `Parsed: ${stats.files.parsedFiles}.`,
    `Rules: ${stats.rules.executedRules}/${stats.rules.enabledRules} executed.`,
    `Findings: ${stats.findings.totalFindings} total, ${stats.findings.criticalFindings} critical, ${stats.findings.warningFindings} warning, ${stats.findings.infoFindings} info.`,
    `Warnings: ${stats.warnings.length}.`,
    `Errors: ${stats.errors.length}.`,
  ].join(" ");
}

function calculateDurationMs(
  startedAt: string | undefined,
  completedAt: string | undefined,
): number {
  if (!startedAt || !completedAt) {
    return 0;
  }

  const started = Date.parse(startedAt);
  const completed = Date.parse(completedAt);

  if (!Number.isFinite(started) || !Number.isFinite(completed)) {
    return 0;
  }

  return Math.max(0, completed - started);
}

function sumNumbers(values: Array<number | undefined>): number {
  return values.reduce<number>((total, value) => {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return total;
    }

    return total + value;
  }, 0);
}

function mergeStringArrays(values: string[]): string[] {
  return [...new Set(values.map(normalizeText).filter(Boolean))].sort((left, right) =>
    left.localeCompare(right),
  );
}

function normalizeText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\.\//, "").trim();
}