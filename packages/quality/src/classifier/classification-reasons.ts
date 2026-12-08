import type {
  FileClassification,
  FileClassificationConfidence,
  FileClassificationReason,
  FileClassificationReasonKind,
  FileClassificationSignal,
  FileLayer,
  FileLanguage,
  FileRole,
  FileRuntime,
} from "./file-classification.types";
const POSSIBLE_TEXT = "possible";
const FALLBACK_TEXT = "fallback";
const OVERRIDE_TEXT = "override";
const CONFIRMED_TEXT = "confirmed";
const INFERENCE_TEXT = "inference";

export type ClassificationReasonInput = {
  kind?: FileClassificationReasonKind;
  message: string;
  confidence?: FileClassificationConfidence;
  evidence?: string;
};

export type ClassificationReasonGroup = {
  key: string;
  reasons: FileClassificationReason[];
  count: number;
};

export type ClassificationReasonSummary = {
  totalReasons: number;
  signalReasons: number;
  inferenceReasons: number;
  fallbackReasons: number;
  overrideReasons: number;
  confirmedReasons: number;
  likelyReasons: number;
  possibleReasons: number;
  hasFallbackReason: boolean;
  hasOverrideReason: boolean;
  strongestConfidence: FileClassificationConfidence;
};

export function createClassificationReason(
  input: ClassificationReasonInput,
): FileClassificationReason {
  return {
    kind: normalizeReasonKind(input.kind ?? "signal"),
    message: normalizeText(input.message),
    confidence: normalizeConfidence(input.confidence ?? POSSIBLE_TEXT),
    evidence:
      input.evidence === undefined
        ? undefined
        : normalizeText(input.evidence).slice(0, 240),
  };
}

export function createSignalClassificationReason(
  signal: FileClassificationSignal,
): FileClassificationReason {
  return createClassificationReason({
    kind: "signal",
    message: signal.reason,
    confidence: signal.confidence,
    evidence: signal.matchedText,
  });
}

export function createInferenceClassificationReason(input: {
  role: FileRole;
  layer: FileLayer;
  runtime: FileRuntime;
  language: FileLanguage;
  confidence?: FileClassificationConfidence;
  evidence?: string;
}): FileClassificationReason {
  return createClassificationReason({
    kind: INFERENCE_TEXT,
    message: `Classified as role=${input.role}, layer=${input.layer}, runtime=${input.runtime}, language=${input.language}.`,
    confidence: input.confidence ?? "likely",
    evidence: input.evidence ?? "classification-inference",
  });
}

export function createFallbackClassificationReason(
  filePath: string,
): FileClassificationReason {
  return createClassificationReason({
    kind: FALLBACK_TEXT,
    message: `No strong classification signal was found for ${normalizePath(filePath)}.`,
    confidence: POSSIBLE_TEXT,
    evidence: "classification-fallback",
  });
}

export function createOverrideClassificationReason(input: {
  field: string;
  value: string;
  evidence?: string;
}): FileClassificationReason {
  return createClassificationReason({
    kind: OVERRIDE_TEXT,
    message: `Classification override applied: ${input.field}=${input.value}.`,
    confidence: CONFIRMED_TEXT,
    evidence: input.evidence ?? "manual-override",
  });
}

export function buildClassificationReasons(input: {
  signals?: FileClassificationSignal[];
  role: FileRole;
  layer: FileLayer;
  runtime: FileRuntime;
  language: FileLanguage;
  fallbackFilePath?: string;
  overrides?: Array<{
    field: string;
    value: string;
    evidence?: string;
  }>;
}): FileClassificationReason[] {
  const signals = input.signals ?? [];
  const reasons: FileClassificationReason[] = signals.map(
    createSignalClassificationReason,
  );

  if (signals.length === 0 && input.fallbackFilePath) {
    reasons.push(createFallbackClassificationReason(input.fallbackFilePath));
  }

  reasons.push(
    createInferenceClassificationReason({
      role: input.role,
      layer: input.layer,
      runtime: input.runtime,
      language: input.language,
      confidence: inferReasonConfidenceFromSignals(signals),
    }),
  );

  for (const override of input.overrides ?? []) {
    reasons.push(createOverrideClassificationReason(override));
  }

  return dedupeClassificationReasons(reasons).sort(compareClassificationReasons);
}

