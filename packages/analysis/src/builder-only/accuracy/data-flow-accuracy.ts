/**
 * Measuring whether a traced flow tells the truth, and how much of the truth
 * it tells.
 *
 * Both numbers are gated, per dimension, and the reason is the same one the
 * graph harness beside this file exists for: **a walk that establishes nothing
 * has perfect precision.** It asserts no false step because it asserts no
 * step, and under a precision-only gate it scores 1.00 and ships. For data
 * flow the failure is even quieter than for the graph — a flow with one input
 * and no steps still renders as a page with a diagram on it.
 *
 * So a scenario that expected a database write and found none fails however
 * clean its precision is, and two dimensions are reported as raw counts rather
 * than as ratios because a ratio hides them: how many steps were invented, and
 * how many were silently dropped. Neither is allowed to be non-zero.
 *
 * Expectations are written as identities rather than counts, in a notation an
 * owner can read against the fixture beside it:
 *
 *     'FORM_FIELD email'                 an input that must be found
 *     'NORMALIZATION rawEmail.trim()'    a transformation, by what the source wrote
 *     'DATABASE_CREATE orders'           a write, by entity
 *     'email -> customer_email'          a field that must reach a column
 *     '?money-lib'                       a boundary that must stay unresolved
 *
 * Counting would say a flow has three transformations. Naming says which
 * three, which is the only version that catches a walk that found the right
 * number of the wrong things.
 */
import type { DataFlowDto, DataFlowValueDto } from '@procli/contracts';

export interface DataFlowAccuracyBucket {
  readonly expected: number;
  readonly found: number;
  readonly truePositive: number;
  /** Something the corpus said must not be there, and that was asserted. */
  readonly falsePositive: number;
  readonly falseNegative: number;
  /** TP / (TP + FP), and 1 when nothing was asserted. Never gated alone. */
  readonly precision: number;
  /** TP / (TP + FN), and 1 when nothing was expected. Gated. */
  readonly recall: number;
}

export type DataFlowDimension =
  | 'INPUTS'
  | 'VALIDATIONS'
  | 'TRANSFORMATIONS'
  | 'CALLS'
  | 'LINEAGE'
  | 'STORES'
  | 'OUTPUTS'
  | 'UNRESOLVED';

export const DATA_FLOW_DIMENSIONS = [
  'INPUTS',
  'VALIDATIONS',
  'TRANSFORMATIONS',
  'CALLS',
  'LINEAGE',
  'STORES',
  'OUTPUTS',
  'UNRESOLVED',
] as const satisfies readonly DataFlowDimension[];

export interface DataFlowExpectation {
  /**
   * The dimensions whose lists below name *everything* the flow should have.
   *
   * Precision is only as strong as this. A dimension left out of here is
   * scored against its `absent` list alone, so the number it produces says
   * "we did not make the mistakes we predicted" rather than "we asserted
   * nothing the source does not support". Naming a dimension here makes every
   * unexpected finding count against it.
   */
  readonly exhaustive?: readonly DataFlowDimension[];
  /** Inputs, as `SOURCE technicalName`. */
  readonly inputs?: readonly string[];
  /** Inputs that must NOT be reported. */
  readonly absentInputs?: readonly string[];
  /** Validations, by the symbol the source writes: `CheckoutSchema.parse`. */
  readonly validations?: readonly string[];
  readonly absentValidations?: readonly string[];
  /** Transformations, as `OPERATION symbol`. */
  readonly transformations?: readonly string[];
  readonly absentTransformations?: readonly string[];
  /** Calls, as `OPERATION symbol`. */
  readonly calls?: readonly string[];
  /**
   * Calls that must NOT be asserted.
   *
   * An imported-but-never-called helper belongs here: it is in the file, it is
   * not invoked, and a flow that shows it as a step has invented a thing a
   * person would go looking for.
   */
  readonly absentCalls?: readonly string[];
  /** Field lineage, as `fromName -> toName`. */
  readonly lineage?: readonly string[];
  /** Lineage that must NOT be claimed — two values that merely share a name. */
  readonly absentLineage?: readonly string[];
  /** Store operations, as `OPERATION entity`. */
  readonly stores?: readonly string[];
  readonly absentStores?: readonly string[];
  /** End points, by terminal kind. */
  readonly outputs?: readonly string[];
  readonly absentOutputs?: readonly string[];
  /** Literals that must remain unresolved, without the `?`. */
  readonly unresolved?: readonly string[];
}

