/**
 * What the front end asks of the back end, what the back end offers, and
 * whether the two agree.
 *
 * The rule that shapes every line of this file: **nothing is matched by
 * name.** Two things called `email` are not evidence that one reaches the
 * other, and a product that paired them would produce a page full of
 * confident nonsense about applications where the same word is used twice.
 *
 * So a pairing needs a path that was actually followed — a call relationship
 * the extractor resolved, a framework binding between a form and its action, a
 * route literal that resolved to the route a handler answers, a method and
 * normalized path that agree, a schema subject both sides read, or a field
 * whose lineage a traced flow carries across. Each pairing records which of
 * those it rests on, and the interface shows it, so a reader can check the
 * claim rather than trust it.
 *
 * Where more than one capability could be meant, all of them are kept and the
 * record is `AMBIGUOUS`. Choosing would present a coin toss with the same
 * confidence as a resolved binding, and the reader has no way to tell the
 * difference once it is drawn.
 *
 * Field names are used for exactly one thing: comparing two sides that have
 * *already* been paired by a real path. Inside a pairing, `email` on one side
 * and `email` on the other is the same field — the path is what established
 * that they are talking to each other at all.
 */
import type {
  BackendCapabilityDto,
  DataFlowConstraintDto,
  DataFlowDto,
  DataFlowStepDto,
  EvidenceRef,
  ExperienceModelDto,
  ExperienceScreenDto,
  FrontendRequirementDto,
  ReconciliationFieldDto,
  ReconciliationFieldRowDto,
  ReconciliationFieldStatus,
  ReconciliationMatchBasis,
  ReconciliationRecordDto,
  ReconciliationStatus,
  StaticPageModel,
  StaticPageNode,
  SystemSubjectType,
} from '@procli/contracts';
import { toKnowledgeEvidenceRef } from '@procli/domain/application-knowledge';
import type { CanonicalSystemSubject } from '@procli/domain/system-model';

import { methodsOf, normalizeRoutePattern, routePatternOf, type GapGraphIndex } from './graph-index';

/** The subject types that can offer a backend capability. */
const BACKEND_TYPES: Readonly<Record<string, BackendCapabilityDto['kind']>> = {
  ROUTE_HANDLER: 'ROUTE_HANDLER',
  SERVER_ACTION: 'SERVER_ACTION',
  API_ENDPOINT: 'API_ENDPOINT',
  SERVICE: 'SERVICE',
  DATA_OPERATION: 'DATA_OPERATION',
  BACKGROUND_JOB: 'BACKGROUND_JOB',
  WEBHOOK: 'WEBHOOK',
  EXTERNAL_INTEGRATION: 'EXTERNAL_INTEGRATION',
};

/**
 * Capabilities a frontend caller is not expected to exist for.
 *
 * A webhook is called by somebody else's server; a background job is called by
 * a scheduler; an external integration is the edge of the repository. Counting
 * "no frontend calls this" against them would file an observation about every
 * correctly built integration in the application.
 */
const EXTERNALLY_ENTERED: ReadonlySet<BackendCapabilityDto['kind']> = new Set([
  'WEBHOOK',
  'BACKGROUND_JOB',
  'EXTERNAL_INTEGRATION',
]);

/**
 * The capabilities a front end reaches directly.
 *
 * A service, a data operation or an internal function is reached *through* one
 * of these, never from a browser. Asking whether a front end calls a service
 * is asking the wrong question, and answering it fills the observations
 * section with every internal helper in the application — each one correctly
 * reported as having no frontend caller, and each one uninteresting.
 */
const FRONTEND_REACHABLE: ReadonlySet<BackendCapabilityDto['kind']> = new Set([
  'ROUTE_HANDLER',
  'SERVER_ACTION',
  'API_ENDPOINT',
]);

/** The step operations that cross from the front end to the back end. */
const CALL_OPERATIONS: ReadonlySet<DataFlowStepDto['operation']> = new Set([
  'SERVER_ACTION',
  'INTERNAL_API_CALL',
  'SERVICE_CALL',
  'ROUTE_HANDLER',
]);

const FRONTEND_START_KINDS: ReadonlySet<DataFlowDto['startKind']> = new Set([
  'FORM',
  'PAGE_FIELD',
  'PAGE_LOAD',
]);

export interface ReconciliationInput {
  readonly index: GapGraphIndex;
  readonly subjects: readonly CanonicalSystemSubject[];
  readonly experience: ExperienceModelDto;
  readonly dataFlows: readonly DataFlowDto[];
  readonly pages: readonly { readonly routeSubjectId: string; readonly model: StaticPageModel }[];
  readonly screensByRoute: ReadonlyMap<string, ExperienceScreenDto>;
  readonly limit: number;
}

export interface ReconciliationResult {
  readonly records: readonly ReconciliationRecordDto[];
  readonly frontend: readonly FrontendRequirementDto[];
  readonly backend: readonly BackendCapabilityDto[];
  /** Capabilities nothing evidenced reaches, already filtered by expectation. */
  readonly unusedBackendIds: readonly string[];
  readonly eligible: number;
  readonly reconciled: number;
  readonly truncated: boolean;
}

/* ------------------------------------------------------------ field reading */

function constraintsOf(constraints: readonly DataFlowConstraintDto[] | undefined): string[] {
  return (constraints ?? [])
    // The accepted set travels in `enumValues`, where a reader gets it as a
    // list rather than as `enum morning,evening` — a rule name and a joined
    // string, which is the shape it has in the source and not a sentence.
    .filter((constraint) => constraint.rule !== 'enum' && constraint.rule !== 'oneOf')
    .map((constraint) =>
      constraint.value === undefined ? constraint.rule : `${constraint.rule} ${constraint.value}`,
    )
    .sort();
}

/**
 * A flow's inputs, as fields.
 *
 * The flow's own input list rather than the values it happens to carry: an
 * input is a thing the source declares a shape for — a control with a name and
 * a type, a request body field a schema states. A value is anything the walk
 * gave a name to, including intermediate results, and comparing those against
 * a backend contract would report every local variable as a missing field.
 */
function fieldsFromInputs(flow: DataFlowDto): ReconciliationFieldDto[] {
  return flow.inputs.map((input) => ({
    name: input.technicalName,
    type: input.expectedType,
    required: input.required,
    enumValues: enumValuesOf(input.constraints),
    constraints: constraintsOf(input.constraints),
    evidence: input.evidence,
  }));
}