export function normalizeClassificationReason(
  reason: FileClassificationReason,
): FileClassificationReason {
  return createClassificationReason({
    kind: reason.kind,
    message: reason.message,
    confidence: reason.confidence,
    evidence: reason.evidence,
  });
}

export function normalizeClassificationReasons(
  reasons: FileClassificationReason[],
): FileClassificationReason[] {
  return dedupeClassificationReasons(
    reasons.map(normalizeClassificationReason),
  ).sort(compareClassificationReasons);
}

export function dedupeClassificationReasons(
  reasons: FileClassificationReason[],
): FileClassificationReason[] {
  const seen = new Set<string>();
  const output: FileClassificationReason[] = [];

  for (const rawReason of reasons) {
    const reason = normalizeClassificationReason(rawReason);

    if (!reason.message) {
      continue;
    }

    const key = [
      reason.kind,
      reason.message,
      reason.confidence,
      reason.evidence ?? "",
    ].join(":");

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    output.push(reason);
  }

  return output;
}

export function compareClassificationReasons(
  left: FileClassificationReason,
  right: FileClassificationReason,
): number {
  return (
    confidenceRank(right.confidence) - confidenceRank(left.confidence) ||
    reasonKindRank(right.kind) - reasonKindRank(left.kind) ||
    left.message.localeCompare(right.message) ||
    (left.evidence ?? "").localeCompare(right.evidence ?? "")
  );
}

export function summarizeClassificationReasons(
  reasons: FileClassificationReason[],
): ClassificationReasonSummary {
  const normalized = normalizeClassificationReasons(reasons);

  return {
    totalReasons: normalized.length,
    signalReasons: countReasonKind(normalized, "signal"),
    inferenceReasons: countReasonKind(normalized, INFERENCE_TEXT),
    fallbackReasons: countReasonKind(normalized, FALLBACK_TEXT),
    overrideReasons: countReasonKind(normalized, OVERRIDE_TEXT),
    confirmedReasons: countConfidence(normalized, CONFIRMED_TEXT),
    likelyReasons: countConfidence(normalized, "likely"),
    possibleReasons: countConfidence(normalized, POSSIBLE_TEXT),
    hasFallbackReason: normalized.some((reason) => reason.kind === FALLBACK_TEXT),
    hasOverrideReason: normalized.some((reason) => reason.kind === OVERRIDE_TEXT),
    strongestConfidence: getStrongestReasonConfidence(normalized),
  };
}

export function summarizeClassificationReasonForFile(
  classification: FileClassification,
): ClassificationReasonSummary {
  return summarizeClassificationReasons(classification.reasons);
}

export function getReasonsByKind(
  reasons: FileClassificationReason[],
  kind: FileClassificationReasonKind,
): FileClassificationReason[] {
  return normalizeClassificationReasons(reasons).filter(
    (reason) => reason.kind === kind,
  );
}

export function getReasonsByConfidence(
  reasons: FileClassificationReason[],
  confidence: FileClassificationConfidence,
): FileClassificationReason[] {
  return normalizeClassificationReasons(reasons).filter(
    (reason) => reason.confidence === confidence,
  );
}

export function getStrongestReason(
  reasons: FileClassificationReason[],
): FileClassificationReason | undefined {
  return normalizeClassificationReasons(reasons)[0];
}

export function getStrongestReasonConfidence(
  reasons: FileClassificationReason[],
): FileClassificationConfidence {
  const strongest = getStrongestReason(reasons);

  return strongest?.confidence ?? POSSIBLE_TEXT;
}

export function hasClassificationReasonKind(
  reasons: FileClassificationReason[],
  kind: FileClassificationReasonKind,
): boolean {
  return reasons.some((reason) => reason.kind === kind);
}

export function hasConfirmedClassificationReason(
  reasons: FileClassificationReason[],
): boolean {
  return reasons.some((reason) => reason.confidence === CONFIRMED_TEXT);
}

export function hasFallbackClassificationReason(
  reasons: FileClassificationReason[],
): boolean {
  return hasClassificationReasonKind(reasons, FALLBACK_TEXT);
}