export interface DataFlowScenario {
  readonly id: string;
  /** What this scenario is for, in words an owner reviewing it can check. */
  readonly description: string;
  /** The substring that identifies the flow, as the catalogue names it. */
  readonly flow: string;
  readonly expect: DataFlowExpectation;
}

export interface DataFlowScenarioScore {
  readonly id: string;
  readonly description: string;
  readonly offences: readonly string[];
  readonly buckets: Readonly<Record<DataFlowDimension, DataFlowAccuracyBucket>>;
  /** Steps the corpus said must not exist, that were asserted anyway. */
  readonly inventedSteps: number;
  /** Steps the corpus expected that are nowhere in the flow. */
  readonly droppedSteps: number;
}

export interface DataFlowCorpusScore {
  readonly scenarios: readonly DataFlowScenarioScore[];
  readonly overall: Readonly<Record<DataFlowDimension, DataFlowAccuracyBucket>>;
  readonly inventedSteps: number;
  readonly droppedSteps: number;
  readonly offences: readonly string[];
}

/* ----------------------------------------------------------------- reading */

function inputIdentities(flow: DataFlowDto): string[] {
  return flow.inputs.map((input) => `${input.source} ${input.technicalName}`);
}

function validationIdentities(flow: DataFlowDto): string[] {
  return flow.steps
    .filter((step) => step.operation === 'VALIDATION')
    .map((step) => step.technicalSymbol ?? step.label);
}

const TRANSFORM_OPERATIONS = new Set([
  'PARSING',
  'NORMALIZATION',
  'FILTERING',
  'MAPPING',
  'AGGREGATION',
  'CALCULATION',
  'FORMATTING',
  'OBJECT_CONSTRUCTION',
  'OBJECT_MERGE',
  'FIELD_RENAME',
  'SERIALIZATION',
  'DESERIALIZATION',
]);

const CALL_OPERATIONS = new Set([
  'FUNCTION_CALL',
  'SERVER_ACTION',
  'ROUTE_HANDLER',
  'SERVICE_CALL',
  'INTERNAL_API_CALL',
  'EXTERNAL_API_CALL',
  'UNRESOLVED_TRANSFORMATION',
  'EXTERNAL_BOUNDARY',
]);

function transformationIdentities(flow: DataFlowDto): string[] {
  return flow.steps
    .filter((step) => TRANSFORM_OPERATIONS.has(step.operation))
    .map((step) => `${step.operation} ${step.technicalSymbol ?? step.label}`);
}

function callIdentities(flow: DataFlowDto): string[] {
  return flow.steps.filter((step) => CALL_OPERATIONS.has(step.operation)).map((step) =>
    // A call that leaves the repository is identified by where it goes, not by
    // the expression that sends it there: a `fetch` with options inline is a
    // hundred characters of source, and a corpus entry nobody can read is a
    // corpus entry nobody checks.
    step.externalTarget !== undefined
      ? `${step.operation} ${step.externalTarget}`
      : `${step.operation} ${step.technicalSymbol ?? step.label}`,
  );
}

function storeIdentities(flow: DataFlowDto): string[] {
  return flow.steps
    .filter((step) => step.store !== undefined)
    .map((step) => `${step.operation} ${step.store?.entityName ?? 'unknown'}`);
}

function outputIdentities(flow: DataFlowDto): string[] {
  return [...new Set(flow.terminals.map((terminal) => terminal.kind))];
}

function unresolvedIdentities(flow: DataFlowDto): string[] {
  return [
    ...new Set([
      ...flow.unresolved.map((entry) => entry.target).filter((target): target is string => !!target),
      ...flow.steps
        .map((step) => step.unresolvedTarget)
        .filter((target): target is string => !!target),
      // `externalTarget` is deliberately not here. It names a boundary the
      // walk *resolved* - the host a `fetch` addresses, the package a call
      // leaves through - and counting it as unresolved let this dimension be
      // satisfied by a destination that was established. Unresolved means not
      // established; a step that is both (an opaque call into a named
      // package) already contributes through `unresolvedTarget`.
    ]),
  ];
}

/**
 * Whether a value reaches another by following what the flow recorded.
 *
 * Over mappings *and* recorded origins, because a rename and a property read
 * are lineage without being a mapping — and the question a reader asks ("did
 * my email reach the database?") does not care which of the two moved it.
 */