function enumValuesOf(
  constraints: readonly DataFlowConstraintDto[] | undefined,
): string[] | undefined {
  const values = (constraints ?? [])
    .filter((constraint) => constraint.rule === 'enum' || constraint.rule === 'oneOf')
    .flatMap((constraint) => (constraint.value ?? '').split(',').map((value) => value.trim()))
    .filter((value) => value.length > 0);

  return values.length > 0 ? [...new Set(values)].sort() : undefined;
}

/**
 * The bare field name, with the object it was read off removed.
 *
 * The walk names a value by the path the source writes — `validated.email`,
 * `parsed.coupon`, `body.giftNote`. The object half is a local variable name
 * and changes when somebody renames it; the field half is the contract. A
 * comparison that kept the whole path would report `validated.email` and
 * `email` as two different fields, which is a claim about a rename nobody
 * made.
 */
function bareFieldName(name: string): string {
  const parts = name.split('.');
  return parts[parts.length - 1] ?? name;
}

/**
 * What a value's optionality says about whether the contract requires it.
 *
 * Three-valued, deliberately. `optional` absent means the source did not say,
 * and a field whose optionality nothing established must not be reported as
 * required — that is the one direction in this file that produces a confirmed
 * defect, and it has to rest on something the source states.
 */
function requiredFrom(optional: boolean | undefined): boolean | undefined {
  return optional === undefined ? undefined : !optional;
}

/**
 * The fields a step hands onward, read from the values it produces.
 *
 * Only named values with a field kind. An object that moved whole is one
 * value, and reporting its properties as fields would invent a contract the
 * source never wrote down.
 */
function fieldsFromStepOutputs(flow: DataFlowDto, step: DataFlowStepDto): ReconciliationFieldDto[] {
  const valuesById = new Map(flow.values.map((value) => [value.id, value]));

  return step.outputValueIds
    .map((id) => valuesById.get(id))
    .filter((value): value is NonNullable<typeof value> => value !== undefined)
    .filter((value) => value.kind === 'FIELD' && value.name.length > 0)
    .map((value) => ({
      name: bareFieldName(value.name),
      type: value.typeName,
      required: requiredFrom(value.optional),
      enumValues: enumValuesOf(value.constraints),
      constraints: constraintsOf(value.constraints),
      evidence: value.evidence,
    }));
}

/**
 * What a backend declares it will accept.
 *
 * Read from the fields a validation step produces rather than from the flow's
 * input list, and the difference is the whole reason field-level
 * reconciliation is possible at all. A handler's input list says one thing —
 * "a JSON body arrives" — because that is literally what the request object
 * is. The validation step is where the source states the shape: parsing a body
 * against a declared schema produces one named, typed value per field the
 * schema declares, and those are the contract.
 *
 * With no validation step there is no declared contract, and the result is
 * empty. Empty is then reported as `UNAVAILABLE` on the rows rather than as
 * "the backend accepts nothing", which would turn a handler that validates
 * nowhere into a handler that rejects everything.
 */
function acceptedFieldsOf(flow: DataFlowDto | undefined): ReconciliationFieldDto[] {
  if (!flow) return [];

  const validations = flow.steps.filter((step) => step.operation === 'VALIDATION');
  const fields = validations.flatMap((step) => fieldsFromStepOutputs(flow, step));

  const byName = new Map<string, ReconciliationFieldDto>();
  for (const field of fields) byName.set(field.name, field);

  return [...byName.values()].sort((left, right) => left.name.localeCompare(right.name));
}

/**
 * What a backend hands back.
 *
 * The fields of the object the final response is built from. Taken from the
 * step that constructs it rather than from the response step itself, because
 * the response step's output is the response — one opaque value — and its
 * *input* is the object whose fields a caller will read.
 */
function responseFieldsOf(flow: DataFlowDto | undefined): ReconciliationFieldDto[] {
  if (!flow) return [];

  const responses = flow.steps.filter(
    (step) => step.operation === 'RETURNED_RESPONSE' || step.operation === 'RENDERED_OUTPUT',
  );
  if (responses.length === 0) return [];

  const responseInputs = new Set(responses.flatMap((step) => step.inputValueIds));

  // The steps that built what the response carries. A step qualifies when one
  // of its outputs is what a response step reads.
  const builders = flow.steps.filter((step) =>
    step.outputValueIds.some((id) => responseInputs.has(id)),
  );

  const fields = builders.flatMap((step) => fieldsFromStepOutputs(flow, step));

  const byName = new Map<string, ReconciliationFieldDto>();
  for (const field of fields) byName.set(field.name, field);

  return [...byName.values()].sort((left, right) => left.name.localeCompare(right.name));
}

/* ------------------------------------------------- frontend requirements */

/**
 * Where a flow stops being the front end.
 *
 * The first step that calls across. Everything before it is the browser's
 * work; everything after it is the server's, and the request the front end
 * makes is exactly what enters this step.
 */
function boundaryStep(flow: DataFlowDto): DataFlowStepDto | undefined {
  return flow.steps.find((step) => CALL_OPERATIONS.has(step.operation));
}

function pathOfStep(step: DataFlowStepDto, index: GapGraphIndex): string | undefined {
  const target = step.subjectId ? index.subjectsById.get(step.subjectId) : undefined;
  const pattern = target ? routePatternOf(target) : undefined;
  if (pattern) return normalizeRoutePattern(pattern);

  // A literal the walk resolved to a path but not to a subject. Normalized the
  // same way so `/api/orders/12` and `/api/orders/[id]` compare as one address
  // — the number is a value, not a different endpoint.
  const literal = step.unresolvedTarget ?? step.externalTarget;
  return literal?.startsWith('/') ? normalizeRoutePattern(literal) : undefined;
}

