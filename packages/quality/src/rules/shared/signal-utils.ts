export type SignalLocationLike = {
  line?: number;
  column?: number;
};

export function firstSignalLocation<T extends SignalLocationLike>(
  signals: T[],
): {
  startLine?: number;
  startColumn?: number;
} {
  const firstSignal = signals.find(
    (signal) => typeof signal.line === "number" || typeof signal.column === "number",
  );

  return {
    startLine: firstSignal?.line,
    startColumn: firstSignal?.column,
  };
}

export function uniqueSorted<T extends string>(values: T[]): T[] {
  return [...new Set(values.filter(Boolean))].sort((left, right) =>
    left.localeCompare(right),
  );
}


export type EvidenceSignal = {
  evidence: string;
  line: number;
  filePath?: string;
};

export function buildEvidenceFromSignals(
  signals: EvidenceSignal[],
  limit = 6,
): string[] {
  return signals
    .slice(0, Math.max(1, limit))
    .map((signal) => `${signal.evidence} Line ${signal.line}.`);
}

export function buildCrossFileEvidenceFromSignals(
  signals: EvidenceSignal[],
  limit = 6,
): string[] {
  return signals
    .slice(0, Math.max(1, limit))
    .map((signal) => {
      const location = signal.filePath
        ? `${signal.filePath}:${signal.line}`
        : `Line ${signal.line}`;

      return `${signal.evidence} ${location}.`;
    });
}