export function lineageReaches(flow: DataFlowDto, fromName: string, toName: string): boolean {
  const forward = new Map<string, Set<string>>();

  const link = (from: string, to: string): void => {
    const existing = forward.get(from);
    if (existing) existing.add(to);
    else forward.set(from, new Set([to]));
  };

  for (const step of flow.steps) {
    for (const mapping of step.mappings) {
      // A mapping whose result was not established is not a link. Following it
      // would treat an unopened helper as the identity function, which is the
      // one thing an unknown transformation must never be read as.
      if (mapping.kind === 'UNKNOWN') continue;
      for (const input of mapping.inputValueIds) {
        for (const output of mapping.outputValueIds) link(input, output);
      }
    }
  }
  for (const value of flow.values) {
    for (const origin of value.candidateOriginValueIds ?? []) link(origin, value.id);
  }

  const named = (name: string): DataFlowValueDto[] =>
    flow.values.filter((value) => value.name === name);

  const targets = new Set(named(toName).map((value) => value.id));
  if (targets.size === 0) return false;

  const seen = new Set<string>();
  const queue = named(fromName).map((value) => value.id);

  while (queue.length > 0) {
    const current = queue.shift() as string;
    if (targets.has(current)) return true;
    if (seen.has(current)) continue;
    seen.add(current);
    for (const next of forward.get(current) ?? []) queue.push(next);
  }

  return false;
}

/* ----------------------------------------------------------------- scoring */

const EMPTY_BUCKET: DataFlowAccuracyBucket = {
  expected: 0,
  found: 0,
  truePositive: 0,
  falsePositive: 0,
  falseNegative: 0,
  precision: 1,
  recall: 1,
};

function score(input: {
  readonly expected: readonly string[];
  readonly found: readonly string[];
  readonly forbidden: readonly string[];
  /**
   * Whether `expected` names *everything* this dimension should contain.
   *
   * This is what makes precision mean what the word means. Without it, the
   * only thing that can count against precision is an item somebody wrote on
   * an `absent` list, so a walk that invents a step nobody predicted still
   * scores 1.000 — and "precision 1.000" then says no more than "we did not
   * make the specific mistakes we thought of". With it, anything found and
   * not expected is a false positive, which is the real question: did the
   * walk assert something the source does not support?
   *
   * Only set where the corpus genuinely enumerates the whole dimension for a
   * scenario. A partial list marked exhaustive would report correct findings
   * as errors, which is the opposite failure and just as misleading.
   */
  readonly exhaustive?: boolean;
}): DataFlowAccuracyBucket {
  const expected = new Set(input.expected);
  const found = new Set(input.found);
  const forbidden = new Set(input.forbidden);

  let truePositive = 0;
  for (const item of expected) if (found.has(item)) truePositive += 1;

  let falsePositive = 0;
  if (input.exhaustive) {
    for (const item of found) if (!expected.has(item)) falsePositive += 1;
  } else {
    // Not exhaustive: the flow is allowed to find more than the corpus names,
    // and only what the corpus forbade counts against precision.
    for (const item of forbidden) if (found.has(item)) falsePositive += 1;
  }

  const denominator = truePositive + falsePositive;

  return {
    expected: expected.size,
    found: found.size,
    truePositive,
    falsePositive,
    falseNegative: expected.size - truePositive,
    precision: denominator === 0 ? 1 : truePositive / denominator,
    recall: expected.size === 0 ? 1 : truePositive / expected.size,
  };
}

function scoreLineage(
  flow: DataFlowDto,
  expected: readonly string[],
  forbidden: readonly string[],
): DataFlowAccuracyBucket {
  const reaches = (entry: string): boolean => {
    const [from, to] = entry.split('->').map((part) => part.trim());
    return from !== undefined && to !== undefined && lineageReaches(flow, from, to);
  };

  const truePositive = expected.filter(reaches).length;
  const falsePositive = forbidden.filter(reaches).length;
  const denominator = truePositive + falsePositive;

  return {
    expected: expected.length,
    found: truePositive,
    truePositive,
    falsePositive,
    falseNegative: expected.length - truePositive,
    precision: denominator === 0 ? 1 : truePositive / denominator,
    recall: expected.length === 0 ? 1 : truePositive / expected.length,
  };
}

