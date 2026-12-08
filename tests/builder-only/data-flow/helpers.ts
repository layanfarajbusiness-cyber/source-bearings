import type {
  DataFlowDto,
  DataFlowOperation,
  DataFlowStepDto,
  DataFlowValueDto,
} from '@procli/contracts';

/** Every step of one operation, in source order. */
export function stepsOf(flow: DataFlowDto, operation: DataFlowOperation): DataFlowStepDto[] {
  return flow.steps.filter((step) => step.operation === operation);
}

/** The one step of an operation, or a failure that says what was there instead. */
export function onlyStep(flow: DataFlowDto, operation: DataFlowOperation): DataFlowStepDto {
  const found = stepsOf(flow, operation);
  if (found.length !== 1) {
    throw new Error(
      `expected exactly one ${operation} step, found ${String(found.length)}. Operations present: ${[
        ...new Set(flow.steps.map((step) => step.operation)),
      ].join(', ')}`,
    );
  }
  return found[0] as DataFlowStepDto;
}

export function valuesById(flow: DataFlowDto): Map<string, DataFlowValueDto> {
  return new Map(flow.values.map((value) => [value.id, value]));
}

/** The names of the values a step takes in. */
export function inputNames(flow: DataFlowDto, step: DataFlowStepDto): string[] {
  const values = valuesById(flow);
  return step.inputValueIds.map((id) => values.get(id)?.name ?? id).sort();
}

/** The names of the values a step produces. */
export function outputNames(flow: DataFlowDto, step: DataFlowStepDto): string[] {
  const values = valuesById(flow);
  return step.outputValueIds.map((id) => values.get(id)?.name ?? id).sort();
}

/** Every mapping in the flow, flattened, with its step. */
export function mappings(flow: DataFlowDto): {
  step: DataFlowStepDto;
  mapping: DataFlowStepDto['mappings'][number];
}[] {
  return flow.steps.flatMap((step) => step.mappings.map((mapping) => ({ step, mapping })));
}

/**
 * Whether the flow can get from one value to another by following mappings.
 *
 * This is the question a reader asks — "did my email reach the database?" — and
 * it is deliberately asked over the *mappings* rather than over the steps: a
 * chain of steps proves only that things happened in order, while a chain of
 * mappings proves the value moved.
 */
export function lineageReaches(
  flow: DataFlowDto,
  fromName: string,
  toName: string,
): boolean {
  const values = valuesById(flow);
  const byName = (name: string): string[] =>
    flow.values.filter((value) => value.name === name).map((value) => value.id);

  const forward = new Map<string, Set<string>>();
  const link = (from: string, to: string): void => {
    const existing = forward.get(from);
    if (existing) existing.add(to);
    else forward.set(from, new Set([to]));
  };

  for (const { mapping } of mappings(flow)) {
    // A mapping whose result was not established is not a link. Following it
    // would treat an unopened helper as the identity function.
    if (mapping.kind === 'UNKNOWN') continue;
    for (const input of mapping.inputValueIds) {
      for (const output of mapping.outputValueIds) link(input, output);
    }
  }

  // A value that records where it could have come from is also a link, because
  // a rename and a property read are lineage without being a mapping.
  for (const value of flow.values) {
    for (const origin of value.candidateOriginValueIds ?? []) link(origin, value.id);
  }

  const targets = new Set(byName(toName));
  const seen = new Set<string>();
  const queue = [...byName(fromName)];

  while (queue.length > 0) {
    const current = queue.shift() as string;
    if (targets.has(current)) return true;
    if (seen.has(current)) continue;
    seen.add(current);
    for (const next of forward.get(current) ?? []) queue.push(next);
  }

  void values;
  return false;
}
