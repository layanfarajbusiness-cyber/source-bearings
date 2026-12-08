import type { DetectionResult } from "../types/pattern";
import type { Confidence, Severity } from "../types/finding";
import {
  formatTaintedVariable,
  type TaintFlow,
  type TaintSeverity,
  type TaintConfidence,
} from "../flow/taint";

export type V2FindingInput = {
  patternId: string;
  patternName: string;
  title: string;
  filePath: string;
  line: number;
  severity: Severity;
  confidence: Confidence;
  whatIsWrong: string;
  whyThisHappened: string;
  whatToDo: string;
  launchBlocking?: boolean;
  note?: string;
};

export type V2FlowFindingInput = {
  patternId: string;
  patternName: string;
  title: string;
  filePath: string;
  flow: TaintFlow;
  whatIsWrong?: string;
  whyThisHappened: string;
  whatToDo: string;
  launchBlocking?: boolean;
  note?: string;
};

export function createV2DetectionResult(
  input: V2FindingInput,
): DetectionResult {
  return {
    patternId: input.patternId,
    patternName: input.patternName,
    status: input.confidence === "low" ? "low_confidence" : "found",
    severity: input.severity,
    confidence: input.confidence,
    title: input.title,
    file: input.filePath,
    line: input.line,
    whatIsWrong: input.whatIsWrong,
    whyThisHappened: input.whyThisHappened,
    whatToDo: input.whatToDo,
    launchBlocking:
      isLaunchBlocking(input.severity, input.confidence) &&
      (input.launchBlocking ?? true),
    note: input.note,
  };
}

export function createDetectionResultFromTaintFlow(
  input: V2FlowFindingInput,
): DetectionResult {
  const severity = mapTaintSeverity(input.flow.severity);
  const confidence = mapTaintConfidence(input.flow.confidence);

  return createV2DetectionResult({
    patternId: input.patternId,
    patternName: input.patternName,
    title: input.title,
    filePath: input.filePath,
    line: input.flow.sink.line,
    severity,
    confidence,
    whatIsWrong: input.whatIsWrong ?? buildFlowWhatIsWrong(input.flow),
    whyThisHappened: input.whyThisHappened,
    whatToDo: input.whatToDo,
    launchBlocking:
      isLaunchBlocking(severity, confidence) && (input.launchBlocking ?? true),
    note: input.note ?? buildFlowEvidenceNote(input.flow),
  });
}

export function buildFlowWhatIsWrong(flow: TaintFlow): string {
  const source = formatTaintedVariable(flow.source);
  const sink = formatTaintedVariable(flow.sink);
  const propagationText = formatPropagationChain(flow);

  return [
    `User-controlled input from ${source} reaches ${flow.sink.kind}.`,
    propagationText
      ? `Observed flow: ${propagationText}.`
      : `Observed flow: ${source} → ${sink}.`,
    `Risk category: ${flow.riskKind}.`,
  ].join(" ");
}

export function buildFlowEvidenceNote(flow: TaintFlow): string {
  const source = formatTaintedVariable(flow.source);
  const sink = formatTaintedVariable(flow.sink);
  const propagationText = formatPropagationChain(flow);

  const evidence = [
    `Source line ${flow.source.line}: ${trimEvidence(flow.source.text)}`,
  ];

  for (const propagation of flow.propagations) {
    evidence.push(
      `Flow line ${propagation.line}: ${trimEvidence(propagation.text)}`,
    );
  }

  evidence.push(`Sink line ${flow.sink.line}: ${trimEvidence(flow.sink.text)}`);

  const summary = propagationText
    ? `Flow: ${propagationText}`
    : `Flow: ${source} → ${sink}`;

  return `${summary}\n${evidence.join("\n")}`;
}

export function formatPropagationChain(flow: TaintFlow): string {
  const source = formatTaintedVariable(flow.source);
  const sink = formatTaintedVariable(flow.sink);

  if (flow.propagations.length === 0) {
    return `${source} → ${sink}`;
  }

  const chain = [source];

  for (const propagation of flow.propagations) {
    chain.push(propagation.toVariable);
  }

  chain.push(sink);

  return dedupeConsecutive(chain).join(" → ");
}

export function mapTaintSeverity(severity: TaintSeverity): Severity {
  switch (severity) {
    case "critical":
      return "critical";

    case "high":
      return "high";

    case "warning":
      return "warning";

    case "info":
      return "info";
  }
}

export function mapTaintConfidence(confidence: TaintConfidence): Confidence {
  switch (confidence) {
    case "high":
      return "high";

    case "medium":
      return "medium";

    case "low":
      return "low";
  }
}

export function isLaunchBlocking(
  severity: Severity,
  confidence: Confidence,
): boolean {
  return confidence === "high" && (severity === "critical" || severity === "high");
}

function trimEvidence(text: string): string {
  const compact = text.replace(/\s+/g, " ").trim();

  if (compact.length <= 180) {
    return compact;
  }

  return `${compact.slice(0, 177)}...`;
}

function dedupeConsecutive(values: string[]): string[] {
  const result: string[] = [];

  for (const value of values) {
    if (result.at(-1) === value) {
      continue;
    }

    result.push(value);
  }

  return result;
}