export function scoreDataFlowScenario(
  scenario: DataFlowScenario,
  flow: DataFlowDto | undefined,
): DataFlowScenarioScore {
  if (!flow) {
    return {
      id: scenario.id,
      description: scenario.description,
      offences: [`${scenario.id}: no flow matching "${scenario.flow}" was traced`],
      buckets: Object.fromEntries(
        DATA_FLOW_DIMENSIONS.map((dimension) => [dimension, { ...EMPTY_BUCKET, recall: 0 }]),
      ) as Record<DataFlowDimension, DataFlowAccuracyBucket>,
      inventedSteps: 0,
      droppedSteps: countExpected(scenario.expect),
    };
  }

  const expect = scenario.expect;

  const buckets: Record<DataFlowDimension, DataFlowAccuracyBucket> = {
    INPUTS: score({
      exhaustive: expect.exhaustive?.includes('INPUTS'),
      expected: expect.inputs ?? [],
      found: inputIdentities(flow),
      forbidden: expect.absentInputs ?? [],
    }),
    VALIDATIONS: score({
      exhaustive: expect.exhaustive?.includes('VALIDATIONS'),
      expected: expect.validations ?? [],
      found: validationIdentities(flow),
      forbidden: expect.absentValidations ?? [],
    }),
    TRANSFORMATIONS: score({
      exhaustive: expect.exhaustive?.includes('TRANSFORMATIONS'),
      expected: expect.transformations ?? [],
      found: transformationIdentities(flow),
      forbidden: expect.absentTransformations ?? [],
    }),
    CALLS: score({
      exhaustive: expect.exhaustive?.includes('CALLS'),
      expected: expect.calls ?? [],
      found: callIdentities(flow),
      forbidden: expect.absentCalls ?? [],
    }),
    LINEAGE: scoreLineage(flow, expect.lineage ?? [], expect.absentLineage ?? []),
    STORES: score({
      exhaustive: expect.exhaustive?.includes('STORES'),
      expected: expect.stores ?? [],
      found: storeIdentities(flow),
      forbidden: expect.absentStores ?? [],
    }),
    OUTPUTS: score({
      exhaustive: expect.exhaustive?.includes('OUTPUTS'),
      expected: expect.outputs ?? [],
      found: outputIdentities(flow),
      forbidden: expect.absentOutputs ?? [],
    }),
    UNRESOLVED: score({
      exhaustive: expect.exhaustive?.includes('UNRESOLVED'),
      expected: expect.unresolved ?? [],
      found: unresolvedIdentities(flow),
      forbidden: [],
    }),
  };

  const offences: string[] = [];
  let inventedSteps = 0;
  let droppedSteps = 0;

  for (const dimension of DATA_FLOW_DIMENSIONS) {
    const bucket = buckets[dimension];
    inventedSteps += bucket.falsePositive;
    droppedSteps += bucket.falseNegative;

    if (bucket.falsePositive > 0) {
      offences.push(
        `${scenario.id}/${dimension}: ${String(bucket.falsePositive)} asserted that the corpus says must not exist`,
      );
    }
    if (bucket.falseNegative > 0) {
      offences.push(
        `${scenario.id}/${dimension}: ${String(bucket.falseNegative)} expected and not found`,
      );
    }
  }

  return { id: scenario.id, description: scenario.description, buckets, offences, inventedSteps, droppedSteps };
}

function countExpected(expect: DataFlowExpectation): number {
  return (
    (expect.inputs?.length ?? 0) +
    (expect.validations?.length ?? 0) +
    (expect.transformations?.length ?? 0) +
    (expect.calls?.length ?? 0) +
    (expect.lineage?.length ?? 0) +
    (expect.stores?.length ?? 0) +
    (expect.outputs?.length ?? 0) +
    (expect.unresolved?.length ?? 0)
  );
}

export function combineDataFlowScores(
  scenarios: readonly DataFlowScenarioScore[],
): DataFlowCorpusScore {
  const overall = Object.fromEntries(
    DATA_FLOW_DIMENSIONS.map((dimension) => {
      const buckets = scenarios.map((scenario) => scenario.buckets[dimension]);

      const expected = buckets.reduce((total, bucket) => total + bucket.expected, 0);
      const found = buckets.reduce((total, bucket) => total + bucket.found, 0);
      const truePositive = buckets.reduce((total, bucket) => total + bucket.truePositive, 0);
      const falsePositive = buckets.reduce((total, bucket) => total + bucket.falsePositive, 0);
      const falseNegative = buckets.reduce((total, bucket) => total + bucket.falseNegative, 0);
      const denominator = truePositive + falsePositive;

      return [
        dimension,
        {
          expected,
          found,
          truePositive,
          falsePositive,
          falseNegative,
          precision: denominator === 0 ? 1 : truePositive / denominator,
          recall: expected === 0 ? 1 : truePositive / expected,
        },
      ];
    }),
  ) as Record<DataFlowDimension, DataFlowAccuracyBucket>;

  return {
    scenarios,
    overall,
    inventedSteps: scenarios.reduce((total, scenario) => total + scenario.inventedSteps, 0),
    droppedSteps: scenarios.reduce((total, scenario) => total + scenario.droppedSteps, 0),
    offences: scenarios.flatMap((scenario) => scenario.offences),
  };
}
