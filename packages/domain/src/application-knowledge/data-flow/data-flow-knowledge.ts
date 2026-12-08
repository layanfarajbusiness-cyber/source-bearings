/**
 * What the Data Flow surfaces are allowed to claim, and what to count.
 *
 * The extractor produces the flows; this reads them back and answers the two
 * questions the interface has to ask before it draws anything: how much of
 * this was established, and how much of what is on screen may be shown as a
 * number. Both answers belong on the domain side rather than inside the
 * extractor, because the extractor is the party with an interest in its own
 * output looking complete.
 *
 * The load-bearing rule is the coverage one. A repository with no forms and a
 * repository whose flows were never extracted both render as an empty
 * catalogue, and only one of them is true about the application — so every
 * count here carries its own state, and an unavailable domain reports `null`
 * rather than `0`. A `0` that a reader believes is worse than no number at
 * all.
 */
import type {
  DataFlowCatalogueRowDto,
  DataFlowCountDto,
  DataFlowDto,
  DataFlowOverviewDto,
  KnowledgeDomainCoverage,
} from '@procli/contracts';
import { NOT_IMPLEMENTED_IN_MODEL_VERSION } from '@procli/contracts';

/**
 * What data-flow extraction achieved for one snapshot.
 *
 * Two numbers rather than a state, because the interesting cases are ratios.
 * `eligible` is how many starting points could have had a flow built;
 * `extracted` is how many did. A budget-truncated run and a complete one
 * differ only here, and they must not look the same on screen.
 */
export interface DataFlowExtractionTally {
  readonly eligible: number;
  readonly extracted: number;
}

export const DATA_FLOW_BUDGET_LIMITATION = 'DATA_FLOW_NOT_EXTRACTED_WITHIN_BUDGET';
export const NO_DATA_FLOW_ENTRY_POINTS_LIMITATION = 'NO_DATA_FLOW_ENTRY_POINTS_IN_SNAPSHOT';
export const DATA_FLOW_EXTRACTED_NOTHING_LIMITATION = 'DATA_FLOW_EXTRACTED_NO_FLOWS';

/**
 * What data-flow extraction entitles the interface to claim.
 *
 * `AVAILABLE` requires that every starting point which could have had a flow
 * built got one. Anything less is `PARTIAL`, because a flow set missing the
 * form somebody came to look at is not a complete flow set — and a run that
 * extracted nothing stays `UNAVAILABLE` however many entry points exist.
 *
 * A snapshot with no entry points at all is also `UNAVAILABLE` rather than
 * `AVAILABLE` over an empty set. "This application has no inputs" and "nothing
 * here extracts data flows" render identically, so the weaker claim is the one
 * that gets made.
 */
export function dataFlowCoverage(
  tally: DataFlowExtractionTally | undefined,
): KnowledgeDomainCoverage {
  if (!tally || tally.eligible === 0 || tally.extracted === 0) {
    // Three different situations, three different codes. Collapsing them would
    // tell a reader Procli does not do this yet, when Procli does do it and
    // had just failed — one sends them away, the other sends them to a bug
    // report.
    const reason = !tally
      ? NOT_IMPLEMENTED_IN_MODEL_VERSION
      : tally.eligible === 0
        ? NO_DATA_FLOW_ENTRY_POINTS_LIMITATION
        : DATA_FLOW_EXTRACTED_NOTHING_LIMITATION;

    return { domain: 'DATA_FLOW', state: 'UNAVAILABLE', limitationCodes: [reason] };
  }

  if (tally.extracted < tally.eligible) {
    return {
      domain: 'DATA_FLOW',
      state: 'PARTIAL',
      limitationCodes: [DATA_FLOW_BUDGET_LIMITATION],
    };
  }

  return { domain: 'DATA_FLOW', state: 'AVAILABLE', limitationCodes: [] };
}


/**
 * The weaker of two coverages, with both their reasons.
 *
 * A count that depends on two extractions is only as good as the worse of
 * them, and the reader is owed both codes: "no flows were traced" and "no
 * pages could be read" send somebody to different places.
 */
function weaker(
  left: KnowledgeDomainCoverage,
  right: KnowledgeDomainCoverage | undefined,
): KnowledgeDomainCoverage {
  if (!right) return left;

  const rank = { UNAVAILABLE: 0, PARTIAL: 1, AVAILABLE: 2 } as const;
  const state = rank[right.state] < rank[left.state] ? right.state : left.state;

  return {
    domain: 'DATA_FLOW',
    state,
    limitationCodes: [
      ...new Set([...left.limitationCodes, ...right.limitationCodes]),
    ].sort(),
  };
}

/**
 * Coverage that a found thing is allowed to lift off the floor.
 *
 * Combining two coverages takes the lower state, which is right for whether
 * the set is *complete* and wrong for whether it is *empty*. Having found
 * three forms, "unavailable" would report `null` where the truthful answer is
 * "at least three, and there may be more" — so a non-empty result is never
 * worse than `PARTIAL`, and keeps every reason code that got it there.
 */