function methodOfStep(step: DataFlowStepDto): string | undefined {
  const symbol = step.technicalSymbol ?? step.label;
  const match = /\b(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/.exec(symbol.toUpperCase());
  return match?.[1];
}

/**
 * The controls of a reconstructed form, as the fields a request carries.
 *
 * Read from the page rather than from a flow, because the two answer different
 * questions and only one of them is always available. A flow says what the
 * walk could follow; a reconstructed form says what the source puts on the
 * screen for somebody to fill in, and a handler that the tracer never entered
 * still has a form in front of it.
 *
 * `required` comes from the attribute the source writes. Absent means the
 * source did not say — never "optional", which is a claim.
 */
/**
 * The values a select offers, read from the options beneath it.
 *
 * The one place a page states the set a control accepts. An option with no
 * `value` takes its own text in a browser, and the reconstruction does not
 * always carry that text, so a list holding one such option is abandoned
 * rather than reported short — a partial set compared against a backend's
 * would report an accepted value as unaccepted.
 */
function optionValuesUnder(node: StaticPageNode): string[] {
  const values: string[] = [];
  let complete = true;

  const walk = (current: StaticPageNode): void => {
    for (const child of current.children) {
      const tag = child.sourceName?.toLowerCase();
      if (tag === 'option') {
        const value = child.properties?.value ?? child.text?.literal;
        if (typeof value === 'string' && value.length > 0) values.push(value);
        else complete = false;
      }
      walk(child);
    }
  };

  walk(node);
  if (!complete || values.length === 0) return [];
  return [...new Set(values)].sort();
}

function formFieldsOf(model: StaticPageModel): ReconciliationFieldDto[] {
  const fields: ReconciliationFieldDto[] = [];

  const walk = (node: StaticPageNode): void => {
    const properties = node.properties ?? {};
    const name = properties.name;

    if (node.kind === 'FIELD' && typeof name === 'string' && name.length > 0) {
      const constraints: string[] = [];
      for (const [key, value] of Object.entries(properties)) {
        // The attributes that state a rule, as the source writes them. `type`,
        // `id` and `name` are identity rather than constraint.
        if (['min', 'max', 'minLength', 'maxLength', 'pattern', 'step'].includes(key)) {
          constraints.push(`${key} ${value}`);
        }
      }

      const options = optionValuesUnder(node);

      fields.push({
        name,
        type: typeof properties.type === 'string' ? properties.type : undefined,
        required: properties.required === 'true' ? true : undefined,
        enumValues: options.length > 0 ? options : undefined,
        constraints: constraints.sort(),
        evidence: node.evidence,
      });
    }

    for (const child of node.children) walk(child);
  };

  for (const root of model.roots) walk(root);

  const byName = new Map<string, ReconciliationFieldDto>();
  for (const field of fields) byName.set(field.name, field);

  return [...byName.values()].sort((left, right) => left.name.localeCompare(right.name));
}

/**
 * Requirements read from a page and its canonical call, rather than from a
 * traced flow.
 *
 * This is the case a flow-only reading misses entirely: a page whose submit
 * handler the tracer did not enter, which still has a form on it and still has
 * a resolved `CALLS` edge to the endpoint it sends to. Both halves are
 * evidence — the form from page reconstruction, the destination from the
 * relationship graph — and pairing them needs no guess.
 */
function pageRequirements(
  input: ReconciliationInput,
  alreadyCovered: ReadonlySet<string>,
): FrontendRequirementDto[] {
  const requirements: FrontendRequirementDto[] = [];

  for (const page of input.pages) {
    if (alreadyCovered.has(page.routeSubjectId)) continue;

    const fields = formFieldsOf(page.model);
    if (fields.length === 0) continue;

    const calls = (input.index.outgoing.get(page.routeSubjectId) ?? []).filter(
      (relationship) =>
        relationship.targetSubjectId !== undefined &&
        (relationship.relationshipType === 'CALLS' ||
          relationship.relationshipType === 'INVOKES' ||
          relationship.relationshipType === 'SUBMITS'),
    );

    // No resolved destination is not a requirement. What the page sends and
    // where it sends it are two facts, and one of them alone reconciles with
    // nothing — the unresolved case is already reported as a broken or unknown
    // control by the experience analyzers.
    if (calls.length === 0) continue;

    const screen = input.screensByRoute.get(page.routeSubjectId);
    const target = calls[0];
    const targetSubject = target?.targetSubjectId
      ? input.index.subjectsById.get(target.targetSubjectId)
      : undefined;
    const pattern = targetSubject ? routePatternOf(targetSubject) : undefined;

    requirements.push({
      id: `fe:page:${page.routeSubjectId}`,
      subjectId: page.routeSubjectId,
      humanName: screen?.humanName ?? page.routeSubjectId,
      routeSubjectId: page.routeSubjectId,
      routePattern: screen?.routePattern,
      method: methodsOf(targetSubject ?? ({} as CanonicalSystemSubject))[0],
      path: pattern ? normalizeRoutePattern(pattern) : undefined,
      requestFields: fields,
      // Nothing establishes what this page reads back. Empty rather than
      // guessed: an invented expectation would produce a "response field not
      // returned" finding about a field nobody asked for.
      expectedResponseFields: [],
      expectedOutcomes: outcomesOfScreen(input.experience, screen),
      expectsSynchronousCompletion: false,
      requiresAuthentication: (screen?.accessSubjectIds.length ?? 0) > 0,
      derivation: 'RESOLVED',
      evidence: target?.evidence.map(toKnowledgeEvidenceRef) ?? [],
      limitationCodes: ['FRONTEND_REQUEST_READ_FROM_THE_RECONSTRUCTED_FORM'],
    });
  }

  return requirements;
}

/**
 * The rules the page states, added to the fields the walk followed.
 *
 * Two evidenced readings of one control. The walk knows which fields a request
 * carries and stops at `formData.get('email')` — a read with no attributes on
 * it. The reconstructed form knows what the control accepts and does not know
 * where it is sent. Neither alone can say "this form takes eighty characters
 * and the server takes forty".
 *
 * Joined on the control's name within one route, and only where that route has
 * exactly one control by that name. Two controls sharing a name is a page
 * whose rules for that field are not established here, and picking one would
 * compare a bound the field may not have. This is not the name matching the
 * product forbids: that rule is about pairing a front end with a back end,
 * where a shared word is all there is. Here both readings are of the same
 * form on the same page, and the name is the form's own identifier for it.
 *
 * Only the rules travel. Type and requiredness stay as the flow stated them,
 * because those the walk reads from the source that sends the value.
 */
function withFormRules(
  fields: readonly ReconciliationFieldDto[],
  model: StaticPageModel | undefined,
): ReconciliationFieldDto[] {
  if (!model) return [...fields];

  const byName = new Map<string, ReconciliationFieldDto | undefined>();
  for (const control of formFieldsOf(model)) {
    // `formFieldsOf` already collapses duplicates by name, so ambiguity is
    // counted here, on the page itself.
    byName.set(control.name, control);
  }

  const duplicated = duplicatedControlNames(model);

  return fields.map((field) => {
    if (duplicated.has(field.name)) return field;

    const control = byName.get(field.name);
    if (!control) return field;

    const constraints = [...new Set([...field.constraints, ...control.constraints])].sort();

    return {
      ...field,
      constraints,
      enumValues: field.enumValues ?? control.enumValues,
      evidence: [...field.evidence, ...control.evidence],
    };
  });
}

/** Control names a page uses more than once, which nothing here can tell apart. */
function duplicatedControlNames(model: StaticPageModel): ReadonlySet<string> {
  const seen = new Map<string, number>();

  const walk = (node: StaticPageNode): void => {
    const name = node.properties?.name;
    if (node.kind === 'FIELD' && typeof name === 'string' && name.length > 0) {
      seen.set(name, (seen.get(name) ?? 0) + 1);
    }
    for (const child of node.children) walk(child);
  };

  for (const root of model.roots) walk(root);

  return new Set([...seen].filter(([, count]) => count > 1).map(([name]) => name));
}

function buildFrontendRequirements(input: ReconciliationInput): FrontendRequirementDto[] {
  const requirements: FrontendRequirementDto[] = [];

  for (const flow of input.dataFlows) {
    if (!FRONTEND_START_KINDS.has(flow.startKind)) continue;

    const step = boundaryStep(flow);
    if (!step) continue;

    const screen = flow.startRouteSubjectId
      ? input.screensByRoute.get(flow.startRouteSubjectId)
      : undefined;

    // Work that continues after the request returns is asynchronous on the
    // backend's side. A front end "expects synchronous completion" when the
    // flow keeps using the call's results after it — which is the only
    // evidence there is that somebody is waiting for an answer.
    const stepIndex = flow.steps.indexOf(step);
    const usesResult = flow.steps
      .slice(stepIndex + 1)
      .some((later) => later.inputValueIds.some((id) => step.outputValueIds.includes(id)));

    requirements.push({
      id: `fe:${flow.flowId}:${step.id}`,
      subjectId: flow.startSubjectId,
      humanName: flow.name,
      routeSubjectId: flow.startRouteSubjectId,
      routePattern: flow.routePattern,
      pageNodeId: flow.startPageNodeId,
      method: methodOfStep(step),
      path: pathOfStep(step, input.index),
      unresolvedTarget: step.unresolvedTarget,
      requestFields: withFormRules(
        fieldsFromInputs(flow),
        flow.startRouteSubjectId
          ? input.pages.find((page) => page.routeSubjectId === flow.startRouteSubjectId)?.model
          : undefined,
      ),
      expectedResponseFields: fieldsFromStepOutputs(flow, step),
      expectedOutcomes: outcomesOfScreen(input.experience, screen),
      expectsSynchronousCompletion: usesResult && !step.asynchronous,
      requiresAuthentication: (screen?.accessSubjectIds.length ?? 0) > 0,
      derivation: step.derivation,
      evidence: step.evidence,
      limitationCodes: [...step.limitationCodes],
    });
  }

  // Pages the flows did not cover. Added after, so a route with a traced flow
  // is described by the flow — which knows more — and a route without one is
  // still described rather than silently absent.
  return [
    ...requirements,
    ...pageRequirements(
      input,
      new Set(
        requirements
          .map((requirement) => requirement.routeSubjectId)
          .filter((value): value is string => value !== undefined),
      ),
    ),
  ];
}

/**
 * The outcomes a screen can represent, from the states it was found to have.
 *
 * Used to ask whether a backend's error answer has anywhere to land. An empty
 * list is never read as "this screen shows nothing" — every caller checks
 * state coverage before drawing a conclusion from it.
 */
function outcomesOfScreen(
  experience: ExperienceModelDto,
  screen: ExperienceScreenDto | undefined,
): string[] {
  if (!screen) return [];

  return [
    ...new Set(
      experience.states
        .filter((state) => state.screenId === screen.id)
        .map((state) => state.kind as string),
    ),
  ].sort();
}

/* --------------------------------------------------- backend capabilities */

function buildBackendCapabilities(input: ReconciliationInput): BackendCapabilityDto[] {
  const flowsBySubject = new Map<string, DataFlowDto>();
  for (const flow of input.dataFlows) {
    if (!flowsBySubject.has(flow.startSubjectId)) flowsBySubject.set(flow.startSubjectId, flow);
  }

  const capabilities: BackendCapabilityDto[] = [];

  for (const subject of input.subjects) {
    const kind = BACKEND_TYPES[subject.subjectType as SystemSubjectType];
    if (!kind) continue;

    const flow = flowsBySubject.get(subject.id);
    const validation = flow?.steps.find((step) => step.operation === 'VALIDATION');
    const accessEdges = (input.index.outgoing.get(subject.id) ?? []).filter(
      (relationship) =>
        relationship.relationshipType === 'AUTHORIZES' ||
        relationship.relationshipType === 'AUTHENTICATES_WITH' ||
        relationship.relationshipType === 'ENFORCES',
    );

    const pattern = routePatternOf(subject);
    const methods = methodsOf(subject);

    capabilities.push({
      id: `be:${subject.id}`,
      subjectId: subject.id,
      humanName: subject.humanName,
      kind,
      // Only where the source states exactly one. A handler exporting both GET
      // and POST answers both, and naming the first made a POST caller look
      // like a confirmed method mismatch against a handler that answers it
      // perfectly well. Several methods is "the source does not name one
      // method", which is what `undefined` means everywhere else here.
      method: methods.length === 1 ? methods[0] : undefined,
      path: pattern ? normalizeRoutePattern(pattern) : undefined,
      acceptedFields: acceptedFieldsOf(flow),
      responseFields: responseFieldsOf(flow),
      validationSubjectId: validation?.subjectId,
      errorOutcomes: [
        ...new Set(
          (flow?.terminals ?? [])
            .filter((terminal) => terminal.kind === 'ERROR_OUTPUT')
            .map((terminal) => terminal.plainLabel),
        ),
      ].sort(),
      successStatuses: [
        ...new Set(
          (flow?.terminals ?? [])
            .filter(
              (terminal) =>
                terminal.kind === 'SERVER_RESPONSE' || terminal.kind === 'USER_VISIBLE_OUTPUT',
            )
            .map((terminal) => terminal.plainLabel),
        ),
      ].sort(),
      asynchronous: (flow?.steps ?? []).some((step) => step.asynchronous),
      requiresAuthentication: accessEdges.length > 0,
      declaredExternalEntryPoint: EXTERNALLY_ENTERED.has(kind),
      derivation: flow?.derivation ?? 'RESOLVED',
      evidence: subject.evidence.map(toKnowledgeEvidenceRef),
      limitationCodes: flow
        ? [
            ...flow.limitationCodes,
            // Said when nothing in the handler states a shape. Without it an
            // empty accepted-field list reads as "this endpoint takes no
            // fields", which is a claim about the application.
            ...(flow.steps.some((step) => step.operation === 'VALIDATION')
              ? []
              : ['NO_DECLARED_REQUEST_SHAPE_IN_THIS_HANDLER']),
          ]
        : ['NO_TRACED_FLOW_FOR_THIS_CAPABILITY'],
    });
  }

  return capabilities;
}

/* ------------------------------------------------------------- the matching */

interface MatchCandidate {
  readonly backendId: string;
  readonly basis: ReconciliationMatchBasis;
}

/**
 * Every capability a requirement could be reaching, with why.
 *
 * Several bases can agree on one capability — a call relationship *and* a
 * matching method and path — and that agreement is recorded rather than
 * collapsed, because it is the difference between a pairing a reader will
 * accept at a glance and one they have to check.
 */
function candidatesFor(input: {
  readonly requirement: FrontendRequirementDto;
  readonly flow: DataFlowDto | undefined;
  readonly byId: ReadonlyMap<string, BackendCapabilityDto>;
  readonly bySubjectId: ReadonlyMap<string, BackendCapabilityDto>;
  readonly byAddress: ReadonlyMap<string, readonly BackendCapabilityDto[]>;
  /** Every method a capability answers, not only the one it displays. */
  readonly methodsOf: (capabilityId: string) => readonly string[];
  readonly index: GapGraphIndex;
  readonly experience: ExperienceModelDto;
}): MatchCandidate[] {
  const found: MatchCandidate[] = [];
  const { requirement, flow } = input;

  // 1. The call the walk resolved. The strongest thing there is: the
  //    extractor followed the call expression to the function that answers it.
  const step = flow ? boundaryStep(flow) : undefined;
  if (step?.subjectId) {
    const capability = input.bySubjectId.get(step.subjectId);
    if (capability) {
      found.push({
        backendId: capability.id,
        basis:
          step.operation === 'SERVER_ACTION' ? 'SERVER_ACTION_BINDING' : 'CALL_RELATIONSHIP',
      });
    }
  }

  // 2. A canonical CALLS/INVOKES/SUBMITS edge out of the subject the front end
  //    starts from. Reaches cases the flow walk did not enter — a control bound
  //    to an action it never traced past.
  for (const relationship of input.index.outgoing.get(requirement.subjectId ?? '') ?? []) {
    if (!relationship.targetSubjectId) continue;
    if (
      relationship.relationshipType !== 'CALLS' &&
      relationship.relationshipType !== 'INVOKES' &&
      relationship.relationshipType !== 'SUBMITS'
    ) {
      continue;
    }

    const capability = input.bySubjectId.get(relationship.targetSubjectId);
    if (capability) {
      found.push({
        backendId: capability.id,
        basis:
          relationship.relationshipType === 'SUBMITS'
            ? 'SERVER_ACTION_BINDING'
            : 'CALL_RELATIONSHIP',
      });
    }
  }

  // 3. Method and normalized path. A resolved address rather than a name: the
  //    front end wrote `/api/orders` and a handler answers `/api/orders`.
  if (requirement.path) {
    for (const capability of input.byAddress.get(requirement.path) ?? []) {
      // A requirement that names no method matches any method on that path;
      // one that names a method matches a capability that answers it. The
      // capability's *whole* method list is consulted rather than the single
      // one it displays, because a handler exporting GET and POST answers
      // both — and matching a POST caller to it is a pairing, not the
      // mismatch this phase exists to report.
      const answers = input.methodsOf(capability.id);

      if (
        requirement.method === undefined ||
        answers.length === 0 ||
        answers.includes(requirement.method)
      ) {
        found.push({ backendId: capability.id, basis: 'METHOD_AND_PATH' });
      }
    }
  }

  // 4. A schema both sides read. Never a pairing on its own — two endpoints
  //    validating with the same schema are two endpoints — so it is only added
  //    to capabilities another basis already reached.
  //
  //    Iterated over a snapshot rather than over `found` itself. Pushing into
  //    the array being walked meant each addition was re-examined and matched
  //    again: a form whose validation resolves to the same schema subject as
  //    the handler it calls looped until the array could not grow, and took
  //    the whole workspace run down with it.
  const validationSubjectId = flow?.steps.find((entry) => entry.operation === 'VALIDATION')
    ?.subjectId;
  if (validationSubjectId) {
    const reached = [...new Set(found.map((candidate) => candidate.backendId))];

    for (const backendId of reached) {
      const capability = input.byId.get(backendId);
      if (capability?.validationSubjectId === validationSubjectId) {
        found.push({ backendId, basis: 'SCHEMA_IDENTITY' });
      }
    }
  }

  return found;
}

/* ------------------------------------------------------- comparing contracts */

/**
 * Renames a traced flow proves.
 *
 * Only mappings the walk classified as a rename or a one-to-one move, and only
 * between two values it named. That is what makes `coupon` on the front end
 * and `couponCode` on the back end a *resolved* rename rather than a guess
 * from two similar words — the flow carries the value from one to the other.
 */
function renamesIn(flow: DataFlowDto | undefined): Map<string, string> {
  const renames = new Map<string, string>();
  if (!flow) return renames;

  const valuesById = new Map(flow.values.map((value) => [value.id, value]));

  for (const step of flow.steps) {
    for (const mapping of step.mappings) {
      if (mapping.kind !== 'RENAME' && mapping.kind !== 'ONE_TO_ONE') continue;
      if (mapping.inputValueIds.length !== 1 || mapping.outputValueIds.length !== 1) continue;

      const from = valuesById.get(mapping.inputValueIds[0] as string)?.name;
      const to = valuesById.get(mapping.outputValueIds[0] as string)?.name;
      if (from && to && from !== to) renames.set(from, to);
    }
  }

  return renames;
}

/**
 * The value type an HTML control produces.
 *
 * The two sides of a reconciliation state types in different vocabularies: a
 * form says `type="email"`, a schema says `string`. Comparing those directly
 * reports every email field in every application as a type conflict, which is
 * the most confident kind of wrong. This is the mapping the platform itself
 * applies — a control of each kind yields a value of one type — so a
 * comparison over it is checkable rather than a guess.
 *
 * A control kind absent from this table is left uncompared rather than
 * defaulted to `string`, because the table is meant to be a statement about
 * what the platform does and not a place to put assumptions.
 */
const CONTROL_VALUE_TYPE: Readonly<Record<string, string>> = {
  text: 'string',
  email: 'string',
  password: 'string',
  search: 'string',
  tel: 'string',
  url: 'string',
  hidden: 'string',
  textarea: 'string',
  date: 'string',
  'datetime-local': 'string',
  time: 'string',
  month: 'string',
  week: 'string',
  color: 'string',
  number: 'number',
  range: 'number',
  checkbox: 'boolean',
};

/** Both sides' types in one vocabulary, or nothing when they cannot be. */
function comparableType(type: string | undefined): string | undefined {
  if (type === undefined) return undefined;
  const lowered = type.toLowerCase();
  return CONTROL_VALUE_TYPE[lowered] ?? lowered;
}

function compareField(
  frontend: ReconciliationFieldDto,
  backend: ReconciliationFieldDto,
): {
  status: ReconciliationFieldStatus;
  difference?: string;
  conflictKind?: ReconciliationFieldRowDto['conflictKind'];
} {
  const frontendType = comparableType(frontend.type);
  const backendType = comparableType(backend.type);

  if (
    frontendType !== undefined &&
    backendType !== undefined &&
    frontendType !== backendType
  ) {
    return {
      status: 'TYPE_CONFLICT',
      difference: `the front end sends ${frontend.type ?? frontendType} and the back end declares ${backend.type ?? backendType}`,
    };
  }

  if (backend.required === true && frontend.required === false) {
    return {
      status: 'CONSTRAINT_CONFLICT',
      conflictKind: 'REQUIREDNESS',
      difference: 'the back end requires this field and the front end treats it as optional',
    };
  }

  const frontendEnum = frontend.enumValues;
  const backendEnum = backend.enumValues;
  if (frontendEnum && backendEnum) {
    const extra = frontendEnum.filter((value) => !backendEnum.includes(value));
    if (extra.length > 0) {
      return {
        status: 'CONSTRAINT_CONFLICT',
        conflictKind: 'ACCEPTED_VALUES',
        difference: `the front end can send ${extra.join(', ')}, which the back end does not accept`,
      };
    }
  }

  const looser = loosestFrontendBound(frontend, backend);
  if (looser) return { status: 'CONSTRAINT_CONFLICT', conflictKind: 'BOUND', difference: looser };

  return { status: 'MATCHED' };
}

/* --------------------------------------------------------- rule comparison */

/**
 * The dimensions a rule can be about, for the rules both sides can state.
 *
 * A closed list on purpose. A rule that does not map onto one of these is not
 * compared at all: two rule languages that share a word do not share a
 * meaning, and a comparison that guessed would report the disagreements it
 * invented as confidently as the ones it found.
 */
type ConstraintDimension =
  | 'MINIMUM_LENGTH'
  | 'MAXIMUM_LENGTH'
  | 'MINIMUM_VALUE'
  | 'MAXIMUM_VALUE';

/** An HTML validation attribute, as a dimension. The attribute says which. */
const HTML_RULE_DIMENSION: Readonly<Record<string, ConstraintDimension>> = {
  minlength: 'MINIMUM_LENGTH',
  maxlength: 'MAXIMUM_LENGTH',
  min: 'MINIMUM_VALUE',
  max: 'MAXIMUM_VALUE',
};

/**
 * A schema rule, as a dimension — which depends on the type it is written on.
 *
 * `.min(10)` on a string is ten characters and on a number is the value ten.
 * The same method, two different facts, and no way to tell them apart without
 * the declared type. Where the type is not established the rule is not
 * compared, because the alternative is comparing a length against a value.
 */
function schemaRuleDimension(rule: string, typeName: string | undefined): ConstraintDimension | undefined {
  const type = typeName?.toLowerCase();
  const lengthLike = type === 'string' || type === 'array';
  const valueLike = type === 'number' || type === 'bigint' || type === 'date';

  if (!lengthLike && !valueLike) return undefined;

  switch (rule) {
    case 'min':
    case 'gte':
      return lengthLike ? 'MINIMUM_LENGTH' : 'MINIMUM_VALUE';
    case 'max':
    case 'lte':
      return lengthLike ? 'MAXIMUM_LENGTH' : 'MAXIMUM_VALUE';
    default:
      return undefined;
  }
}

/** `maxlength 80` split back into the rule and its bound. */
function boundsByDimension(
  constraints: readonly string[],
  dimensionOf: (rule: string) => ConstraintDimension | undefined,
): Map<ConstraintDimension, number> {
  const bounds = new Map<ConstraintDimension, number>();

  for (const constraint of constraints) {
    const space = constraint.indexOf(' ');
    if (space < 0) continue;

    const dimension = dimensionOf(constraint.slice(0, space).toLowerCase());
    if (!dimension) continue;

    const bound = Number(constraint.slice(space + 1).trim());
    if (!Number.isFinite(bound)) continue;

    // The tightest of several, which is the one that governs.
    const existing = bounds.get(dimension);
    const tighter =
      existing === undefined
        ? bound
        : dimension === 'MAXIMUM_LENGTH' || dimension === 'MAXIMUM_VALUE'
          ? Math.min(existing, bound)
          : Math.max(existing, bound);
    bounds.set(dimension, tighter);
  }

  return bounds;
}

const DIMENSION_IN_WORDS: Readonly<Record<ConstraintDimension, string>> = {
  MINIMUM_LENGTH: 'a shortest length',
  MAXIMUM_LENGTH: 'a longest length',
  MINIMUM_VALUE: 'a smallest value',
  MAXIMUM_VALUE: 'a largest value',
};

/**
 * Where the form accepts something the server will reject.
 *
 * One direction only, and that is the whole design. A form that is stricter
 * than the server is a form that rejects early, which is a choice somebody may
 * have made on purpose; a form that is looser is a person filling a field in,
 * pressing the button and being told no by a server they cannot see. Only the
 * second is a broken experience, and only the second is reported.
 *
 * A rule one side states and the other does not is not compared at all. HTML
 * validation is not where a check has to live, and reading its absence as a
 * missing rule would turn every server-side check into a frontend defect —
 * an unknown presented as a finding.
 */
function loosestFrontendBound(
  frontend: ReconciliationFieldDto,
  backend: ReconciliationFieldDto,
): string | undefined {
  const frontendBounds = boundsByDimension(
    frontend.constraints,
    (rule) => HTML_RULE_DIMENSION[rule],
  );
  if (frontendBounds.size === 0) return undefined;

  const backendBounds = boundsByDimension(backend.constraints, (rule) =>
    schemaRuleDimension(rule, backend.type),
  );

  for (const [dimension, frontendBound] of frontendBounds) {
    const backendBound = backendBounds.get(dimension);
    if (backendBound === undefined) continue;

    const looser =
      dimension === 'MAXIMUM_LENGTH' || dimension === 'MAXIMUM_VALUE'
        ? frontendBound > backendBound
        : frontendBound < backendBound;

    if (looser) {
      return `the form accepts ${DIMENSION_IN_WORDS[dimension]} of ${String(frontendBound)} and the back end accepts ${String(backendBound)}, so a person can fill this field in and be rejected`;
    }
  }

  return undefined;
}

function buildFieldRows(input: {
  readonly requirement: FrontendRequirementDto;
  readonly capability: BackendCapabilityDto;
  readonly flow: DataFlowDto | undefined;
}): ReconciliationFieldRowDto[] {
  const renames = renamesIn(input.flow);
  const backendByName = new Map(
    input.capability.acceptedFields.map((field) => [field.name, field]),
  );
  const rows: ReconciliationFieldRowDto[] = [];
  const consumed = new Set<string>();

  for (const field of input.requirement.requestFields) {
    const renamedTo = renames.get(field.name);
    const direct = backendByName.get(field.name);
    const viaRename = renamedTo ? backendByName.get(renamedTo) : undefined;
    const backend = direct ?? viaRename;

    if (!backend) {
      rows.push({
        id: `field:${field.name}`,
        status: 'MISSING_ON_BACKEND',
        frontend: field,
        limitationCodes: input.capability.acceptedFields.length === 0
          ? ['BACKEND_CONTRACT_NOT_ESTABLISHED']
          : [],
      });
      continue;
    }

    consumed.add(backend.name);

    if (!direct && viaRename) {
      rows.push({
        id: `field:${field.name}`,
        status: 'RENAMED',
        frontend: field,
        backend,
        basis: 'FIELD_LINEAGE',
        difference: `carried from ${field.name} to ${backend.name} by a traced flow`,
        dataFlowId: input.flow?.flowId,
        limitationCodes: [],
      });
      continue;
    }

    const { status, difference, conflictKind } = compareField(field, backend);
    rows.push({
      id: `field:${field.name}`,
      status,
      frontend: field,
      backend,
      basis: 'FIELD_LINEAGE',
      difference,
      conflictKind,
      dataFlowId: input.flow?.flowId,
      limitationCodes: [],
    });
  }

  for (const field of input.capability.acceptedFields) {
    if (consumed.has(field.name)) continue;

    rows.push({
      id: `field:${field.name}`,
      status: 'MISSING_ON_FRONTEND',
      backend: field,
      limitationCodes: input.requirement.requestFields.length === 0
        ? ['FRONTEND_REQUEST_NOT_ESTABLISHED']
        : [],
    });
  }

  for (const field of input.requirement.expectedResponseFields) {
    const returned = input.capability.responseFields.some((entry) => entry.name === field.name);
    if (returned) continue;

    rows.push({
      id: `response:${field.name}`,
      status: input.capability.responseFields.length === 0 ? 'UNAVAILABLE' : 'MISSING_ON_BACKEND',
      frontend: field,
      limitationCodes:
        input.capability.responseFields.length === 0 ? ['BACKEND_RESPONSE_NOT_ESTABLISHED'] : [],
    });
  }

  return rows.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
}

function statusFor(input: {
  readonly rows: readonly ReconciliationFieldRowDto[];
  readonly candidates: readonly MatchCandidate[];
  readonly frontendEstablished: boolean;
  readonly backendEstablished: boolean;
}): ReconciliationStatus {
  const distinct = new Set(input.candidates.map((candidate) => candidate.backendId));
  if (distinct.size > 1) return 'AMBIGUOUS';
  if (distinct.size === 0) return 'FRONTEND_REQUIREMENT_UNMATCHED';

  // One side's contract was never established. Reporting every field of the
  // other side as missing would turn a gap in the analysis into a list of
  // things the application does not send — which is the one thing a
  // reconciliation table must never do.
  if (!input.frontendEstablished || !input.backendEstablished) return 'UNAVAILABLE';

  const conflicting = input.rows.some(
    (row) => row.status === 'TYPE_CONFLICT' || row.status === 'CONSTRAINT_CONFLICT',
  );
  if (conflicting) return 'CONFLICTING_CONTRACT';

  const unavailable = input.rows.some((row) => row.status === 'UNAVAILABLE');
  if (unavailable) return 'UNAVAILABLE';

  const missing = input.rows.some(
    (row) => row.status === 'MISSING_ON_BACKEND' || row.status === 'MISSING_ON_FRONTEND',
  );

  return missing ? 'PARTIALLY_MATCHED' : 'MATCHED';
}

const BASIS_WORDING: Readonly<Record<ReconciliationMatchBasis, string>> = {
  CALL_RELATIONSHIP: 'the source calls it directly, and the call was followed to it',
  RESOLVED_ROUTE_TARGET: 'the address written in the source resolves to the route it answers',
  SERVER_ACTION_BINDING: 'the framework binds this control to it',
  METHOD_AND_PATH: 'both sides state the same method and address',
  SCHEMA_IDENTITY: 'both sides read the same declared shape',
  FIELD_LINEAGE: 'a traced flow carries the data from one to the other',
  DECLARED: 'somebody wrote this binding down',
};

/**
 * Everything reconciled, in one pass.
 *
 * Bounded on the number of records rather than on time, so the same snapshot
 * always produces the same set — a time bound would make two runs over one
 * commit disagree, and snapshot comparison would report the difference as
 * change in the application.
 */
export function reconcileFrontendAndBackend(input: ReconciliationInput): ReconciliationResult {
  const frontend = buildFrontendRequirements(input);
  const backend = buildBackendCapabilities(input);

  const byId = new Map(backend.map((capability) => [capability.id, capability]));
  const bySubjectId = new Map(
    backend
      .filter((capability) => capability.subjectId !== undefined)
      .map((capability) => [capability.subjectId as string, capability]),
  );

  const byAddress = new Map<string, BackendCapabilityDto[]>();
  for (const capability of backend) {
    if (!capability.path) continue;
    const existing = byAddress.get(capability.path);
    if (existing) existing.push(capability);
    else byAddress.set(capability.path, [capability]);
  }

  // The full method list, kept beside the capabilities rather than on them.
  // The contract carries one method because that is what a reader is shown;
  // matching needs all of them, and a handler answering two is common enough
  // that treating it as answering the first is a false mismatch waiting to
  // happen.
  const methodsByCapability = new Map<string, readonly string[]>(
    backend.map((capability) => [
      capability.id,
      capability.subjectId
        ? methodsOf(input.index.subjectsById.get(capability.subjectId) ?? ({} as CanonicalSystemSubject))
        : [],
    ]),
  );

  const flowsByRequirement = new Map(
    input.dataFlows.map((flow) => [flow.flowId, flow] as const),
  );

  const records: ReconciliationRecordDto[] = [];
  const matchedBackendIds = new Set<string>();
  let truncated = false;

  for (const requirement of frontend) {
    if (records.length >= input.limit) {
      truncated = true;
      break;
    }

    const flowId = requirement.id.split(':')[1] ?? '';
    const flow = flowsByRequirement.get(flowId);

    const candidates = candidatesFor({
      requirement,
      flow,
      byId,
      bySubjectId,
      byAddress,
      methodsOf: (capabilityId) => methodsByCapability.get(capabilityId) ?? [],
      index: input.index,
      experience: input.experience,
    });

    const distinct = [...new Set(candidates.map((candidate) => candidate.backendId))];
    const capability = distinct.length === 1 ? byId.get(distinct[0] as string) : undefined;
    for (const id of distinct) matchedBackendIds.add(id);

    const rows = capability ? buildFieldRows({ requirement, capability, flow }) : [];
    const status = statusFor({
      rows,
      candidates,
      frontendEstablished: requirement.requestFields.length > 0,
      backendEstablished: (capability?.acceptedFields.length ?? 0) > 0,
    });
    const basis = [...new Set(candidates.map((candidate) => candidate.basis))].sort();

    records.push({
      id: `rec:${requirement.id}`,
      status,
      frontend: requirement,
      backend: capability,
      candidateBackendIds: distinct.length > 1 ? distinct.sort() : [],
      basis,
      matchExplanation:
        basis.length === 0
          ? 'No path from this request to anything on the server side was established.'
          : `Paired because ${basis.map((entry) => BASIS_WORDING[entry]).join('; and because ')}.`,
      fields: rows,
      derivation: capability ? requirement.derivation : 'UNKNOWN',
      limitationCodes: [...requirement.limitationCodes],
    });
  }

  // Something inside the repository calls this, even if no front end does.
  // A service reached by two route handlers is used; reporting it as
  // uncalled would be true only of the browser, which is not where the
  // question comes from.
  const calledFromAnywhere = new Set<string>();
  for (const capability of backend) {
    if (!capability.subjectId) continue;
    const inbound = input.index.incoming.get(capability.subjectId) ?? [];
    const called = inbound.some(
      (relationship) =>
        relationship.relationshipType === 'CALLS' ||
        relationship.relationshipType === 'INVOKES' ||
        relationship.relationshipType === 'SUBMITS' ||
        relationship.relationshipType === 'HANDLES',
    );
    if (called) calledFromAnywhere.add(capability.id);
  }

  // Capabilities nothing reached. Filtered by expectation three ways rather
  // than reported wholesale: a webhook with no frontend caller is a correctly
  // built webhook, a service is not something a front end calls, and a
  // capability something in the repository calls is used.
  const unusedBackendIds = backend
    .filter(
      (capability) =>
        FRONTEND_REACHABLE.has(capability.kind) &&
        !matchedBackendIds.has(capability.id) &&
        !calledFromAnywhere.has(capability.id) &&
        !capability.declaredExternalEntryPoint,
    )
    .map((capability) => capability.id)
    .sort();

  for (const id of unusedBackendIds) {
    if (records.length >= input.limit) {
      truncated = true;
      break;
    }

    const capability = byId.get(id);
    if (!capability) continue;

    records.push({
      id: `rec:${id}`,
      status: 'BACKEND_CAPABILITY_UNUSED',
      backend: capability,
      candidateBackendIds: [],
      basis: [],
      matchExplanation:
        'No frontend request in this snapshot was found reaching this. That is a statement about what was analysed, not that nothing uses it.',
      fields: [],
      derivation: capability.derivation,
      limitationCodes: [...capability.limitationCodes],
    });
  }

  return {
    records,
    frontend,
    backend,
    unusedBackendIds,
    eligible: frontend.length + backend.length,
    reconciled: truncated ? records.length : frontend.length + backend.length,
    truncated,
  };
}

/** Evidence for a record, from whichever side has it. */
export function reconciliationEvidence(record: ReconciliationRecordDto): EvidenceRef[] {
  return [...(record.frontend?.evidence ?? []), ...(record.backend?.evidence ?? [])];
}