export function hasOverrideClassificationReason(
  reasons: FileClassificationReason[],
): boolean {
  return hasClassificationReasonKind(reasons, OVERRIDE_TEXT);
}

export function groupClassificationReasonsByKind(
  reasons: FileClassificationReason[],
): ClassificationReasonGroup[] {
  return groupClassificationReasons(reasons, (reason) => reason.kind);
}

export function groupClassificationReasonsByConfidence(
  reasons: FileClassificationReason[],
): ClassificationReasonGroup[] {
  return groupClassificationReasons(reasons, (reason) => reason.confidence);
}

export function formatClassificationReason(
  reason: FileClassificationReason,
): string {
  const normalized = normalizeClassificationReason(reason);
  const evidence = normalized.evidence ? ` Evidence: ${normalized.evidence}.` : "";

  return `[${normalized.confidence}] ${normalized.kind}: ${normalized.message}${evidence}`;
}

export function formatClassificationReasons(
  reasons: FileClassificationReason[],
): string {
  return normalizeClassificationReasons(reasons)
    .map(formatClassificationReason)
    .join("\n");
}

export function reasonsFromSignals(
  signals: FileClassificationSignal[],
): FileClassificationReason[] {
  return normalizeClassificationReasons(signals.map(createSignalClassificationReason));
}

export function mergeClassificationReasons(
  ...reasonGroups: FileClassificationReason[][]
): FileClassificationReason[] {
  return normalizeClassificationReasons(reasonGroups.flat());
}

export function inferReasonConfidenceFromSignals(
  signals: FileClassificationSignal[],
): FileClassificationConfidence {
  if (signals.some((signal) => signal.confidence === CONFIRMED_TEXT)) {
    return CONFIRMED_TEXT;
  }

  if (signals.some((signal) => signal.confidence === "likely")) {
    return "likely";
  }

  return POSSIBLE_TEXT;
}

function groupClassificationReasons(
  reasons: FileClassificationReason[],
  getKey: (reason: FileClassificationReason) => string,
): ClassificationReasonGroup[] {
  const groups = new Map<string, FileClassificationReason[]>();

  for (const reason of normalizeClassificationReasons(reasons)) {
    const key = getKey(reason);
    groups.set(key, [...(groups.get(key) ?? []), reason]);
  }

  return [...groups.entries()]
    .map(([key, groupReasons]) => ({
      key,
      reasons: groupReasons.sort(compareClassificationReasons),
      count: groupReasons.length,
    }))
    .sort((left, right) => right.count - left.count || left.key.localeCompare(right.key));
}

function countReasonKind(
  reasons: FileClassificationReason[],
  kind: FileClassificationReasonKind,
): number {
  return reasons.filter((reason) => reason.kind === kind).length;
}

function countConfidence(
  reasons: FileClassificationReason[],
  confidence: FileClassificationConfidence,
): number {
  return reasons.filter((reason) => reason.confidence === confidence).length;
}

function normalizeReasonKind(
  value: unknown,
): FileClassificationReasonKind {
  if (
    typeof value === "string" &&
    ["signal", INFERENCE_TEXT, FALLBACK_TEXT, OVERRIDE_TEXT, "unknown"].includes(value)
  ) {
    return value as FileClassificationReasonKind;
  }

  return "unknown";
}

function normalizeConfidence(
  value: unknown,
): FileClassificationConfidence {
  if (
    typeof value === "string" &&
    [CONFIRMED_TEXT, "likely", POSSIBLE_TEXT].includes(value)
  ) {
    return value as FileClassificationConfidence;
  }

  return POSSIBLE_TEXT;
}

function reasonKindRank(kind: FileClassificationReasonKind): number {
  const rank: Record<FileClassificationReasonKind, number> = {
    override: 5,
    signal: 4,
    inference: 3,
    fallback: 2,
    unknown: 0,
  };

  return rank[kind];
}

function confidenceRank(confidence: FileClassificationConfidence): number {
  const rank: Record<FileClassificationConfidence, number> = {
    confirmed: 3,
    likely: 2,
    possible: 1,
  };

  return rank[confidence];
}

function normalizeText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function normalizePath(filePath: string): string {
  return filePath
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\.\//, "")
    .trim();
}