function atLeastPartialWhenFound(
  coverage: KnowledgeDomainCoverage,
  found: boolean,
): KnowledgeDomainCoverage {
  if (!found || coverage.state !== 'UNAVAILABLE') return coverage;
  return { ...coverage, state: 'PARTIAL' };
}

function count(
  value: number,
  coverage: KnowledgeDomainCoverage,
): DataFlowCountDto {
  if (coverage.state === 'UNAVAILABLE') {
    // Null, never zero. A zero here is a claim about the application that
    // nothing in this snapshot supports.
    return { value: null, state: 'UNAVAILABLE', limitationCodes: [...coverage.limitationCodes] };
  }

  return {
    value,
    state: coverage.state === 'PARTIAL' ? 'PARTIAL' : 'KNOWN',
    limitationCodes: [...coverage.limitationCodes],
  };
}

/**
 * The overview counts, every one of them read against coverage.
 *
 * Counted from the flows rather than stored beside them, because a stored
 * tally is a number that can disagree with the rows it describes — and the
 * whole point of these counts is that they cannot.
 */
export function summarizeDataFlows(
  flows: readonly DataFlowDto[],
  coverage: KnowledgeDomainCoverage,
  options: {
    /**
     * What page reconstruction achieved, where it is known.
     *
     * A form is only ever found by reading a reconstructed page, so the form
     * count answers to page coverage and not to this one. Gating it on flow
     * extraction alone reported `0 forms` as a known number for a snapshot
     * whose pages could not be read at all - "this application has no forms"
     * in place of "nothing here could find them", which is the substitution
     * every count in this file exists to prevent.
     */
    readonly formCoverage?: KnowledgeDomainCoverage;
  } = {},
): DataFlowOverviewDto {
  let inputs = 0;
  let validations = 0;
  let transformations = 0;
  let reads = 0;
  let writes = 0;
  let deletes = 0;
  let externalBoundaries = 0;
  let asynchronousBoundaries = 0;
  let complete = 0;
  let partial = 0;
  let unresolved = 0;

  const forms = new Set<string>();
  const serverActions = new Set<string>();
  const endpoints = new Set<string>();
  const services = new Set<string>();
  const stores = new Set<string>();

  for (const flow of flows) {
    inputs += flow.inputs.length;

    if (flow.startKind === 'FORM' || flow.startKind === 'PAGE_FIELD') {
      forms.add(flow.startPageNodeId ?? flow.startSubjectId);
    }
    // A form flow starts at the server function the form submits to, so its
    // `startSubjectId` is that function. Counting only flows whose start kind
    // is SERVER_ACTION reported "0 server functions" for an application whose
    // every server function is reached through a form - which is the whole
    // point of a server function, and a zero a reader would believe.
    if (flow.startKind === 'SERVER_ACTION' || flow.startKind === 'FORM') {
      serverActions.add(flow.startSubjectId);
    }
    if (flow.startKind === 'ROUTE_HANDLER') endpoints.add(flow.startSubjectId);

    if (flow.completeness === 'COMPLETE') complete += 1;
    else if (flow.completeness === 'PARTIAL') partial += 1;
    else unresolved += 1;

    for (const step of flow.steps) {
      switch (step.operation) {
        case 'VALIDATION':
          validations += 1;
          break;
        case 'DATABASE_READ':
        case 'CACHE_READ':
          reads += 1;
          break;
        case 'DATABASE_CREATE':
        case 'DATABASE_UPDATE':
        case 'DATABASE_UPSERT':
        case 'CACHE_WRITE':
          writes += 1;
          break;
        case 'DATABASE_DELETE':
        case 'CACHE_DELETE':
          deletes += 1;
          break;
        case 'EXTERNAL_API_CALL':
        case 'EXTERNAL_BOUNDARY':
          externalBoundaries += 1;
          break;
        case 'SERVER_ACTION':
          if (step.subjectId) serverActions.add(step.subjectId);
          break;
        case 'SERVICE_CALL':
          if (step.subjectId) services.add(step.subjectId);
          break;
        case 'INTERNAL_API_CALL':
          if (step.subjectId) endpoints.add(step.subjectId);
          break;
        case 'PARSING':
        case 'NORMALIZATION':
        case 'FILTERING':
        case 'MAPPING':
        case 'AGGREGATION':
        case 'CALCULATION':
        case 'FORMATTING':
        case 'OBJECT_CONSTRUCTION':
        case 'OBJECT_MERGE':
        case 'FIELD_RENAME':
        case 'SERIALIZATION':
        case 'DESERIALIZATION':
          transformations += 1;
          break;
        default:
          break;
      }

      if (step.asynchronous) asynchronousBoundaries += 1;
      if (step.store) stores.add(step.store.subjectId ?? `name:${step.store.entityName ?? ''}`);
    }
  }

  // A form count of zero is the one form count that can be wrong about the
  // application rather than about the analysis. Any form-started flow is
  // itself proof that pages were read, so a non-zero count stands on its own
  // and only needs page coverage to say whether there may be *more*. A zero
  // needs page coverage to say anything at all: with pages unread, "no forms
  // were found" and "this application has no forms" are the same number, and
  // only one of them is a fact.
  const formCoverage = atLeastPartialWhenFound(
    weaker(coverage, options.formCoverage),
    forms.size > 0,
  );

  return {
    inputs: count(inputs, coverage),
    forms: count(forms.size, formCoverage),
    serverActions: count(serverActions.size, coverage),
    endpoints: count(endpoints.size, coverage),
    services: count(services.size, coverage),
    validations: count(validations, coverage),
    transformations: count(transformations, coverage),
    dataStores: count(stores.size, coverage),
    reads: count(reads, coverage),
    writes: count(writes, coverage),
    deletes: count(deletes, coverage),
    externalBoundaries: count(externalBoundaries, coverage),
    asynchronousBoundaries: count(asynchronousBoundaries, coverage),
    completeTraces: count(complete, coverage),
    partialTraces: count(partial, coverage),
    unresolvedTraces: count(unresolved, coverage),
  };
}

