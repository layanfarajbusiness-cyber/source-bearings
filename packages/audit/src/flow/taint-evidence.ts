import type { TaintFlow, TaintPropagation, TaintSink, TaintSource } from "./taint";
import { formatTaintedVariable } from "./taint";

export function formatTaintEvidencePath(flow: TaintFlow): string[] {
  return [
    formatSource(flow.source),
    ...flow.propagations.map(formatPropagation),
    formatSink(flow.sink),
  ];
}

function formatSource(source: TaintSource): string {
  return `Source ${source.filePath}:${source.line} ${formatTaintedVariable(source)} (${source.kind})`;
}

function formatPropagation(propagation: TaintPropagation): string {
  const from = propagation.fromVariable;
  const to = formatTaintedVariable({
    variableName: propagation.toVariable,
    propertyPath: propagation.propertyPath,
  });

  return `Flow ${propagation.filePath}:${propagation.line} ${from} -> ${to}`;
}

function formatSink(sink: TaintSink): string {
  return `Sink ${sink.filePath}:${sink.line} ${formatTaintedVariable(sink)} (${sink.kind})`;
}