/**
 * One flow reduced to the row the catalogue shows.
 *
 * Derived rather than stored for the same reason as the counts: a row that
 * could disagree with the flow it links to is a row that will, and the
 * disagreement would only ever be noticed by the reader who opened both.
 */
export function dataFlowCatalogueRow(flow: DataFlowDto): DataFlowCatalogueRowDto {
  const terminalKinds = [...new Set(flow.terminals.map((terminal) => terminal.kind))].sort();
  const operations = [...new Set(flow.steps.map((step) => step.operation))].sort();

  const storeSubjectIds = [
    ...new Set(
      flow.steps
        .map((step) => step.store?.subjectId)
        .filter((id): id is string => id !== undefined),
    ),
  ].sort();

  const storeNames = [
    ...new Set(
      flow.steps
        .map((step) => step.store?.entityName)
        .filter((name): name is string => name !== undefined),
    ),
  ].sort();

  // Built from the steps, where the name and the subject sit on one object.
  const stores = [
    ...new Map(
      flow.steps
        .map((step) => step.store)
        .filter((store): store is NonNullable<typeof store> => store !== undefined)
        .map((store) => [
          store.entityName ?? store.subjectId ?? 'unknown',
          { name: store.entityName ?? store.subjectId ?? 'unknown', subjectId: store.subjectId },
        ]),
    ).values(),
  ].sort((left, right) => left.name.localeCompare(right.name));

  const branchCount = flow.edges.filter(
    (edge) => edge.kind === 'BRANCH_TRUE' || edge.kind === 'BRANCH_FALSE',
  ).length;

  const fields = new Set(
    flow.values.filter((value) => value.kind === 'FIELD').map((value) => value.name),
  );

  return {
    flowId: flow.flowId,
    name: flow.name,
    startKind: flow.startKind,
    startLabel: startLabelOf(flow),
    startSubjectId: flow.startSubjectId,
    terminalLabel: terminalLabelOf(flow),
    terminalKinds,
    applicationSubjectId: flow.applicationSubjectId,
    applicationName: flow.applicationName,
    routePattern: flow.routePattern,
    routeSubjectId: flow.startRouteSubjectId,
    stepCount: flow.steps.length,
    fieldCount: fields.size,
    branchCount,
    unresolvedCount: flow.unresolved.length,
    completeness: flow.completeness,
    derivation: flow.derivation,
    operations,
    storeSubjectIds,
    storeNames,
    stores,
    hasExternalBoundary: flow.steps.some(
      (step) => step.operation === 'EXTERNAL_API_CALL' || step.operation === 'EXTERNAL_BOUNDARY',
    ),
    hasAsynchronousBoundary: flow.steps.some((step) => step.asynchronous),
    limitationCodes: [...flow.limitationCodes],
  };
}

/**
 * What a row says the flow starts with.
 *
 * A configuration value is never the headline, however it happens to sort. A
 * flow starts where a *person* or a *request* puts something into it; the
 * credential it also reads is a detail of how it talks to a provider, and
 * leading with it tells a reader the flow begins somewhere it does not.
 */
function startLabelOf(flow: DataFlowDto): string {
  const entered = flow.inputs.filter((input) => input.source !== 'CONFIGURATION');
  const ordered = entered.length > 0 ? entered : flow.inputs;

  if (ordered.length === 0) return flow.steps[0]?.label ?? flow.name;

  const named = ordered[0]!;
  const label = named.visibleLabel ?? named.technicalName;

  return flow.inputs.length === 1
    ? label
    : `${label} and ${String(flow.inputs.length - 1)} more`;
}

function terminalLabelOf(flow: DataFlowDto): string {
  if (flow.terminals.length === 0) {
    // Not "no output". The flow reached no established end, which is a
    // statement about the evidence.
    return 'No end point established';
  }
  const first = flow.terminals[0]!;
  return flow.terminals.length === 1
    ? first.label
    : `${first.label} and ${String(flow.terminals.length - 1)} more`;
}
