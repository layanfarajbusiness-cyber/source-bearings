/**
 * Following a value through one function, and through the functions it calls.
 *
 * This is where the phase's accuracy rules are actually enforced, so they are
 * worth stating in the terms this file works in.
 *
 * **A call is not a field transfer.** A `CallExpression` produces a step.
 * Whether that step also produces *mappings* depends on whether the arguments
 * could be read: `save(payload)` where `payload` is a tracked object maps that
 * object in; `save(buildPayload())` where the builder could not be opened maps
 * nothing and says why. The two shapes are separate in the output for exactly
 * this reason.
 *
 * **An unknown transformation is not the identity function.** Where a helper
 * cannot be opened, its output is a fresh `UNKNOWN` value — never the input
 * passed through — so a reader following `email` into an opaque helper is told
 * the trail stops there rather than shown `email` coming out the other side.
 *
 * **Nothing is inferred from a name.** `db.user.create` is a database create
 * because `db` resolves, through the import graph, to a module that imports a
 * supported client, and because `create` is a listed Prisma verb. A variable
 * called `db` that resolves to nothing produces an unresolved call.
 *
 * **Every branch a reader would care about survives.** A guard clause becomes
 * a validation step with a true arm that ends in an error output and a false
 * arm that carries on. Collapsing them would turn a rejection path into
 * nothing at all.
 */
import { Node, SyntaxKind } from 'ts-morph';
import type {
  DataFlowConstraintDto,
  DataFlowFieldMappingDto,
  DataFlowOperation,
  DataFlowStoreOperationDto,
  DataFlowTerminalKind,
  DataFlowValueKind,
  EvidenceRef,
  KnowledgeDerivationState,
} from '@procli/contracts';
import { stableHash } from '@procli/shared/stable-hash';

import { bindingsFor, resolveSpecifier, type NameBinding } from '../page-model/module-graph';
import type { Snapshot } from '../page-model/source-project';
import {
  CACHE_VERBS,
  DRIZZLE_VERBS,
  EVENT_METHODS,
  KNEX_VERBS,
  MONGOOSE_VERBS,
  PRISMA_VERBS,
  QUEUE_METHODS,
  SUPABASE_VERBS,
  VALIDATION_METHODS,
  adapterForSpecifier,
  type AdapterEntry,
} from './adapters';
import {
  DATA_FLOW_LIMITATIONS,
  MAX_BRANCHES_PER_FUNCTION,
  MAX_CALL_DEPTH,
  MAX_STEPS_PER_FLOW,
} from './data-flow.constants';
import { evidenceForAstNode, type EvidenceContext } from './evidence';
import { GLOBAL_BUILTINS, STRING_BUILTINS, lookup, type BuiltinSpec } from './builtins';
import { negate, summarizeCondition } from './conditions';
import { PLAIN_MAPPING_SUMMARIES } from './narrative';
import { findSchemaDeclaration, literalPropertyName, readSchemaShape } from './schemas';
import type { SubjectIndex } from './subject-index';
import type { DraftEdge, DraftGroup, DraftStep, Evaluation } from './types';
import { ValueRegistry } from './values';

/* ------------------------------------------------------------------- state */

export interface TraceState {
  readonly snapshot: Snapshot;
  readonly context: EvidenceContext;
  readonly subjects: SubjectIndex;
  readonly values: ValueRegistry;
  readonly flowKey: string;
  readonly steps: DraftStep[];
  readonly edges: DraftEdge[];
  readonly groups: DraftGroup[];
  readonly limitations: Set<string>;
  readonly terminals: {
    stepId: string;
    kind: DataFlowTerminalKind;
    label: string;
    limitationCodes: string[];
  }[];
  readonly unresolved: {
    stepId: string;
    target?: string;
    reason: string;
    plainReason: string;
    limitationCodes: string[];
  }[];
  /**
   * The values the reconstructed page already minted for this form's controls,
   * by submitted field name.
   *
   * Seeded before the walk so `formData.get('email')` binds to the *same*
   * value the control on the page produced, rather than to a second one that
   * happens to share a name. Without this the mapping table shows two
   * unrelated “email” values and a reader cannot follow the visible label past
   * the form boundary — which is the one connection this phase exists to make.
   */
  readonly formValues: Map<string, string>;
  truncation: { depth: boolean; steps: boolean };
  sequence: number;
}

export function createTraceState(input: {
  readonly snapshot: Snapshot;
  readonly context: EvidenceContext;
  readonly subjects: SubjectIndex;
  readonly flowKey: string;
}): TraceState {
  return {
    snapshot: input.snapshot,
    context: input.context,
    subjects: input.subjects,
    values: new ValueRegistry(input.flowKey),
    flowKey: input.flowKey,
    steps: [],
    edges: [],
    groups: [],
    limitations: new Set<string>(),
    terminals: [],
    unresolved: [],
    formValues: new Map<string, string>(),
    truncation: { depth: false, steps: false },
    sequence: 0,
  };
}

/**
 * One function body being walked.
 *
 * `bindings` maps an identifier to the values it currently holds — plural,
 * because `const x = a ?? b` gives `x` two possible origins and choosing one
 * would be a guess. `previous` is the set of steps the next step follows,
 * which is a set rather than one id because both arms of a branch flow into
 * whatever comes after them.
 */
/**
 * One step the next step will follow, and how it is reached.
 *
 * The edge kind belongs to the *predecessor* rather than to the frame, because
 * an arm of a branch that produces no step of its own still has to contribute
 * a labelled edge. `if (x) { total = a * 0.9 } else { total = a }` emits a step
 * in one arm and nothing in the other; with one edge kind per frame the
 * silent arm's "otherwise" was lost and the reader saw a choice with one
 * outcome.
 */
interface Predecessor {
  readonly stepId: string;
  readonly kind?: DraftEdge['kind'];
  readonly condition?: string;
  readonly conditionSummary?: string;
}

interface Frame {
  readonly file: string;
  readonly depth: number;
  readonly seen: ReadonlySet<string>;
  readonly groupId: string;
  readonly bindings: Map<string, readonly string[]>;
  /**
   * The names this function declares as parameters.
   *
   * What makes `request.json()` a request read is that `request` is the
   * argument the framework hands the handler, not that it is spelled
   * `request`. Without this the walker recognised any local of that name -
   * `const request = buildProviderRequest(order)` produced "the JSON body of
   * the request is read", reported as proven, and became the flow's starting
   * point.
   */
  readonly parameterNames: ReadonlySet<string>;
  previous: Predecessor[];
  returns: string[];
  terminated: boolean;
  branches: number;
}

function forkFrame(
  frame: Frame,
  pendingEdge?: { kind: DraftEdge['kind']; condition?: string; conditionSummary?: string },
): Frame {
  return {
    file: frame.file,
    depth: frame.depth,
    seen: frame.seen,
    groupId: frame.groupId,
    bindings: new Map(frame.bindings),
    parameterNames: frame.parameterNames,
    previous: frame.previous.map((entry) =>
      pendingEdge ? { stepId: entry.stepId, ...pendingEdge } : { ...entry },
    ),
    returns: [],
    terminated: false,
    branches: frame.branches,
  };
}

/* ------------------------------------------------------------ step emission */

interface EmitInput {
  readonly operation: DataFlowOperation;
  readonly label: string;
  readonly technicalSymbol?: string;
  readonly inputValueIds?: readonly string[];
  readonly outputValueIds?: readonly string[];
  readonly mappings?: readonly DataFlowFieldMappingDto[];
  readonly subjectId?: string;
  readonly store?: DataFlowStoreOperationDto;
  readonly externalTarget?: string;
  readonly unresolvedTarget?: string;
  readonly routeSubjectId?: string;
  readonly condition?: string;
  readonly conditionSummary?: string;
  readonly asynchronous?: boolean;
  readonly derivation: KnowledgeDerivationState;
  readonly evidence: readonly EvidenceRef[];
  readonly limitationCodes?: readonly string[];
}

/**
 * Adds a step and wires it to whatever came before.
 *
 * Returns `undefined` once the step budget is spent. Every caller checks,
 * because a step that was never added must not become an edge to nowhere — a
 * dangling edge is the shape a reader reads as "the trail stops here", and the
 * trail stopping because of a budget is a different fact from the trail
 * stopping because the evidence did. The budget is reported separately.
 */
function emit(state: TraceState, frame: Frame, input: EmitInput): string | undefined {
  if (state.steps.length >= MAX_STEPS_PER_FLOW) {
    state.truncation.steps = true;
    state.limitations.add(DATA_FLOW_LIMITATIONS.STEP_LIMIT_REACHED);
    return undefined;
  }

  state.sequence += 1;
  const id = `dfs_${stableHash(`${state.flowKey}::${String(state.sequence)}`)}`;

  state.steps.push({
    id,
    subjectId: input.subjectId,
    operation: input.operation,
    label: input.label,
    technicalSymbol: input.technicalSymbol,
    inputValueIds: [...new Set(input.inputValueIds ?? [])],
    outputValueIds: [...new Set(input.outputValueIds ?? [])],
    mappings: input.mappings ?? [],
    condition: input.condition,
    conditionSummary: input.conditionSummary,
    asynchronous: input.asynchronous ?? false,
    store: input.store,
    externalTarget: input.externalTarget,
    unresolvedTarget: input.unresolvedTarget,
    routeSubjectId: input.routeSubjectId,
    groupId: frame.groupId,
    derivation: input.derivation,
    evidence: [...input.evidence],
    limitationCodes: [...new Set(input.limitationCodes ?? [])].sort(),
  });

  const group = state.groups.find((entry) => entry.id === frame.groupId);
  if (group) group.stepIds.push(id);

  for (const from of frame.previous) {
    const kind = from.kind ?? (frame.previous.length > 1 ? 'MERGE' : 'SEQUENCE');

    state.edges.push({
      id: `dfe_${stableHash(`${from.stepId}->${id}::${kind}`)}`,
      fromStepId: from.stepId,
      toStepId: id,
      kind,
      // The fields this edge carries are the ones the next step consumes and
      // the previous step produced. An edge that claimed to carry everything
      // in scope would put field names on a connection that never moved them.
      carriedValueIds: carriedBetween(state, from.stepId, input.inputValueIds ?? []),
      condition: from.condition,
      conditionSummary: from.conditionSummary,
      derivation: 'PROVEN',
      evidence: [],
      limitationCodes: [],
    });
  }

  frame.previous = [{ stepId: id }];
  return id;
}

function carriedBetween(
  state: TraceState,
  fromStepId: string,
  consumed: readonly string[],
): string[] {
  const from = state.steps.find((step) => step.id === fromStepId);
  if (!from) return [];
  const produced = new Set(from.outputValueIds);
  return consumed.filter((valueId) => produced.has(valueId)).sort();
}

function recordTerminal(
  state: TraceState,
  stepId: string,
  kind: DataFlowTerminalKind,
  label: string,
  limitationCodes: readonly string[] = [],
): void {
  state.terminals.push({ stepId, kind, label, limitationCodes: [...limitationCodes] });
}

function recordUnresolved(
  state: TraceState,
  stepId: string,
  reason: string,
  target?: string,
  limitationCodes: readonly string[] = [],
  plainReason?: string,
): void {
  state.unresolved.push({
    stepId,
    target,
    reason,
    // Defaults to the reason itself, because most reasons name nothing. A
    // caller whose reason quotes a specifier or a path passes the source-free
    // wording explicitly; that is the only way this stays checkable.
    plainReason: plainReason ?? reason,
    limitationCodes: [...limitationCodes],
  });
}

/* ------------------------------------------------------------ entry point */

export interface TraceFunctionInput {
  readonly file: string;
  /** The function-like declaration to walk. */
  readonly declaration: Node;
  readonly label: string;
  readonly symbolName?: string;
  readonly subjectId?: string;
  /** Values bound to the declared parameters, in order. */
  readonly argumentValueIds?: readonly (readonly string[])[];
  readonly depth?: number;
  readonly seen?: ReadonlySet<string>;
  readonly previous?: readonly string[];
  readonly bindings?: ReadonlyMap<string, readonly string[]>;
  /**
   * True for a function the framework calls with its own props.
   *
   * An App Router page receives `params` and `searchParams` by convention, and
   * nothing in the file says where they come from — the binding is the
   * framework's, not the repository's. Naming them as inputs is therefore a
   * framework-binding claim rather than an inference from a variable's name,
   * which is why it is only made where the caller knows this is such a
   * function.
   */
  readonly frameworkProps?: boolean;
}

export interface TraceFunctionResult {
  readonly returnValueIds: readonly string[];
  readonly lastStepIds: readonly string[];
  readonly groupId: string;
}

/**
 * Walks one function, producing steps, edges and values.
 *
 * The group it opens is what lets the interface collapse a service's internals
 * behind one box and expand them a step at a time, which is the difference
 * between a readable diagram and the whole repository drawn at once.
 */
export function traceFunction(
  state: TraceState,
  input: TraceFunctionInput,
): TraceFunctionResult {
  const groupId = `dfg_${stableHash(`${state.flowKey}::${input.file}::${input.symbolName ?? input.label}`)}`;

  if (!state.groups.some((group) => group.id === groupId)) {
    state.groups.push({
      id: groupId,
      label: input.label,
      subjectId: input.subjectId,
      stepIds: [],
    });
  }

  const frame: Frame = {
    file: input.file,
    depth: input.depth ?? 0,
    seen: input.seen ?? new Set<string>(),
    groupId,
    bindings: new Map(input.bindings ?? []),
    parameterNames: new Set(
      Node.isFunctionDeclaration(input.declaration) ||
      Node.isArrowFunction(input.declaration) ||
      Node.isFunctionExpression(input.declaration) ||
      Node.isMethodDeclaration(input.declaration)
        ? input.declaration.getParameters().map((parameter) => parameter.getName())
        : [],
    ),
    previous: (input.previous ?? []).map((stepId) => ({ stepId })),
    returns: [],
    terminated: false,
    branches: 0,
  };

  bindParameters(state, frame, input.declaration, input.argumentValueIds ?? []);
  if (input.frameworkProps) emitFrameworkInputs(state, frame, input.declaration);

  const body = functionBody(input.declaration);
  if (!body) {
    state.limitations.add(DATA_FLOW_LIMITATIONS.HELPER_BODY_NOT_ESTABLISHED);
    return {
      returnValueIds: [],
      lastStepIds: frame.previous.map((entry) => entry.stepId),
      groupId,
    };
  }

  if (Node.isBlock(body)) walkStatements(state, frame, body.getStatements());
  else {
    // A concise arrow body is one expression whose value is the return value.
    const evaluation = evaluate(state, frame, body);
    frame.returns.push(...evaluation.valueIds);
  }

  return {
    returnValueIds: [...new Set(frame.returns)],
    lastStepIds: frame.previous.map((entry) => entry.stepId),
    groupId,
  };
}

/**
 * The props the framework hands a page, named as inputs.
 *
 * `params` and `searchParams` are App Router conventions: the framework binds
 * them, so the evidence is the function's own signature plus the framework's
 * documented contract. Derivation is `INFERRED` rather than `PROVEN` because
 * nothing in the repository states it — which is exactly the distinction the
 * five derivation states exist to carry.
 */
function emitFrameworkInputs(state: TraceState, frame: Frame, declaration: Node): void {
  const conventions: readonly [string, DataFlowOperation, string][] = [
    ['params', 'ROUTE_PARAMETER', 'The values taken from the address are available here'],
    ['searchParams', 'SEARCH_PARAMETER', 'The values from the query string are available here'],
  ];

  for (const [name, operation, label] of conventions) {
    const bound = frame.bindings.get(name);
    if (!bound || bound.length === 0) continue;

    emit(state, frame, {
      operation,
      label,
      technicalSymbol: name,
      outputValueIds: bound,
      derivation: 'INFERRED',
      evidence: [
        evidenceForAstNode({
          context: state.context,
          path: frame.file,
          node: declaration,
          label: `Next.js App Router supplies \`${name}\` to this page`,
          symbolName: name,
          confidence: 'MEDIUM',
        }),
      ],
    });
  }
}

function functionBody(declaration: Node): Node | undefined {
  if (
    Node.isFunctionDeclaration(declaration) ||
    Node.isFunctionExpression(declaration) ||
    Node.isArrowFunction(declaration) ||
    Node.isMethodDeclaration(declaration)
  ) {
    return declaration.getBody();
  }
  if (Node.isVariableDeclaration(declaration)) {
    const initializer = declaration.getInitializer();
    return initializer ? functionBody(initializer) : undefined;
  }
  return undefined;
}

function parametersOf(declaration: Node): Node[] {
  if (
    Node.isFunctionDeclaration(declaration) ||
    Node.isFunctionExpression(declaration) ||
    Node.isArrowFunction(declaration) ||
    Node.isMethodDeclaration(declaration)
  ) {
    return declaration.getParameters();
  }
  if (Node.isVariableDeclaration(declaration)) {
    const initializer = declaration.getInitializer();
    return initializer ? parametersOf(initializer) : [];
  }
  return [];
}

/**
 * Binds declared parameters to the values the caller passed.
 *
 * A parameter with no matching argument is bound to a fresh `UNKNOWN` value
 * rather than left unbound: an unbound identifier later reads as "a value from
 * nowhere", while an explicitly unknown one reads as what it is — a value this
 * walk did not establish.
 */
function bindParameters(
  state: TraceState,
  frame: Frame,
  declaration: Node,
  argumentValueIds: readonly (readonly string[])[],
): void {
  const parameters = parametersOf(declaration);

  parameters.forEach((parameter, index) => {
    if (!Node.isParameterDeclaration(parameter)) return;
    const nameNode = parameter.getNameNode();
    const supplied = argumentValueIds[index];

    const typeName = parameter.getTypeNode()?.getText();

    if (Node.isIdentifier(nameNode)) {
      const name = nameNode.getText();
      if (supplied && supplied.length > 0) {
        frame.bindings.set(name, supplied);
        return;
      }
      frame.bindings.set(name, [
        state.values.register({
          name,
          kind: valueKindForType(typeName),
          typeName,
          derivation: 'RESOLVED',
          discriminator: `param::${frame.file}::${parameter.getStartLineNumber()}::${String(index)}`,
          evidence: [
            evidenceForAstNode({
              context: state.context,
              path: frame.file,
              node: parameter,
              label: `Parameter \`${name}\` declared here`,
              symbolName: name,
            }),
          ],
        }),
      ]);
      return;
    }

    if (Node.isObjectBindingPattern(nameNode)) {
      const sourceIds =
        supplied && supplied.length > 0
          ? supplied
          : [
              state.values.register({
                name: 'props',
                visibleLabel: 'What this function receives',
                kind: 'OBJECT',
                typeName,
                derivation: 'RESOLVED',
                discriminator: `param::${frame.file}::${parameter.getStartLineNumber()}::${String(index)}`,
                evidence: [
                  evidenceForAstNode({
                    context: state.context,
                    path: frame.file,
                    node: parameter,
                    label: 'Destructured parameter declared here',
                  }),
                ],
              }),
            ];
      destructureObject(state, frame, nameNode, sourceIds, parameter);
    }
  });
}

function valueKindForType(typeName: string | undefined): DataFlowValueKind {
  if (!typeName) return 'UNKNOWN';
  if (/\[\]$|^Array</.test(typeName)) return 'COLLECTION';
  if (/^(string|number|boolean|bigint|Date)$/.test(typeName)) return 'SCALAR';
  if (/^\{|^Record</.test(typeName)) return 'OBJECT';
  return 'UNKNOWN';
}

/* -------------------------------------------------------------- statements */

function walkStatements(state: TraceState, frame: Frame, statements: readonly Node[]): void {
  for (const statement of statements) {
    if (frame.terminated) return;
    if (state.steps.length >= MAX_STEPS_PER_FLOW) {
      state.truncation.steps = true;
      state.limitations.add(DATA_FLOW_LIMITATIONS.STEP_LIMIT_REACHED);
      return;
    }
    walkStatement(state, frame, statement);
  }
}

function walkStatement(state: TraceState, frame: Frame, statement: Node): void {
  if (Node.isVariableStatement(statement)) {
    for (const declaration of statement.getDeclarations()) {
      const initializer = declaration.getInitializer();
      if (!initializer) continue;
      const evaluation = evaluate(state, frame, initializer);
      assignTo(state, frame, declaration.getNameNode(), evaluation, declaration);
    }
    return;
  }

  if (Node.isExpressionStatement(statement)) {
    const expression = statement.getExpression();
    if (Node.isBinaryExpression(expression) && expression.getOperatorToken().getText() === '=') {
      const evaluation = evaluate(state, frame, expression.getRight());
      const left = expression.getLeft();
      if (Node.isIdentifier(left)) frame.bindings.set(left.getText(), evaluation.valueIds);
      return;
    }
    evaluate(state, frame, expression);
    return;
  }

  if (Node.isReturnStatement(statement)) {
    walkReturn(state, frame, statement);
    return;
  }

  if (Node.isThrowStatement(statement)) {
    const expression = statement.getExpression();
    const stepId = emit(state, frame, {
      operation: 'ERROR_OUTPUT',
      label: 'The source throws an error here',
      technicalSymbol: expression ? shortText(expression) : undefined,
      inputValueIds: expression ? referencedValues(state, frame, expression) : [],
      derivation: 'PROVEN',
      evidence: [
        evidenceForAstNode({
          context: state.context,
          path: frame.file,
          node: statement,
          label: 'Error thrown here',
        }),
      ],
    });
    if (stepId) recordTerminal(state, stepId, 'ERROR_OUTPUT', 'An error is raised');
    frame.terminated = true;
    return;
  }

  if (Node.isIfStatement(statement)) {
    walkIf(state, frame, statement);
    return;
  }

  if (Node.isTryStatement(statement)) {
    walkTry(state, frame, statement);
    return;
  }

  if (Node.isBlock(statement)) {
    walkStatements(state, frame, statement.getStatements());
    return;
  }

  if (
    Node.isForOfStatement(statement) ||
    Node.isForInStatement(statement) ||
    Node.isForStatement(statement) ||
    Node.isWhileStatement(statement) ||
    Node.isDoStatement(statement)
  ) {
    // Walked once, and said so. A loop body executed an unknown number of
    // times is still one set of operations on one shape of value; walking it
    // repeatedly would multiply the steps without adding a fact, and not
    // walking it at all would lose every database call inside a loop.
    state.limitations.add(DATA_FLOW_LIMITATIONS.LOOP_BODY_WALKED_ONCE);
    const body = statement.getStatement();
    if (Node.isForOfStatement(statement)) bindLoopVariable(state, frame, statement);
    walkStatement(state, frame, body);
    return;
  }

  if (Node.isSwitchStatement(statement)) {
    const arms: Frame[] = [];
    for (const clause of statement.getClauses()) {
      if (frame.branches >= MAX_BRANCHES_PER_FUNCTION) {
        state.limitations.add(DATA_FLOW_LIMITATIONS.BRANCH_LIMIT_REACHED);
        break;
      }
      frame.branches += 1;
      const arm = forkFrame(frame, {
        kind: 'BRANCH_TRUE',
        condition: Node.isCaseClause(clause) ? shortText(clause.getExpression()) : undefined,
        conditionSummary: Node.isCaseClause(clause)
          ? 'One case of a choice the source makes'
          : 'The fallback case of a choice the source makes',
      });
      walkStatements(state, arm, clause.getStatements());
      arms.push(arm);
    }
    mergeArms(frame, arms);
    return;
  }

  // Anything else (declarations, labelled statements, `debugger`) contributes
  // no data movement. Silence here is correct: a step for it would be a step
  // that carries nothing and explains nothing.
}

function bindLoopVariable(state: TraceState, frame: Frame, statement: Node): void {
  if (!Node.isForOfStatement(statement)) return;
  const initializer = statement.getInitializer();
  const collection = evaluate(state, frame, statement.getExpression());

  if (Node.isVariableDeclarationList(initializer)) {
    // One item of the list is its own value, not the list.
    //
    // Binding the loop variable straight to the collection made the element
    // and the collection the same value, so `for (const line of order.lines)
    // await db.lineItem.create({ data: line })` recorded the *whole*
    // `order.lines` collection as written into a single row. `.map` and
    // `.forEach` already mint a distinct element for exactly this reason; a
    // `for...of` is the same shape written another way.
    const element = state.values.register({
      name: 'item',
      visibleLabel: 'One item of the list',
      kind: 'UNKNOWN',
      candidateOriginValueIds: collection.valueIds,
      derivation: collection.valueIds.length > 0 ? 'RESOLVED' : 'UNKNOWN',
      discriminator: `loopitem::${frame.file}::${String(statement.getStart())}`,
      evidence: [
        evidenceForAstNode({
          context: state.context,
          path: frame.file,
          node: statement,
          label: 'Each item of the list is handled here',
        }),
      ],
    });

    for (const declaration of initializer.getDeclarations()) {
      assignTo(state, frame, declaration.getNameNode(), { valueIds: [element] }, declaration);
    }
  }
}

function walkReturn(state: TraceState, frame: Frame, statement: Node): void {
  if (!Node.isReturnStatement(statement)) return;
  const expression = statement.getExpression();

  if (!expression) {
    frame.terminated = true;
    return;
  }

  const evaluation = evaluate(state, frame, expression);
  frame.returns.push(...evaluation.valueIds);

  // A return whose expression already produced a response, redirect or error
  // step needs no second step: the response *is* the output. Adding one would
  // double-count every handler's terminal.
  const last = state.steps.find((step) => step.id === evaluation.stepId);
  if (last && isOutputOperation(last.operation)) {
    frame.terminated = true;
    return;
  }

  const stepId = emit(state, frame, {
    operation: 'RETURNED_RESPONSE',
    label: 'The function returns this value to its caller',
    technicalSymbol: shortText(expression),
    inputValueIds: evaluation.valueIds,
    outputValueIds: evaluation.valueIds,
    derivation: evaluation.unknown ? 'UNKNOWN' : 'PROVEN',
    evidence: [
      evidenceForAstNode({
        context: state.context,
        path: frame.file,
        node: statement,
        label: 'Value returned here',
      }),
    ],
    limitationCodes: evaluation.unknown
      ? [DATA_FLOW_LIMITATIONS.FIELD_LINEAGE_NOT_ESTABLISHED]
      : [],
  });

  if (stepId) recordTerminal(state, stepId, 'SERVER_RESPONSE', 'A value is returned to the caller');
  frame.terminated = true;
}

function isOutputOperation(operation: DataFlowOperation): boolean {
  return (
    operation === 'RETURNED_RESPONSE' ||
    operation === 'REDIRECT_RESULT' ||
    operation === 'ERROR_OUTPUT' ||
    operation === 'RENDERED_OUTPUT'
  );
}

/**
 * A branch, and in particular a guard.
 *
 * A guard — an `if` whose only job is to return or throw — is the shape most
 * validation takes in a repository that does not use a schema library, so it
 * becomes a validation step with two named arms rather than an ordinary
 * branch. The accepted path and the rejected path are both visible, which is
 * what the phase requires of every validation.
 */
function walkIf(state: TraceState, frame: Frame, statement: Node): void {
  if (!Node.isIfStatement(statement)) return;

  const condition = statement.getExpression();
  const conditionText = shortText(condition);
  const summary = summarizeCondition(condition);
  const inputs = referencedValues(state, frame, condition);

  if (frame.branches >= MAX_BRANCHES_PER_FUNCTION) {
    state.limitations.add(DATA_FLOW_LIMITATIONS.BRANCH_LIMIT_REACHED);
    return;
  }
  frame.branches += 1;

  const thenBranch = statement.getThenStatement();
  const elseBranch = statement.getElseStatement();
  const guard = elseBranch === undefined && exitsImmediately(thenBranch);

  const stepId = emit(state, frame, {
    operation: guard ? 'VALIDATION' : 'FUNCTION_CALL',
    label: guard
      ? 'The source checks this before going further'
      : 'The source chooses between two paths here',
    technicalSymbol: conditionText,
    inputValueIds: inputs,
    outputValueIds: inputs,
    condition: conditionText,
    conditionSummary: summary,
    derivation: 'PROVEN',
    evidence: [
      evidenceForAstNode({
        context: state.context,
        path: frame.file,
        node: condition,
        label: guard ? 'Guard clause checked here' : 'Branch condition evaluated here',
      }),
    ],
  });

  if (!stepId) return;

  const thenFrame = forkFrame(frame, {
    kind: 'BRANCH_TRUE',
    condition: conditionText,
    conditionSummary: summary,
  });
  walkStatement(state, thenFrame, thenBranch);

  const elseFrame = forkFrame(frame, {
    kind: 'BRANCH_FALSE',
    condition: conditionText,
    conditionSummary: negate(summary),
  });
  if (elseBranch) walkStatement(state, elseFrame, elseBranch);

  frame.returns.push(...thenFrame.returns, ...elseFrame.returns);

  if (guard) {
    // The rejected arm ended; the accepted path is the false arm, and the
    // frame carries on there. Recording it as the false arm rather than as
    // "after the if" is what puts the accepted path on the diagram.
    frame.previous = elseFrame.previous;
    return;
  }

  mergeArms(frame, [thenFrame, elseFrame]);
}

/**
 * Both arms flowing into whatever comes next.
 *
 * An arm that emitted no step keeps its own edge label, so the connection from
 * the choice to whatever follows still reads "otherwise" rather than merging
 * anonymously. De-duplicated by predecessor *and* label, because the same step
 * can legitimately be reached two ways.
 */
function mergeArms(frame: Frame, arms: readonly Frame[]): void {
  const open = arms.filter((arm) => !arm.terminated);
  const seen = new Set<string>();
  const previous: Predecessor[] = [];

  for (const arm of open) {
    for (const entry of arm.previous) {
      const key = `${entry.stepId}::${entry.kind ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      previous.push(entry);
    }
  }

  for (const arm of arms) frame.returns.push(...arm.returns);

  if (previous.length > 0) frame.previous = previous;
  frame.terminated = arms.length > 0 && arms.every((arm) => arm.terminated);
}

/** True when a statement can only return or throw. */
function exitsImmediately(statement: Node): boolean {
  if (Node.isReturnStatement(statement) || Node.isThrowStatement(statement)) return true;
  if (!Node.isBlock(statement)) return false;

  const statements = statement.getStatements();
  const last = statements[statements.length - 1];
  return last !== undefined && (Node.isReturnStatement(last) || Node.isThrowStatement(last));
}

/**
 * `try`/`catch`, without inventing error handling.
 *
 * A `catch` block that does nothing observable produces no step. That is
 * deliberate: the presence of a `try` proves the source *can* catch, not that
 * anything happens when it does, and drawing a recovery path from an empty
 * catch would put a fallback on the diagram that the application does not
 * have.
 */
function walkTry(state: TraceState, frame: Frame, statement: Node): void {
  if (!Node.isTryStatement(statement)) return;

  walkStatements(state, frame, statement.getTryBlock().getStatements());

  const catchClause = statement.getCatchClause();
  if (catchClause) {
    const body = catchClause.getBlock().getStatements();
    if (body.length === 0) {
      state.limitations.add(DATA_FLOW_LIMITATIONS.ERROR_HANDLING_NOT_ESTABLISHED);
    } else {
      const catchFrame = forkFrame(frame, {
        kind: 'BRANCH_TRUE',
        conditionSummary: 'If the work above fails',
      });
      walkStatements(state, catchFrame, body);
      frame.returns.push(...catchFrame.returns);
      if (!catchFrame.terminated) mergeArms(frame, [frame, catchFrame]);
    }
  }

  const finallyBlock = statement.getFinallyBlock();
  if (finallyBlock) {
    // A `finally` runs whether or not the block above it returned, so it is
    // walked whether or not the frame is terminated. `walkStatements` returns
    // immediately on a terminated frame, so `try { return x } finally {
    // await db.lock.delete(...) }` produced no step at all — a database write
    // that is neither shown nor reported missing, which is the silent skip
    // this model is built to make impossible.
    //
    // The termination is restored afterwards: the `finally` does not undo the
    // return that preceded it.
    const terminated = frame.terminated;
    frame.terminated = false;
    walkStatements(state, frame, finallyBlock.getStatements());
    frame.terminated = frame.terminated || terminated;
  }
}

/* ------------------------------------------------------------- assignments */

function assignTo(
  state: TraceState,
  frame: Frame,
  nameNode: Node,
  evaluation: Evaluation,
  origin: Node,
): void {
  if (Node.isIdentifier(nameNode)) {
    const name = nameNode.getText();

    if (evaluation.valueIds.length === 0) {
      frame.bindings.set(name, [
        state.values.register({
          name,
          kind: 'UNKNOWN',
          derivation: 'UNKNOWN',
          discriminator: `local::${frame.file}::${origin.getStartLineNumber()}`,
          limitationCodes: [DATA_FLOW_LIMITATIONS.FIELD_LINEAGE_NOT_ESTABLISHED],
          evidence: [
            evidenceForAstNode({
              context: state.context,
              path: frame.file,
              node: origin,
              label: `\`${name}\` assigned here`,
              symbolName: name,
            }),
          ],
        }),
      ]);
      return;
    }

    // A rename is a real, supported lineage step: the value is the same value
    // under a new name, and the mapping table has to show both names or a
    // reader cannot follow `email` to `customerEmail`.
    const renamed = renameValue(state, frame, name, evaluation.valueIds, origin);
    frame.bindings.set(name, renamed);
    return;
  }

  if (Node.isObjectBindingPattern(nameNode)) {
    destructureObject(state, frame, nameNode, evaluation.valueIds, origin);
    return;
  }

  if (Node.isArrayBindingPattern(nameNode)) {
    for (const element of nameNode.getElements()) {
      if (!Node.isBindingElement(element)) continue;
      const elementName = element.getNameNode();
      if (!Node.isIdentifier(elementName)) continue;
      // Positional destructuring keeps the whole collection as the origin:
      // which element lands in which name is a runtime fact.
      frame.bindings.set(elementName.getText(), evaluation.valueIds);
    }
    return;
  }
}

/**
 * The same value under a different name.
 *
 * Minted as a new value with the old one as its origin rather than reusing the
 * old id, because the mapping table's whole job is to show the rename — and a
 * rename that reuses the id has nothing to draw.
 */
function renameValue(
  state: TraceState,
  frame: Frame,
  name: string,
  sourceIds: readonly string[],
  origin: Node,
): string[] {
  const source = sourceIds.length === 1 ? state.values.get(sourceIds[0]!) : undefined;
  if (source && source.name === name) return [...sourceIds];

  const renamed = [
    state.values.register({
      name,
      kind: source?.kind ?? 'UNKNOWN',
      typeName: source?.typeName,
      candidateOriginValueIds: sourceIds,
      derivation: source ? source.derivation : 'RESOLVED',
      discriminator: `local::${frame.file}::${origin.getStartLineNumber()}::${name}`,
      evidence: [
        evidenceForAstNode({
          context: state.context,
          path: frame.file,
          node: origin,
          label: `\`${name}\` assigned here`,
          symbolName: name,
        }),
      ],
    }),
  ];

  // The renamed value has the same fields. Without this, reading a field off
  // the new name mints a value with no path back to where it came from, and
  // the lineage stops at the rename — which is precisely the step a reader
  // opened the mapping table to see.
  if (sourceIds.length === 1 && renamed[0]) state.values.copyFields(sourceIds[0]!, renamed[0]);

  return renamed;
}

/**
 * `const { email, name: fullName } = parsed`.
 *
 * Property renames are the common case and the one a reader most needs to
 * see, so each element binds to its own value with the property path as its
 * name and the object as its origin.
 */
function destructureObject(
  state: TraceState,
  frame: Frame,
  pattern: Node,
  sourceIds: readonly string[],
  origin: Node,
): void {
  if (!Node.isObjectBindingPattern(pattern)) return;

  const rawBaseName = sourceIds.length === 1 ? state.values.get(sourceIds[0]!)?.name : undefined;
  // A parameter the caller supplied nothing for is minted as `props`, which is
  // a placeholder rather than a name the source uses. Prefixing with it would
  // put `props.searchParams` on screen, which reads as a field of something
  // rather than as the framework prop it is.
  const baseName = rawBaseName === 'props' ? undefined : rawBaseName;

  for (const element of pattern.getElements()) {
    if (!Node.isBindingElement(element)) continue;

    if (element.getDotDotDotToken()) {
      // A rest element carries whatever was not named, which is not a field
      // list. Object-level, and said so.
      const nameNode = element.getNameNode();
      if (Node.isIdentifier(nameNode)) {
        frame.bindings.set(nameNode.getText(), sourceIds);
      }
      state.limitations.add(DATA_FLOW_LIMITATIONS.OBJECT_LEVEL_FALLBACK);
      continue;
    }

    const propertyNode = element.getPropertyNameNode();
    const nameNode = element.getNameNode();
    if (!Node.isIdentifier(nameNode)) continue;

    const property = propertyNode ? literalPropertyName(propertyNode) : nameNode.getText();
    if (property === undefined) {
      state.limitations.add(DATA_FLOW_LIMITATIONS.DYNAMIC_PROPERTY_KEY);
      continue;
    }

    const local = nameNode.getText();
    frame.bindings.set(local, [
      state.values.register({
        name: baseName ? `${baseName}.${property}` : property,
        kind: 'FIELD',
        candidateOriginValueIds: sourceIds,
        derivation: 'PROVEN',
        discriminator: `destructure::${frame.file}::${origin.getStartLineNumber()}::${local}`,
        evidence: [
          evidenceForAstNode({
            context: state.context,
            path: frame.file,
            node: element,
            label:
              property === local
                ? `\`${property}\` read out of the object here`
                : `\`${property}\` read out of the object as \`${local}\` here`,
            symbolName: local,
          }),
        ],
      }),
    ]);
  }
}

/* ------------------------------------------------------------- expressions */

function evaluate(state: TraceState, frame: Frame, node: Node): Evaluation {
  if (Node.isParenthesizedExpression(node)) return evaluate(state, frame, node.getExpression());
  if (Node.isAwaitExpression(node)) return evaluate(state, frame, node.getExpression());
  if (Node.isNonNullExpression(node)) return evaluate(state, frame, node.getExpression());
  if (Node.isAsExpression(node)) return evaluate(state, frame, node.getExpression());
  if (Node.isSatisfiesExpression(node)) return evaluate(state, frame, node.getExpression());
  if (Node.isTypeAssertion(node)) return evaluate(state, frame, node.getExpression());

  if (Node.isIdentifier(node)) return evaluateIdentifier(state, frame, node);
  if (Node.isPropertyAccessExpression(node)) return evaluatePropertyAccess(state, frame, node);
  if (Node.isElementAccessExpression(node)) return evaluateElementAccess(state, frame, node);
  if (Node.isObjectLiteralExpression(node)) return evaluateObjectLiteral(state, frame, node);
  if (Node.isArrayLiteralExpression(node)) return evaluateArrayLiteral(state, frame, node);
  if (Node.isTemplateExpression(node)) return evaluateTemplate(state, frame, node);
  if (Node.isBinaryExpression(node)) return evaluateBinary(state, frame, node);
  if (Node.isConditionalExpression(node)) return evaluateConditional(state, frame, node);
  if (Node.isCallExpression(node)) return evaluateCall(state, frame, node);
  if (Node.isNewExpression(node)) return evaluateNew(state, frame, node);

  if (
    Node.isStringLiteral(node) ||
    Node.isNumericLiteral(node) ||
    Node.isNoSubstitutionTemplateLiteral(node) ||
    node.getKind() === SyntaxKind.TrueKeyword ||
    node.getKind() === SyntaxKind.FalseKeyword ||
    node.getKind() === SyntaxKind.NullKeyword
  ) {
    return {
      valueIds: [
        state.values.register({
          name: 'literal',
          kind: 'SCALAR',
          derivation: 'PROVEN',
          discriminator: `literal::${frame.file}::${node.getStartLineNumber()}::${node.getText().slice(0, 32)}`,
          evidence: [
            evidenceForAstNode({
              context: state.context,
              path: frame.file,
              node,
              label: 'A value written directly in the source',
            }),
          ],
        }),
      ],
    };
  }

  return { valueIds: [], unknown: true };
}

function evaluateIdentifier(state: TraceState, frame: Frame, node: Node): Evaluation {
  const name = node.getText();
  const bound = frame.bindings.get(name);
  if (bound) return { valueIds: [...bound] };

  // A name declared at module level with a literal initializer is a default
  // the source states. Anything else is a value this walk did not establish.
  const moduleValue = moduleLevelLiteral(state, frame, name, node);
  if (moduleValue) return moduleValue;

  return {
    valueIds: [
      state.values.register({
        name,
        kind: 'UNKNOWN',
        derivation: 'UNKNOWN',
        discriminator: `free::${frame.file}::${name}`,
        limitationCodes: [DATA_FLOW_LIMITATIONS.FIELD_LINEAGE_NOT_ESTABLISHED],
        evidence: [
          evidenceForAstNode({
            context: state.context,
            path: frame.file,
            node,
            label: `\`${name}\` referenced here`,
            symbolName: name,
            confidence: 'LOW',
          }),
        ],
      }),
    ],
    unknown: true,
  };
}

function moduleLevelLiteral(
  state: TraceState,
  frame: Frame,
  name: string,
  reference: Node,
): Evaluation | undefined {
  const source = state.snapshot.parsed(frame.file);
  if (!source) return undefined;

  for (const statement of source.getVariableStatements()) {
    for (const declaration of statement.getDeclarations()) {
      if (declaration.getName() !== name) continue;
      const initializer = declaration.getInitializer();
      if (!initializer) return undefined;

      if (
        Node.isStringLiteral(initializer) ||
        Node.isNumericLiteral(initializer) ||
        Node.isNoSubstitutionTemplateLiteral(initializer)
      ) {
        return {
          valueIds: [
            state.values.register({
              name,
              kind: 'SCALAR',
              derivation: 'PROVEN',
              discriminator: `moduleconst::${frame.file}::${name}`,
              evidence: [
                evidenceForAstNode({
                  context: state.context,
                  path: frame.file,
                  node: declaration,
                  label: `\`${name}\` is a constant declared in this module`,
                  symbolName: name,
                }),
              ],
            }),
          ],
        };
      }
      return undefined;
    }
  }

  void reference;
  return undefined;
}

function evaluatePropertyAccess(state: TraceState, frame: Frame, node: Node): Evaluation {
  if (!Node.isPropertyAccessExpression(node)) return { valueIds: [], unknown: true };

  const fullText = node.getText();

  if (fullText.startsWith('process.env')) {
    return configurationInput(state, frame, node, node.getName());
  }

  const base = node.getExpression();
  const property = node.getName();
  const baseEvaluation = evaluate(state, frame, base);

  // One field per base object, never one field shared between them.
  //
  // The same field of the same object is one value however many times the
  // source reads it - minting a second would break the chain between
  // `if (!body.email)` and the `body.email` the schema later checks, which is
  // the whole lineage a reader came to follow. But when the base is ambiguous
  // (`const target = isAdmin ? adminUser : customer`), there is no *one*
  // object to be the same field of. Writing a single field id onto every
  // candidate recorded it as `adminUser.email` and as `customer.email` at
  // once, so a later read of either returned the shared value and one
  // account's lineage became the other's. Taking the first candidate that
  // already had the field did the same thing by a shorter route: it resolved
  // an ambiguity this model keeps.
  //
  // So each candidate keeps its own field, and the evaluation carries all of
  // them - which is what plural `valueIds` means everywhere else.
  const fieldIds = baseEvaluation.valueIds.map((baseId) => {
    const known = state.values.field(baseId, property);
    if (known) return known;

    const baseName = state.values.get(baseId)?.name;
    const fieldId = state.values.register({
      name: baseName ? `${baseName}.${property}` : property,
      kind: 'FIELD',
      candidateOriginValueIds: [baseId],
      derivation: baseEvaluation.unknown ? 'UNKNOWN' : 'PROVEN',
      discriminator: `access::${frame.file}::${baseId}::${property}`,
      limitationCodes: baseEvaluation.unknown
        ? [DATA_FLOW_LIMITATIONS.FIELD_LINEAGE_NOT_ESTABLISHED]
        : [],
      evidence: [
        evidenceForAstNode({
          context: state.context,
          path: frame.file,
          node,
          label: `\`${property}\` read from \`${shortText(base)}\` here`,
          symbolName: property,
        }),
      ],
    });

    state.values.setField(baseId, property, fieldId);
    return fieldId;
  });

  if (fieldIds.length === 0) {
    // No base value at all - the receiver was never established. The field is
    // still a value the flow refers to, with nothing behind it.
    const fieldId = state.values.register({
      name: property,
      kind: 'FIELD',
      derivation: 'UNKNOWN',
      discriminator: `access::${frame.file}::${String(node.getStart())}::${property}`,
      limitationCodes: [DATA_FLOW_LIMITATIONS.FIELD_LINEAGE_NOT_ESTABLISHED],
      evidence: [
        evidenceForAstNode({
          context: state.context,
          path: frame.file,
          node,
          label: `\`${property}\` read from \`${shortText(base)}\` here`,
          symbolName: property,
        }),
      ],
    });
    void fullText;
    return { valueIds: [fieldId], unknown: true };
  }

  void fullText;
  return { valueIds: fieldIds, unknown: baseEvaluation.unknown };
}

function evaluateElementAccess(state: TraceState, frame: Frame, node: Node): Evaluation {
  if (!Node.isElementAccessExpression(node)) return { valueIds: [], unknown: true };

  const argument = node.getArgumentExpression();
  const base = evaluate(state, frame, node.getExpression());

  if (argument && Node.isStringLiteral(argument)) {
    const property = argument.getLiteralText();
    const baseName = base.valueIds
      .map((id) => state.values.get(id)?.name)
      .find((name) => name !== undefined);

    return {
      valueIds: [
        state.values.register({
          name: baseName ? `${baseName}.${property}` : property,
          kind: 'FIELD',
          candidateOriginValueIds: base.valueIds,
          derivation: 'PROVEN',
          discriminator: `index::${frame.file}::${node.getStartLineNumber()}::${property}`,
          evidence: [
            evidenceForAstNode({
              context: state.context,
              path: frame.file,
              node,
              label: `\`${property}\` read from the object here`,
              symbolName: property,
            }),
          ],
        }),
      ],
    };
  }

  // A computed key is a runtime fact. The object stays the origin and the
  // limitation says which property could not be named.
  state.limitations.add(DATA_FLOW_LIMITATIONS.DYNAMIC_PROPERTY_KEY);
  return { valueIds: base.valueIds, unknown: true };
}

function configurationInput(
  state: TraceState,
  frame: Frame,
  node: Node,
  name: string,
): Evaluation {
  const valueId = state.values.register({
    name: `process.env.${name}`,
    // The label is the product's own wording and is shown to every reader, so
    // it names nothing. The identifier lives in `name`, which goes the way
    // every other identifier goes: to a reader entitled to see source.
    visibleLabel: 'A configuration value',
    kind: 'SCALAR',
    derivation: 'PROVEN',
    sensitive: true,
    discriminator: `env::${name}`,
    evidence: [
      evidenceForAstNode({
        context: state.context,
        path: frame.file,
        node,
        label: `Configuration value \`${name}\` read here`,
        symbolName: name,
      }),
    ],
  });

  const stepId = emit(state, frame, {
    operation: 'CONFIGURATION_INPUT',
    label: `A configuration value named ${name} is read`,
    technicalSymbol: `process.env.${name}`,
    outputValueIds: [valueId],
    derivation: 'PROVEN',
    evidence: [
      evidenceForAstNode({
        context: state.context,
        path: frame.file,
        node,
        label: `Configuration value \`${name}\` read here`,
        symbolName: name,
      }),
    ],
    limitationCodes: [DATA_FLOW_LIMITATIONS.SECRET_VALUE_NEVER_SHOWN],
  });

  return { valueIds: [valueId], stepId };
}

/**
 * An object literal, mapped property by property.
 *
 * This is where a rename becomes visible: `{ customerEmail: email }` is a
 * one-to-one mapping from `email` to `customerEmail`, and it is the single
 * most common way a field changes its name on the way to a database.
 */
function evaluateObjectLiteral(state: TraceState, frame: Frame, node: Node): Evaluation {
  if (!Node.isObjectLiteralExpression(node)) return { valueIds: [], unknown: true };

  const mappings: DataFlowFieldMappingDto[] = [];
  const inputs: string[] = [];
  const outputs: string[] = [];
  const limitationCodes = new Set<string>();
  let spread = false;

  for (const property of node.getProperties()) {
    if (Node.isSpreadAssignment(property)) {
      spread = true;
      const source = evaluate(state, frame, property.getExpression());
      inputs.push(...source.valueIds);
      limitationCodes.add(DATA_FLOW_LIMITATIONS.SPREAD_NOT_RESOLVED);
      mappings.push(
        mapping(state, frame, {
          node: property,
          inputValueIds: source.valueIds,
          outputValueIds: [],
          operation: 'OBJECT_MERGE',
          kind: 'OBJECT_LEVEL',
          summary: 'every property of the spread object, merged in',
          fallbackReason:
            'The properties of a spread object are only known where its own shape is known, so this is recorded at object level.',
          derivation: 'RESOLVED',
          limitationCodes: [DATA_FLOW_LIMITATIONS.SPREAD_NOT_RESOLVED],
        }),
      );
      continue;
    }

    if (Node.isShorthandPropertyAssignment(property)) {
      const name = property.getName();
      const source = evaluate(state, frame, property.getNameNode());
      const outputId = registerOutputField(state, frame, name, property, source.valueIds);
      inputs.push(...source.valueIds);
      outputs.push(outputId);
      mappings.push(
        mapping(state, frame, {
          node: property,
          inputValueIds: source.valueIds,
          outputValueIds: [outputId],
          operation: 'OBJECT_CONSTRUCTION',
          kind: 'ONE_TO_ONE',
          summary: 'carried through under the same name',
          derivation: source.unknown ? 'UNKNOWN' : 'PROVEN',
        }),
      );
      continue;
    }

    if (!Node.isPropertyAssignment(property)) continue;

    const key = literalPropertyName(property.getNameNode());
    if (key === undefined) {
      limitationCodes.add(DATA_FLOW_LIMITATIONS.DYNAMIC_PROPERTY_KEY);
      continue;
    }

    const initializer = property.getInitializer();
    if (!initializer) continue;

    const source = evaluate(state, frame, initializer);
    const outputId = registerOutputField(state, frame, key, property, source.valueIds);
    inputs.push(...source.valueIds);
    outputs.push(outputId);

    const sourceName = source.valueIds
      .map((id) => state.values.get(id)?.name)
      .find((name) => name !== undefined);

    mappings.push(
      mapping(state, frame, {
        node: property,
        inputValueIds: source.valueIds,
        outputValueIds: [outputId],
        operation: sourceName && sourceName !== key ? 'FIELD_RENAME' : 'OBJECT_CONSTRUCTION',
        kind: source.valueIds.length > 1 ? 'MANY_TO_ONE' : sourceName === key ? 'ONE_TO_ONE' : 'RENAME',
        summary:
          sourceName && sourceName !== key
            ? `renamed from \`${sourceName}\` to \`${key}\``
            : `set from \`${shortText(initializer)}\``,
        derivation: source.unknown ? 'UNKNOWN' : 'PROVEN',
        limitationCodes: source.unknown
          ? [DATA_FLOW_LIMITATIONS.FIELD_LINEAGE_NOT_ESTABLISHED]
          : [],
      }),
    );
  }

  const objectId = state.values.register({
    name: 'object',
    visibleLabel: 'An object the source builds here',
    kind: 'OBJECT',
    derivation: spread ? 'RESOLVED' : 'PROVEN',
    discriminator: `object::${frame.file}::${node.getStartLineNumber()}::${String(node.getStart())}`,
    limitationCodes: [...limitationCodes],
    evidence: [
      evidenceForAstNode({
        context: state.context,
        path: frame.file,
        node,
        label: 'Object built here',
      }),
    ],
  });

  // Recorded against the object so a later `x.email` finds the field rather
  // than inheriting every field the object carries.
  for (const outputId of outputs) {
    const field = state.values.get(outputId);
    if (field) state.values.setField(objectId, field.name, outputId);
  }

  const stepId = emit(state, frame, {
    operation: spread ? 'OBJECT_MERGE' : 'OBJECT_CONSTRUCTION',
    label: spread
      ? 'The source builds an object by merging another one in'
      : 'The source builds an object from these values',
    inputValueIds: inputs,
    outputValueIds: [objectId, ...outputs],
    mappings,
    derivation: spread ? 'RESOLVED' : 'PROVEN',
    evidence: [
      evidenceForAstNode({
        context: state.context,
        path: frame.file,
        node,
        label: 'Object built here',
      }),
    ],
    limitationCodes: [...limitationCodes],
  });

  // The object, not the object plus every field. Returning the fields as well
  // binds `const payload = { … }` to all of them at once, and every later
  // `payload.x` then inherits every field as a possible origin.
  return { valueIds: [objectId], stepId };
}

function registerOutputField(
  state: TraceState,
  frame: Frame,
  name: string,
  node: Node,
  sourceIds: readonly string[],
): string {
  const source = sourceIds.length === 1 ? state.values.get(sourceIds[0]!) : undefined;

  return state.values.register({
    name,
    kind: 'FIELD',
    typeName: source?.typeName,
    candidateOriginValueIds: sourceIds,
    derivation: source?.derivation ?? 'RESOLVED',
    // The character offset, not the line. Two object literals on one line -
    // `isRenewal ? { email: existing.email } : { email: form.email }` - share a
    // line number, so a line-keyed discriminator collapsed both `email`
    // fields into one value and kept only the first arm's origin. The object
    // itself is already discriminated by offset; the fields were not.
    discriminator: `field::${frame.file}::${String(node.getStart())}::${name}`,
    evidence: [
      evidenceForAstNode({
        context: state.context,
        path: frame.file,
        node,
        label: `\`${name}\` set here`,
        symbolName: name,
      }),
    ],
  });
}

function evaluateArrayLiteral(state: TraceState, frame: Frame, node: Node): Evaluation {
  if (!Node.isArrayLiteralExpression(node)) return { valueIds: [], unknown: true };

  const elements = node.getElements().flatMap((element) => evaluate(state, frame, element).valueIds);

  return {
    valueIds: [
      state.values.register({
        name: 'list',
        visibleLabel: 'A list the source builds here',
        kind: 'COLLECTION',
        candidateOriginValueIds: elements,
        derivation: 'PROVEN',
        discriminator: `array::${frame.file}::${node.getStartLineNumber()}::${String(node.getStart())}`,
        evidence: [
          evidenceForAstNode({
            context: state.context,
            path: frame.file,
            node,
            label: 'List built here',
          }),
        ],
      }),
    ],
  };
}

function evaluateTemplate(state: TraceState, frame: Frame, node: Node): Evaluation {
  if (!Node.isTemplateExpression(node)) return { valueIds: [], unknown: true };

  const inputs = node
    .getTemplateSpans()
    .flatMap((span) => evaluate(state, frame, span.getExpression()).valueIds);

  const outputId = state.values.register({
    name: 'text',
    visibleLabel: 'Text the source composes here',
    kind: 'SCALAR',
    candidateOriginValueIds: inputs,
    derivation: 'PROVEN',
    discriminator: `template::${frame.file}::${node.getStartLineNumber()}::${String(node.getStart())}`,
    evidence: [
      evidenceForAstNode({
        context: state.context,
        path: frame.file,
        node,
        label: 'Text composed here',
      }),
    ],
  });

  const stepId = emit(state, frame, {
    operation: 'FORMATTING',
    label: 'The source composes these values into one piece of text',
    inputValueIds: inputs,
    outputValueIds: [outputId],
    mappings: [
      mapping(state, frame, {
        node,
        inputValueIds: inputs,
        outputValueIds: [outputId],
        operation: 'FORMATTING',
        kind: inputs.length > 1 ? 'MANY_TO_ONE' : 'ONE_TO_ONE',
        summary: 'combined into one piece of text',
        derivation: 'PROVEN',
      }),
    ],
    derivation: 'PROVEN',
    evidence: [
      evidenceForAstNode({
        context: state.context,
        path: frame.file,
        node,
        label: 'Text composed here',
      }),
    ],
  });

  return { valueIds: [outputId], stepId };
}

const ARITHMETIC = new Set(['+', '-', '*', '/', '%', '**']);

function evaluateBinary(state: TraceState, frame: Frame, node: Node): Evaluation {
  if (!Node.isBinaryExpression(node)) return { valueIds: [], unknown: true };

  const operator = node.getOperatorToken().getText();
  const left = evaluate(state, frame, node.getLeft());
  const right = evaluate(state, frame, node.getRight());

  if (operator === '??' || operator === '||') {
    // A default. Both sides stay as candidate origins, because which one the
    // value takes is decided at run time and the model does not pretend to
    // know which.
    return {
      valueIds: [
        state.values.register({
          name: state.values.get(left.valueIds[0] ?? '')?.name ?? 'value',
          kind: state.values.get(left.valueIds[0] ?? '')?.kind ?? 'UNKNOWN',
          candidateOriginValueIds: [...left.valueIds, ...right.valueIds],
          derivation: 'RESOLVED',
          discriminator: `default::${frame.file}::${node.getStartLineNumber()}::${String(node.getStart())}`,
          evidence: [
            evidenceForAstNode({
              context: state.context,
              path: frame.file,
              node,
              label: 'A default applied here when the value is absent',
            }),
          ],
        }),
      ],
    };
  }

  if (!ARITHMETIC.has(operator)) {
    // A comparison yields a boolean, which is control rather than data. The
    // operands still matter — they are what a guard is checking — so they are
    // returned for the condition reader without a step being emitted.
    return { valueIds: [...left.valueIds, ...right.valueIds] };
  }

  const inputs = [...left.valueIds, ...right.valueIds];
  const outputId = state.values.register({
    name: 'result',
    visibleLabel: 'A value the source calculates here',
    kind: 'SCALAR',
    candidateOriginValueIds: inputs,
    derivation: 'PROVEN',
    discriminator: `calc::${frame.file}::${node.getStartLineNumber()}::${String(node.getStart())}`,
    evidence: [
      evidenceForAstNode({
        context: state.context,
        path: frame.file,
        node,
        label: 'Calculation performed here',
      }),
    ],
  });

  const stepId = emit(state, frame, {
    operation: 'CALCULATION',
    label: `The source calculates a value using \`${operator}\``,
    technicalSymbol: shortText(node),
    inputValueIds: inputs,
    outputValueIds: [outputId],
    mappings: [
      mapping(state, frame, {
        node,
        inputValueIds: inputs,
        outputValueIds: [outputId],
        operation: 'CALCULATION',
        kind: inputs.length > 1 ? 'MANY_TO_ONE' : 'ONE_TO_ONE',
        summary: `combined with \`${operator}\``,
        derivation: 'PROVEN',
      }),
    ],
    derivation: 'PROVEN',
    evidence: [
      evidenceForAstNode({
        context: state.context,
        path: frame.file,
        node,
        label: 'Calculation performed here',
      }),
    ],
  });

  return { valueIds: [outputId], stepId };
}

function evaluateConditional(state: TraceState, frame: Frame, node: Node): Evaluation {
  if (!Node.isConditionalExpression(node)) return { valueIds: [], unknown: true };

  const whenTrue = evaluate(state, frame, node.getWhenTrue());
  const whenFalse = evaluate(state, frame, node.getWhenFalse());
  const candidates = [...whenTrue.valueIds, ...whenFalse.valueIds];

  return {
    valueIds: [
      state.values.register({
        name: 'value',
        visibleLabel: 'A value chosen between two possibilities',
        kind: 'UNKNOWN',
        candidateOriginValueIds: candidates,
        derivation: 'RESOLVED',
        discriminator: `ternary::${frame.file}::${node.getStartLineNumber()}::${String(node.getStart())}`,
        limitationCodes: [DATA_FLOW_LIMITATIONS.AMBIGUOUS_ORIGIN],
        evidence: [
          evidenceForAstNode({
            context: state.context,
            path: frame.file,
            node,
            label: 'One of two values chosen here',
          }),
        ],
      }),
    ],
  };
}

function evaluateNew(state: TraceState, frame: Frame, node: Node): Evaluation {
  if (!Node.isNewExpression(node)) return { valueIds: [], unknown: true };

  const callee = node.getExpression().getText();
  const args = node.getArguments().flatMap((argument) => evaluate(state, frame, argument).valueIds);

  if (callee === 'Date') {
    return transformStep(state, frame, node, {
      operation: 'PARSING',
      label: 'The source reads this value as a date',
      summary: 'read as a date',
      inputs: args,
      outputName: 'date',
      typeName: 'Date',
    });
  }

  if (callee === 'Response' || callee === 'NextResponse') {
    return responseStep(state, frame, node, args, 'The source returns an HTTP response');
  }

  return {
    valueIds: [
      state.values.register({
        name: callee,
        kind: 'OBJECT',
        candidateOriginValueIds: args,
        derivation: 'RESOLVED',
        discriminator: `new::${frame.file}::${node.getStartLineNumber()}::${callee}`,
        evidence: [
          evidenceForAstNode({
            context: state.context,
            path: frame.file,
            node,
            label: `\`${callee}\` constructed here`,
            symbolName: callee,
          }),
        ],
      }),
    ],
  };
}

/* --------------------------------------------------------------- the calls */

/**
 * The pieces of a call chain, outermost name last.
 *
 * Unwinds through calls as well as property accesses, because the builder
 * chains every query library uses are exactly that shape:
 * `supabase.from('orders').insert(…)` and `knex('orders').insert(…)` both put
 * a call between the name that identifies the client and the verb that says
 * what is being done. Stopping at the first call would leave the root as
 * `insert`, which resolves to nothing — and every Supabase and Knex query in
 * a repository would read as an unresolved helper.
 */
function calleeParts(node: Node): { parts: string[]; rootNode?: Node } {
  const parts: string[] = [];
  let cursor: Node | undefined = node;

  for (;;) {
    if (cursor && Node.isPropertyAccessExpression(cursor)) {
      parts.unshift(cursor.getName());
      cursor = cursor.getExpression();
      continue;
    }
    if (cursor && Node.isCallExpression(cursor)) {
      // The call's arguments are read separately by whoever needs the table;
      // here only the chain matters.
      cursor = cursor.getExpression();
      continue;
    }
    if (cursor && Node.isParenthesizedExpression(cursor)) {
      cursor = cursor.getExpression();
      continue;
    }
    if (cursor && Node.isNonNullExpression(cursor)) {
      cursor = cursor.getExpression();
      continue;
    }
    if (cursor && Node.isAwaitExpression(cursor)) {
      cursor = cursor.getExpression();
      continue;
    }
    break;
  }

  if (cursor && Node.isIdentifier(cursor)) parts.unshift(cursor.getText());

  return { parts, rootNode: cursor };
}

function evaluateCall(state: TraceState, frame: Frame, node: Node): Evaluation {
  if (!Node.isCallExpression(node)) return { valueIds: [], unknown: true };

  const expression = node.getExpression();
  const { parts, rootNode } = calleeParts(expression);
  const method = parts[parts.length - 1] ?? '';
  const rootName = parts[0] ?? '';
  const args = node.getArguments();

  const input = readRequestInput(state, frame, node, parts, args);
  if (input) return input;

  const output = readOutput(state, frame, node, parts, args);
  if (output) return output;

  const validation = readValidation(state, frame, node, expression, parts, args);
  if (validation) return validation;

  if (rootName === 'fetch' && parts.length === 1) {
    return readFetch(state, frame, node, args);
  }

  // Adapters before built-ins, because the two tables overlap and only one of
  // them resolved anything. `find`, `join`, `sort`, `filter`, `map`, `slice`
  // and `replace` are all array or string methods *and* query verbs, so
  // `User.find({ status })` on a Mongoose model matched `find` as "picks one
  // item out of this list" and the database read was never recorded. The
  // adapter path got there by resolving `User` through the import graph to a
  // supported client; the built-in path gets there by the method's name. When
  // both match, the one holding binding evidence wins.
  const adapterCall = readAdapterCall(state, frame, node, expression, parts, rootNode, args);
  if (adapterCall) return adapterCall;

  const builtin = readBuiltinTransformation(state, frame, node, expression, method, args);
  if (builtin) return builtin;

  return readLocalCall(state, frame, node, expression, parts, args);
}

/* ------------------------------------------------- inputs entering the system */

const REQUEST_RECEIVERS = new Set(['request', 'req', 'formData', 'form', 'searchParams', 'params']);

function readRequestInput(
  state: TraceState,
  frame: Frame,
  node: Node,
  parts: readonly string[],
  args: readonly Node[],
): Evaluation | undefined {
  const joined = parts.join('.');
  const method = parts[parts.length - 1] ?? '';
  const receiver = parts[0] ?? '';

  const keyArgument = args[0];
  const key =
    keyArgument && Node.isStringLiteral(keyArgument) ? keyArgument.getLiteralText() : undefined;

  const make = (
    operation: DataFlowOperation,
    label: string,
    name: string,
    kind: DataFlowValueKind,
  ): Evaluation => {
    // A control on the reconstructed page already minted a value for this
    // field. Reusing it is what joins "Email address" on the screen to
    // `formData.get('email')` here; minting a second value would leave the
    // visible label stranded on the page side of the form boundary.
    const seeded = operation === 'USER_INPUT' && key ? state.formValues.get(key) : undefined;

    // Proven only when the receiver is this function's own parameter, which
    // is what the framework binds. A local that merely shares the name is a
    // name match, and the step says so instead of asserting a request read.
    const bound = frame.parameterNames.has(receiver);
    const derivation = bound ? 'PROVEN' : 'INFERRED';
    const limitationCodes = bound ? [] : [DATA_FLOW_LIMITATIONS.REQUEST_RECEIVER_NOT_BOUND];

    const valueId =
      seeded ??
      state.values.register({
        name,
        kind,
        derivation,
        limitationCodes,
        discriminator: `input::${frame.file}::${node.getStartLineNumber()}::${name}`,
        evidence: [
          evidenceForAstNode({
            context: state.context,
            path: frame.file,
            node,
            label,
            symbolName: key,
          }),
        ],
      });

    const stepId = emit(state, frame, {
      operation,
      label,
      technicalSymbol: shortText(node),
      outputValueIds: [valueId],
      derivation,
      limitationCodes,
      evidence: [
        evidenceForAstNode({
          context: state.context,
          path: frame.file,
          node,
          label,
          symbolName: key,
        }),
      ],
    });

    return { valueIds: [valueId], stepId };
  };

  if (/(^|\.)formData\.get$/.test(joined) || (receiver === 'formData' && method === 'get')) {
    return make(
      'USER_INPUT',
      key
        ? `The submitted form field \`${key}\` is read`
        : 'A submitted form field is read, under a name the source computes',
      key ?? 'formField',
      'FIELD',
    );
  }

  if (REQUEST_RECEIVERS.has(receiver) && method === 'formData') {
    return make(
      'REQUEST_BODY',
      'The whole submitted form is read from the request',
      'formData',
      'OBJECT',
    );
  }

  if (REQUEST_RECEIVERS.has(receiver) && method === 'json') {
    return make('REQUEST_BODY', 'The JSON body of the request is read', 'body', 'OBJECT');
  }

  if (REQUEST_RECEIVERS.has(receiver) && method === 'text') {
    return make('REQUEST_BODY', 'The raw body of the request is read', 'body', 'SCALAR');
  }

  if (joined.endsWith('headers.get') || (receiver === 'headers' && method === 'get')) {
    return make(
      'REQUEST_HEADER',
      key ? `The request header \`${key}\` is read` : 'A request header is read',
      key ? `header.${key}` : 'header',
      'FIELD',
    );
  }

  if (receiver === 'cookies' || joined.startsWith('cookies().get') || joined === 'cookies.get') {
    if (method === 'get' || method === 'getAll') {
      return make(
        'REQUEST_COOKIE',
        key ? `The cookie \`${key}\` is read` : 'A cookie is read',
        key ? `cookie.${key}` : 'cookie',
        'FIELD',
      );
    }
  }

  if (receiver === 'searchParams' && (method === 'get' || method === 'getAll')) {
    return make(
      'SEARCH_PARAMETER',
      key ? `The query parameter \`${key}\` is read` : 'A query parameter is read',
      key ? `searchParams.${key}` : 'searchParams',
      'FIELD',
    );
  }

  return undefined;
}

/* --------------------------------------------------------------- outputs */

/** The calls that end a path, by the exact expression the source writes. */
const OUTPUT_CALLS: ReadonlySet<string> = new Set([
  'redirect',
  'permanentRedirect',
  'NextResponse.redirect',
  'NextResponse.json',
  'Response.json',
  'notFound',
]);

function readOutput(
  state: TraceState,
  frame: Frame,
  node: Node,
  parts: readonly string[],
  args: readonly Node[],
): Evaluation | undefined {
  const joined = parts.join('.');

  // Arguments are read only once this is known to be an output. Evaluating
  // them up front walked every call's arguments twice — once here and once in
  // whichever reader actually handled the call — which duplicated a step for
  // every object literal a database query was given.
  if (!OUTPUT_CALLS.has(joined)) return undefined;

  const argumentValues = args.flatMap((argument) => evaluate(state, frame, argument).valueIds);

  if (joined === 'redirect' || joined === 'permanentRedirect' || joined === 'NextResponse.redirect') {
    const target = args[0] && Node.isStringLiteral(args[0]) ? args[0].getLiteralText() : undefined;
    const routeSubject = target ? state.subjects.route(target) : undefined;

    const stepId = emit(state, frame, {
      operation: 'REDIRECT_RESULT',
      label: target
        ? `The person is sent to ${target}`
        : 'The person is sent somewhere the source decides at run time',
      technicalSymbol: shortText(node),
      inputValueIds: argumentValues,
      subjectId: routeSubject?.id,
      routeSubjectId: routeSubject?.id,
      unresolvedTarget: routeSubject ? undefined : target,
      derivation: routeSubject ? 'PROVEN' : 'RESOLVED',
      evidence: [
        evidenceForAstNode({
          context: state.context,
          path: frame.file,
          node,
          label: 'Redirect issued here',
        }),
      ],
      limitationCodes: routeSubject ? [] : [DATA_FLOW_LIMITATIONS.ENTITY_NOT_MATCHED_TO_SUBJECT],
    });

    if (stepId) {
      recordTerminal(state, stepId, 'REDIRECT', target ? `Redirect to ${target}` : 'Redirect');
      if (!routeSubject) {
        recordUnresolved(
          state,
          stepId,
          'The destination could not be matched to a route in this snapshot.',
          target,
        );
      }
    }
    frame.terminated = true;
    return { valueIds: [], stepId };
  }

  if (joined === 'NextResponse.json' || joined === 'Response.json') {
    return responseStep(state, frame, node, argumentValues, 'The server answers with this data');
  }

  if (joined === 'notFound') {
    const stepId = emit(state, frame, {
      operation: 'ERROR_OUTPUT',
      label: 'The person is shown the not-found page',
      technicalSymbol: shortText(node),
      derivation: 'PROVEN',
      evidence: [
        evidenceForAstNode({
          context: state.context,
          path: frame.file,
          node,
          label: 'Not-found result returned here',
        }),
      ],
    });
    if (stepId) recordTerminal(state, stepId, 'ERROR_OUTPUT', 'The not-found page is shown');
    frame.terminated = true;
    return { valueIds: [], stepId };
  }

  return undefined;
}

function responseStep(
  state: TraceState,
  frame: Frame,
  node: Node,
  argumentValues: readonly string[],
  label: string,
): Evaluation {
  const outputId = state.values.register({
    name: 'response',
    visibleLabel: 'The data sent back to the browser',
    kind: 'OBJECT',
    candidateOriginValueIds: argumentValues,
    derivation: 'PROVEN',
    discriminator: `response::${frame.file}::${node.getStartLineNumber()}::${String(node.getStart())}`,
    evidence: [
      evidenceForAstNode({
        context: state.context,
        path: frame.file,
        node,
        label: 'Response built here',
      }),
    ],
  });

  const stepId = emit(state, frame, {
    operation: 'RETURNED_RESPONSE',
    label,
    technicalSymbol: shortText(node),
    inputValueIds: argumentValues,
    outputValueIds: [outputId],
    mappings:
      argumentValues.length > 0
        ? [
            mapping(state, frame, {
              node,
              inputValueIds: argumentValues,
              outputValueIds: [outputId],
              operation: 'RETURNED_RESPONSE',
              kind: argumentValues.length > 1 ? 'MANY_TO_ONE' : 'ONE_TO_ONE',
              summary: 'sent back in the response body',
              derivation: 'PROVEN',
            }),
          ]
        : [],
    derivation: 'PROVEN',
    evidence: [
      evidenceForAstNode({
        context: state.context,
        path: frame.file,
        node,
        label: 'Response built here',
      }),
    ],
  });

  if (stepId) recordTerminal(state, stepId, 'SERVER_RESPONSE', 'The server sends a response');
  return { valueIds: [outputId], stepId };
}

/* ------------------------------------------------------------ validation */

function readValidation(
  state: TraceState,
  frame: Frame,
  node: Node,
  expression: Node,
  parts: readonly string[],
  args: readonly Node[],
): Evaluation | undefined {
  const method = parts[parts.length - 1] ?? '';
  if (!VALIDATION_METHODS.includes(method)) return undefined;
  if (!Node.isPropertyAccessExpression(expression)) return undefined;

  const receiver = expression.getExpression();
  const schemaName = Node.isIdentifier(receiver) ? receiver.getText() : shortText(receiver);

  // The receiver has to be a schema, and the only honest way to know is to
  // find its declaration. A `.parse` on something that is not a schema — a
  // date parser, a custom class — must not be reported as validation.
  //
  // The declaration is nearly always in another file: a repository that uses a
  // schema library keeps its schemas in one module and imports them. Looking
  // only in the calling file would leave every real application's field rules
  // unread, so the binding is followed one hop.
  const binding = bindingFor(state, frame.file, schemaName);
  const site = schemaDeclarationSite(state, frame.file, schemaName, binding);
  const adapter = adapterFromBinding(state, frame.file, binding);

  const looksLikeSchema =
    (adapter !== undefined && adapter.kind === 'VALIDATION') ||
    (site !== undefined && declarationUsesValidationLibrary(state, site.file, site.declaration));

  if (!looksLikeSchema) return undefined;

  const shape =
    site !== undefined
      ? readSchemaShape({
          context: state.context,
          path: site.file,
          name: schemaName,
          declaration: site.declaration,
        })
      : undefined;

  const inputs = args.flatMap((argument) => evaluate(state, frame, argument).valueIds);
  const mappings: DataFlowFieldMappingDto[] = [];
  const outputs: string[] = [];

  const validatedId = state.values.register({
    name: 'validated',
    visibleLabel: 'The value after it has been checked',
    kind: 'OBJECT',
    candidateOriginValueIds: inputs,
    derivation: 'PROVEN',
    discriminator: `validated::${frame.file}::${node.getStartLineNumber()}::${schemaName}`,
    evidence: [
      evidenceForAstNode({
        context: state.context,
        path: frame.file,
        node,
        label: `Checked against \`${schemaName}\` here`,
        symbolName: schemaName,
      }),
    ],
  });
  outputs.push(validatedId);

  const constraints: DataFlowConstraintDto[] = [];
  for (const field of shape?.fields ?? []) {
    constraints.push(...field.constraints);

    // The checked field comes from the field of the same name that went in —
    // not from everything that went in. Taking the whole argument as the
    // origin is what makes a lineage graph claim a delivery note reached an
    // amount column, because both travelled inside one object.
    const origins = inputs
      .map((inputId) => state.values.field(inputId, field.name))
      .filter((id): id is string => id !== undefined);

    const fieldId = state.values.register({
      name: `validated.${field.name}`,
      kind: 'FIELD',
      typeName: field.typeName,
      optional: field.optional,
      candidateOriginValueIds: origins.length > 0 ? origins : inputs,
      derivation: 'PROVEN',
      // Keyed by the call site, exactly as the `validated` object above is.
      // Without it, `Schema.parse(body.sender)` and `Schema.parse(body.recipient)`
      // minted one `validated.email`, and the second call's `setField` pointed
      // the recipient's object at the sender's value - two different values merged
      // because they share a field name.
      discriminator: `schemafield::${frame.file}::${String(node.getStart())}::${schemaName}::${field.name}`,
      // The field's own rules, not the schema's whole list. Reconciliation
      // compares a form control against the field it feeds, and a value that
      // carried every rule the schema states would compare a maximum length
      // for `email` against one written for `giftNote`.
      constraints: field.constraints,
      evidence: [...field.evidence],
    });
    outputs.push(fieldId);
    state.values.setField(validatedId, field.name, fieldId);

    mappings.push(
      mapping(state, frame, {
        node,
        inputValueIds: origins.length > 0 ? origins : inputs,
        outputValueIds: [fieldId],
        operation: 'VALIDATION',
        kind: 'ONE_TO_ONE',
        summary:
          field.constraints.length > 0
            ? `checked against ${field.constraints.map((rule) => `\`${rule.rule}\``).join(', ')}`
            : 'checked by the schema',
        derivation: 'PROVEN',
      }),
    );
  }

  const limitationCodes = [...(shape?.limitationCodes ?? [])];
  if (!shape) limitationCodes.push(DATA_FLOW_LIMITATIONS.HELPER_BODY_NOT_ESTABLISHED);

  const stepId = emit(state, frame, {
    operation: 'VALIDATION',
    label: `The source checks this value against \`${schemaName}\``,
    technicalSymbol: `${schemaName}.${method}`,
    inputValueIds: inputs,
    outputValueIds: outputs,
    mappings,
    derivation: shape && shape.fields.length > 0 ? 'PROVEN' : 'RESOLVED',
    evidence: [
      evidenceForAstNode({
        context: state.context,
        path: frame.file,
        node,
        label: `Checked against \`${schemaName}\` here`,
        symbolName: schemaName,
      }),
      ...(shape?.evidence ?? []),
      ...constraints.flatMap((constraint) => constraint.evidence),
    ],
    limitationCodes,
  });

  // A throwing `parse` has a rejected arm the source does not write down. It
  // is recorded as a terminal rather than drawn as a branch, because the
  // source proves the rejection exists without proving where it goes.
  if (stepId && (method === 'parse' || method === 'parseAsync' || method === 'validate')) {
    recordTerminal(
      state,
      stepId,
      'ERROR_OUTPUT',
      'A value that fails this check stops here',
      [DATA_FLOW_LIMITATIONS.ERROR_HANDLING_NOT_ESTABLISHED],
    );
  }

  // The checked object, not the object plus every field: the fields are found
  // by name through the registry when the source reads one. Returning them all
  // binds `const parsed = Schema.parse(…)` to every field at once, and every
  // later `parsed.x` then inherits every field as a possible origin — which is
  // how a delivery note ends up claiming to have reached an email column.
  return { valueIds: [validatedId], stepId };
}

/**
 * Where a schema name is declared: here, or one import hop away.
 *
 * One hop, and no further. A schema reached through several barrels is named
 * and not expanded, because the field rules it would contribute are worth less
 * than the risk of following the wrong `Schema` — two modules exporting a name
 * that common is not unusual.
 */
function schemaDeclarationSite(
  state: TraceState,
  file: string,
  name: string,
  binding: NameBinding | undefined,
): { readonly file: string; readonly declaration: Node } | undefined {
  const local = state.snapshot.parsed(file);
  const here = local ? findSchemaDeclaration(local, name) : undefined;
  if (here) return { file, declaration: here };

  if (binding?.kind !== 'SNAPSHOT' && binding?.kind !== 'LOCAL') return undefined;

  const source = state.snapshot.parsed(binding.file);
  if (!source) return undefined;

  const declaration = findSchemaDeclaration(source, binding.exportName);
  return declaration ? { file: binding.file, declaration } : undefined;
}

function declarationUsesValidationLibrary(
  state: TraceState,
  file: string,
  declaration: Node,
): boolean {
  const { parts } = calleeParts(
    Node.isCallExpression(declaration) ? declaration.getExpression() : declaration,
  );
  const root = parts[0];
  if (!root) return false;

  const adapter = adapterFromBinding(state, file, bindingFor(state, file, root));
  return adapter?.kind === 'VALIDATION';
}

/* ------------------------------------------------------------------ fetch */

function readFetch(
  state: TraceState,
  frame: Frame,
  node: Node,
  args: readonly Node[],
): Evaluation {
  const urlNode = args[0];
  const literalUrl =
    urlNode && (Node.isStringLiteral(urlNode) || Node.isNoSubstitutionTemplateLiteral(urlNode))
      ? urlNode.getLiteralText()
      : undefined;
  const templateUrl =
    urlNode && Node.isTemplateExpression(urlNode)
      ? urlNode.getText().replace(/[`]/g, '').replace(/\$\{[^}]*\}/g, ':param')
      : undefined;

  const url = literalUrl ?? templateUrl;
  const internal = url !== undefined && url.startsWith('/');
  const host = url && /^https?:\/\//.test(url) ? new URL(url).host : undefined;

  // Both the body and the headers are read. Headers are where a request
  // carries its credentials, and §19 requires the model to be able to say
  // "a configuration value is used here" — which it cannot do if the one place
  // that value appears is never looked at.
  const bodyValues = readFetchOption(state, frame, args[1], 'body');
  const headerValues = readFetchOption(state, frame, args[1], 'headers');
  const method = readFetchMethod(args[1]);
  const endpoint = internal && url ? state.subjects.endpoint(url, method) : undefined;
  const integration = host ? state.subjects.integration(host.split('.').slice(-2)[0] ?? host) : undefined;

  const outputId = state.values.register({
    name: 'response',
    visibleLabel: 'What the other side sent back',
    kind: 'UNKNOWN',
    // The type is what the call returns, which the source proves; the *shape*
    // of what is inside it is what nothing here establishes. Recording the
    // type is what lets a later `.json()` on it read as deserialization rather
    // than as an unopenable call.
    typeName: 'Response',
    derivation: 'UNKNOWN',
    discriminator: `fetchresult::${frame.file}::${node.getStartLineNumber()}`,
    limitationCodes: [DATA_FLOW_LIMITATIONS.HELPER_BODY_NOT_ESTABLISHED],
    evidence: [
      evidenceForAstNode({
        context: state.context,
        path: frame.file,
        node,
        label: 'Request sent here',
      }),
    ],
  });

  const stepId = emit(state, frame, {
    operation: internal ? 'INTERNAL_API_CALL' : 'EXTERNAL_API_CALL',
    label: internal
      ? `The source calls its own endpoint ${url ?? ''}`.trim()
      : host
        ? `The source calls ${host}`
        : 'The source makes a request to an address it decides at run time',
    technicalSymbol: shortText(node),
    inputValueIds: [...bodyValues, ...headerValues],
    outputValueIds: [outputId],
    subjectId: endpoint?.id ?? integration?.id,
    externalTarget: internal ? undefined : host,
    // Only where the destination could not be established. A literal address
    // outside the repository is *resolved* — Procli knows exactly where the
    // request goes and simply cannot follow it there, which is an external
    // boundary rather than a broken trail. Marking it unresolved would make
    // every third-party call in the application read as a analysis failure.
    unresolvedTarget:
      url === undefined
        ? shortText(urlNode ?? node)
        : internal && !endpoint
          ? url
          : undefined,
    derivation: endpoint || integration ? 'PROVEN' : url ? 'RESOLVED' : 'UNKNOWN',
    evidence: [
      evidenceForAstNode({
        context: state.context,
        path: frame.file,
        node,
        label: 'Request sent here',
      }),
    ],
    limitationCodes: [
      ...(url === undefined ? [DATA_FLOW_LIMITATIONS.EXTERNAL_TARGET_NOT_LITERAL] : []),
      ...(url !== undefined && !endpoint && internal
        ? [DATA_FLOW_LIMITATIONS.ENTITY_NOT_MATCHED_TO_SUBJECT]
        : []),
      DATA_FLOW_LIMITATIONS.HELPER_BODY_NOT_ESTABLISHED,
    ],
  });

  if (stepId) {
    if (!internal) {
      recordTerminal(
        state,
        stepId,
        'EXTERNAL_SIDE_EFFECT',
        host ? `Data is sent to ${host}` : 'Data is sent outside this application',
      );
    }
    if (url === undefined) {
      recordUnresolved(
        state,
        stepId,
        'The address of this request is not written in the source as a literal.',
        undefined,
        [DATA_FLOW_LIMITATIONS.EXTERNAL_TARGET_NOT_LITERAL],
      );
    }
  }

  return { valueIds: [outputId], stepId };
}

function readFetchMethod(options: Node | undefined): string | undefined {
  if (!options || !Node.isObjectLiteralExpression(options)) return undefined;
  for (const property of options.getProperties()) {
    if (!Node.isPropertyAssignment(property)) continue;
    if (literalPropertyName(property.getNameNode()) !== 'method') continue;
    const initializer = property.getInitializer();
    if (initializer && Node.isStringLiteral(initializer)) return initializer.getLiteralText();
  }
  return undefined;
}

function readFetchOption(
  state: TraceState,
  frame: Frame,
  options: Node | undefined,
  key: string,
): string[] {
  if (!options || !Node.isObjectLiteralExpression(options)) return [];

  for (const property of options.getProperties()) {
    if (!Node.isPropertyAssignment(property)) continue;
    if (literalPropertyName(property.getNameNode()) !== key) continue;
    const initializer = property.getInitializer();
    if (!initializer) continue;
    return [...evaluate(state, frame, initializer).valueIds];
  }
  return [];
}

/* ------------------------------------------------ built-in transformations */

function readBuiltinTransformation(
  state: TraceState,
  frame: Frame,
  node: Node,
  expression: Node,
  method: string,
  args: readonly Node[],
): Evaluation | undefined {
  const { parts } = calleeParts(expression);
  const joined = parts.join('.');

  const globalSpec = lookup(GLOBAL_BUILTINS, joined);
  if (globalSpec && parts.length <= 2) {
    const inputs = args.flatMap((argument) => evaluate(state, frame, argument).valueIds);
    return transformStep(state, frame, node, {
      operation: globalSpec.operation,
      label: globalSpec.label,
      summary: globalSpec.summary,
      inputs,
      outputName: globalSpec.outputName,
      typeName: globalSpec.typeName,
    });
  }

  if ((method === 'json' || method === 'text') && Node.isPropertyAccessExpression(expression)) {
    // Reading the body of a response this walk itself created. The receiver's
    // type was recorded when the request was made, so this is evidence rather
    // than a guess from the variable's name.
    const receiver = evaluate(state, frame, expression.getExpression());
    const isResponse = receiver.valueIds.some(
      (id) => state.values.get(id)?.typeName === 'Response',
    );
    if (isResponse) {
      return transformStep(state, frame, node, {
        operation: 'DESERIALIZATION',
        label: 'The source reads the body of the response it received',
        summary: 'read out of the response body',
        inputs: receiver.valueIds,
        outputName: 'responseBody',
      });
    }
  }

  const spec = lookup(STRING_BUILTINS, method);
  if (!spec || !Node.isPropertyAccessExpression(expression)) return undefined;

  // Only a *method* on a value this walk is already tracking. A `map` on
  // something unknown is not a list transformation anybody can describe, and
  // treating it as one would attribute a mapping to a value that has none.
  const receiver = evaluate(state, frame, expression.getExpression());
  if (receiver.valueIds.length === 0) return undefined;

  const result = transformStep(state, frame, node, {
    operation: spec.operation,
    label: spec.label,
    summary: spec.summary,
    inputs: receiver.valueIds,
    outputName: spec.outputName,
    typeName: spec.typeName,
    sourceName: state.values.get(receiver.valueIds[0]!)?.name,
  });

  walkCallback(state, frame, node, args[0], receiver.valueIds, result.stepId);
  return result;
}

/**
 * The function handed to `map`, `filter` or `reduce`.
 *
 * Walked rather than skipped, because the work a list transformation does is
 * inside the callback — a `map` that renames two fields and calls a service is
 * three facts about the application, and reporting it as "every item
 * converted" and nothing else would lose all three. The element is bound to
 * the callback's first parameter, which is the only binding the language
 * guarantees.
 */
function walkCallback(
  state: TraceState,
  frame: Frame,
  call: Node,
  callback: Node | undefined,
  elementValueIds: readonly string[],
  previousStepId: string | undefined,
): void {
  if (!callback) return;
  if (!Node.isArrowFunction(callback) && !Node.isFunctionExpression(callback)) return;
  if (frame.depth + 1 > MAX_CALL_DEPTH) {
    state.truncation.depth = true;
    state.limitations.add(DATA_FLOW_LIMITATIONS.CALL_DEPTH_LIMIT_REACHED);
    return;
  }

  const element = state.values.register({
    name: 'item',
    visibleLabel: 'One item of the list',
    kind: 'UNKNOWN',
    candidateOriginValueIds: elementValueIds,
    derivation: 'RESOLVED',
    discriminator: `item::${frame.file}::${String(call.getStart())}`,
    evidence: [
      evidenceForAstNode({
        context: state.context,
        path: frame.file,
        node: call,
        label: 'Each item of the list is handled here',
      }),
    ],
  });

  const result = traceFunction(state, {
    file: frame.file,
    declaration: callback,
    label: 'For each item in the list',
    argumentValueIds: [[element]],
    depth: frame.depth + 1,
    seen: frame.seen,
    previous: previousStepId ? [previousStepId] : frame.previous.map((entry) => entry.stepId),
    bindings: frame.bindings,
  });

  if (result.lastStepIds.length > 0) {
    frame.previous = result.lastStepIds.map((stepId) => ({ stepId }));
  }
}

function transformStep(
  state: TraceState,
  frame: Frame,
  node: Node,
  input: {
    readonly operation: DataFlowOperation;
    readonly label: string;
    readonly summary: string;
    readonly inputs: readonly string[];
    readonly outputName: string;
    readonly typeName?: string;
    readonly sourceName?: string;
  },
): Evaluation {
  const name = input.sourceName ?? input.outputName;

  const outputId = state.values.register({
    name,
    kind: input.typeName === undefined ? 'UNKNOWN' : valueKindForType(input.typeName),
    typeName: input.typeName,
    candidateOriginValueIds: input.inputs,
    derivation: 'PROVEN',
    discriminator: `transform::${frame.file}::${node.getStartLineNumber()}::${String(node.getStart())}`,
    evidence: [
      evidenceForAstNode({
        context: state.context,
        path: frame.file,
        node,
        label: input.label,
      }),
    ],
  });

  const stepId = emit(state, frame, {
    operation: input.operation,
    label: input.label,
    technicalSymbol: shortText(node),
    inputValueIds: input.inputs,
    outputValueIds: [outputId],
    mappings: [
      mapping(state, frame, {
        node,
        inputValueIds: input.inputs,
        outputValueIds: [outputId],
        operation: input.operation,
        kind: input.inputs.length > 1 ? 'MANY_TO_ONE' : 'ONE_TO_ONE',
        summary: input.summary,
        derivation: 'PROVEN',
      }),
    ],
    derivation: 'PROVEN',
    evidence: [
      evidenceForAstNode({
        context: state.context,
        path: frame.file,
        node,
        label: input.label,
      }),
    ],
  });

  return { valueIds: [outputId], stepId };
}

/* -------------------------------------------------- stores and integrations */

function readAdapterCall(
  state: TraceState,
  frame: Frame,
  node: Node,
  expression: Node,
  parts: readonly string[],
  rootNode: Node | undefined,
  args: readonly Node[],
): Evaluation | undefined {
  const root = parts[0];
  if (!root) return undefined;

  const adapter = adapterFromBinding(state, frame.file, bindingFor(state, frame.file, root));
  if (!adapter) return undefined;

  const method = parts[parts.length - 1] ?? '';

  if (adapter.id === 'prisma' && parts.length >= 3) {
    const model = parts[parts.length - 2]!;
    const operation = lookup(PRISMA_VERBS, method);
    if (operation) {
      return storeStep(state, frame, node, {
        adapter,
        operation,
        entityName: model,
        args,
        symbol: parts.join('.'),
      });
    }
  }

  if (adapter.id === 'mongoose' && parts.length >= 2) {
    const model = parts[parts.length - 2]!;
    const operation = lookup(MONGOOSE_VERBS, method);
    if (operation) {
      return storeStep(state, frame, node, {
        adapter,
        operation,
        entityName: model,
        args,
        symbol: parts.join('.'),
      });
    }
  }

  if (adapter.id === 'supabase') {
    const operation = lookup(SUPABASE_VERBS, method);
    if (operation) {
      return storeStep(state, frame, node, {
        adapter,
        operation,
        entityName: supabaseTable(expression) ?? 'unknown',
        args,
        symbol: parts.join('.'),
        entityResolved: supabaseTable(expression) !== undefined,
      });
    }
  }

  if (adapter.id === 'drizzle') {
    // Drizzle puts the verb in the middle of the chain — `db.insert(t).values(…)`
    // — so the leaf method is `values`, not `insert`. Searching the chain is
    // what stops every Drizzle write reading as an unresolved helper.
    const verb = parts.find((part) => lookup(DRIZZLE_VERBS, part) !== undefined);
    const operation = verb === undefined ? undefined : lookup(DRIZZLE_VERBS, verb);
    if (operation) {
      return storeStep(state, frame, node, {
        adapter,
        operation,
        entityName: drizzleTable(node) ?? 'unknown',
        args,
        symbol: parts.join('.'),
        entityResolved: drizzleTable(node) !== undefined,
      });
    }
  }

  if (adapter.id === 'knex') {
    const operation = lookup(KNEX_VERBS, method);
    if (operation) {
      return storeStep(state, frame, node, {
        adapter,
        operation,
        entityName: knexTable(expression) ?? 'unknown',
        args,
        symbol: parts.join('.'),
        entityResolved: knexTable(expression) !== undefined,
      });
    }
  }

  if (adapter.kind === 'CACHE') {
    const operation = lookup(CACHE_VERBS, method);
    if (operation) {
      return storeStep(state, frame, node, {
        adapter,
        operation,
        entityName: cacheKey(args[0]) ?? 'cache',
        args,
        symbol: parts.join('.'),
        entityResolved: cacheKey(args[0]) !== undefined,
      });
    }
    if (method === 'revalidatePath' || method === 'revalidateTag' || root === 'revalidatePath') {
      return storeStep(state, frame, node, {
        adapter,
        operation: 'CACHE_DELETE',
        entityName: cacheKey(args[0]) ?? 'cached pages',
        args,
        symbol: parts.join('.'),
        entityResolved: false,
      });
    }
  }

  if (adapter.kind === 'QUEUE' && QUEUE_METHODS.includes(method)) {
    return asyncStep(state, frame, node, {
      adapter,
      operation: 'QUEUE_PUBLISH',
      name: cacheKey(args[0]) ?? root,
      args,
      symbol: parts.join('.'),
    });
  }

  if (adapter.kind === 'QUEUE' && EVENT_METHODS.includes(method)) {
    return asyncStep(state, frame, node, {
      adapter,
      operation: 'EVENT_EMIT',
      name: cacheKey(args[0]) ?? root,
      args,
      symbol: parts.join('.'),
    });
  }

  void rootNode;
  return undefined;
}

/** `supabase.from('orders').insert(…)` — the table the chain names. */
function supabaseTable(expression: Node): string | undefined {
  let cursor: Node | undefined = expression;

  while (cursor) {
    if (Node.isCallExpression(cursor)) {
      const callee = cursor.getExpression();
      if (Node.isPropertyAccessExpression(callee) && callee.getName() === 'from') {
        const [argument] = cursor.getArguments();
        if (argument && Node.isStringLiteral(argument)) return argument.getLiteralText();
        return undefined;
      }
      cursor = callee;
      continue;
    }
    if (Node.isPropertyAccessExpression(cursor)) {
      cursor = cursor.getExpression();
      continue;
    }
    return undefined;
  }
  return undefined;
}

/** `db.insert(orders).values(…)` / `db.select().from(orders)` — the table symbol. */
function drizzleTable(node: Node): string | undefined {
  if (!Node.isCallExpression(node)) return undefined;

  for (const call of [node, ...node.getDescendantsOfKind(SyntaxKind.CallExpression)]) {
    const callee = call.getExpression();
    const name = Node.isPropertyAccessExpression(callee) ? callee.getName() : undefined;
    if (name !== 'insert' && name !== 'update' && name !== 'delete' && name !== 'from') continue;
    const [argument] = call.getArguments();
    if (argument && Node.isIdentifier(argument)) return argument.getText();
  }
  return undefined;
}

/** `knex('orders').insert(…)` — the table the call names. */
function knexTable(expression: Node): string | undefined {
  let cursor: Node | undefined = expression;

  while (cursor) {
    if (Node.isCallExpression(cursor)) {
      const [argument] = cursor.getArguments();
      if (argument && Node.isStringLiteral(argument)) return argument.getLiteralText();
      cursor = cursor.getExpression();
      continue;
    }
    if (Node.isPropertyAccessExpression(cursor)) {
      cursor = cursor.getExpression();
      continue;
    }
    return undefined;
  }
  return undefined;
}

function cacheKey(argument: Node | undefined): string | undefined {
  if (!argument) return undefined;
  if (Node.isStringLiteral(argument) || Node.isNoSubstitutionTemplateLiteral(argument)) {
    return argument.getLiteralText();
  }
  if (Node.isTemplateExpression(argument)) {
    return argument.getText().replace(/[`]/g, '').replace(/\$\{[^}]*\}/g, ':value');
  }
  return undefined;
}

function storeStep(
  state: TraceState,
  frame: Frame,
  node: Node,
  input: {
    readonly adapter: AdapterEntry;
    readonly operation: DataFlowOperation;
    readonly entityName: string;
    readonly args: readonly Node[];
    readonly symbol: string;
    readonly entityResolved?: boolean;
  },
): Evaluation {
  const subject =
    input.adapter.kind === 'CACHE'
      ? state.subjects.store(input.adapter.label)
      : state.subjects.entity(input.entityName);

  const shape = readStoreArguments(state, frame, input.args, input.operation);

  const limitationCodes = new Set<string>(shape.limitationCodes);
  if (!subject) limitationCodes.add(DATA_FLOW_LIMITATIONS.ENTITY_NOT_MATCHED_TO_SUBJECT);
  if (input.entityResolved === false) limitationCodes.add(DATA_FLOW_LIMITATIONS.DYNAMIC_QUERY_NOT_RESOLVED);

  const verb = STORE_VERB[input.operation] ?? 'uses';
  const label = `The source ${verb} ${input.adapter.kind === 'CACHE' ? 'the cache' : `the \`${input.entityName}\` data`}`;

  const outputId = state.values.register({
    name: 'record',
    visibleLabel:
      input.operation === 'DATABASE_READ' || input.operation === 'CACHE_READ'
        ? 'What was read back'
        : 'What the store returned',
    kind: 'UNKNOWN',
    derivation: 'UNKNOWN',
    discriminator: `store::${frame.file}::${node.getStartLineNumber()}::${input.entityName}`,
    limitationCodes: [DATA_FLOW_LIMITATIONS.HELPER_BODY_NOT_ESTABLISHED],
    evidence: [
      evidenceForAstNode({
        context: state.context,
        path: frame.file,
        node,
        label,
      }),
    ],
  });

  const store: DataFlowStoreOperationDto = {
    subjectId: subject?.id,
    entityName: input.entityName,
    adapter: input.adapter.id,
    operation: input.operation as DataFlowStoreOperationDto['operation'],
    writtenFields: shape.writtenFields,
    readFields: shape.readFields,
    filterKeys: shape.filterKeys,
    inTransaction: inTransaction(node) ? true : undefined,
    limitationCodes: [...limitationCodes].sort(),
  };

  const stepId = emit(state, frame, {
    operation: input.operation,
    label,
    technicalSymbol: input.symbol,
    inputValueIds: shape.inputValueIds,
    outputValueIds: [outputId],
    mappings: shape.mappings,
    subjectId: subject?.id,
    store,
    derivation: subject ? 'PROVEN' : 'RESOLVED',
    evidence: [
      evidenceForAstNode({
        context: state.context,
        path: frame.file,
        node,
        label,
        symbolName: input.symbol,
      }),
    ],
    limitationCodes: [...limitationCodes],
  });

  if (stepId && input.operation !== 'DATABASE_READ' && input.operation !== 'CACHE_READ') {
    recordTerminal(
      state,
      stepId,
      'PERSISTED_SIDE_EFFECT',
      `${input.entityName} is changed in the ${input.adapter.label} store`,
    );
  }

  return { valueIds: [outputId], stepId };
}

const STORE_VERB: Readonly<Partial<Record<DataFlowOperation, string>>> = {
  DATABASE_READ: 'reads',
  DATABASE_CREATE: 'creates',
  DATABASE_UPDATE: 'updates',
  DATABASE_UPSERT: 'creates or updates',
  DATABASE_DELETE: 'deletes',
  CACHE_READ: 'reads',
  CACHE_WRITE: 'writes',
  CACHE_DELETE: 'clears',
};

/** True when the call sits lexically inside a transaction callback. */
function inTransaction(node: Node): boolean {
  let cursor: Node | undefined = node.getParent();
  while (cursor) {
    if (Node.isCallExpression(cursor)) {
      const callee = cursor.getExpression();
      const name = Node.isPropertyAccessExpression(callee)
        ? callee.getName()
        : Node.isIdentifier(callee)
          ? callee.getText()
          : '';
      if (name === '$transaction' || name === 'transaction') return true;
    }
    cursor = cursor.getParent();
  }
  return false;
}

interface StoreArguments {
  readonly writtenFields: readonly string[];
  readonly readFields: readonly string[];
  readonly filterKeys: readonly string[];
  readonly inputValueIds: readonly string[];
  readonly mappings: readonly DataFlowFieldMappingDto[];
  readonly limitationCodes: readonly string[];
}

/**
 * The fields a store call names, where the argument is a literal object.
 *
 * Anything else — a variable, a builder call, a spread — leaves the field
 * lists empty and records that the argument was not statically readable. An
 * empty field list with a stated reason is a true answer; a guessed one is
 * not.
 */
function readStoreArguments(
  state: TraceState,
  frame: Frame,
  args: readonly Node[],
  operation: DataFlowOperation,
): StoreArguments {
  const writtenFields = new Set<string>();
  const readFields = new Set<string>();
  const filterKeys = new Set<string>();
  const inputValueIds = new Set<string>();
  const mappings: DataFlowFieldMappingDto[] = [];
  const limitationCodes = new Set<string>();

  const options = args[0];

  if (!options) return emptyStoreArguments(operation, limitationCodes);

  // Prisma-style: a single options object with `data`, `where`, `select`.
  if (Node.isObjectLiteralExpression(options)) {
    let matchedSection = false;

    for (const property of options.getProperties()) {
      if (Node.isSpreadAssignment(property)) {
        limitationCodes.add(DATA_FLOW_LIMITATIONS.SPREAD_NOT_RESOLVED);
        continue;
      }
      if (!Node.isPropertyAssignment(property)) continue;

      const key = literalPropertyName(property.getNameNode());
      const initializer = property.getInitializer();
      if (key === undefined || !initializer) continue;

      if (key === 'data' || key === 'create' || key === 'update' || key === 'values' || key === 'set') {
        matchedSection = true;
        const fields = readFieldObject(state, frame, initializer, limitationCodes);
        for (const field of fields.names) writtenFields.add(field);
        for (const valueId of fields.valueIds) inputValueIds.add(valueId);
        mappings.push(...fields.mappings);
        continue;
      }

      if (key === 'where' || key === 'filter') {
        matchedSection = true;
        const fields = readFieldObject(state, frame, initializer, limitationCodes);
        for (const field of fields.names) filterKeys.add(field);
        for (const valueId of fields.valueIds) inputValueIds.add(valueId);
        continue;
      }

      if (key === 'select' || key === 'include') {
        matchedSection = true;
        const fields = readFieldObject(state, frame, initializer, limitationCodes);
        for (const field of fields.names) readFields.add(field);
      }
    }

    // A literal object with no recognised section is the document itself,
    // which is how Mongoose, Knex and Supabase write a create.
    if (!matchedSection) {
      const fields = readFieldObject(state, frame, options, limitationCodes);
      const target = operation === 'DATABASE_READ' ? readFields : writtenFields;
      for (const field of fields.names) target.add(field);
      for (const valueId of fields.valueIds) inputValueIds.add(valueId);
      mappings.push(...fields.mappings);
    }
  } else {
    // Not a literal. The call still happened and still moves whatever the
    // variable holds, so the value is carried as an object-level input and the
    // field lists stay empty with a reason.
    const evaluation = evaluate(state, frame, options);
    for (const valueId of evaluation.valueIds) inputValueIds.add(valueId);
    limitationCodes.add(DATA_FLOW_LIMITATIONS.STORE_ARGUMENT_NOT_READ);
    limitationCodes.add(DATA_FLOW_LIMITATIONS.OBJECT_LEVEL_FALLBACK);
  }

  return {
    writtenFields: [...writtenFields].sort(),
    readFields: [...readFields].sort(),
    filterKeys: [...filterKeys].sort(),
    inputValueIds: [...inputValueIds],
    mappings,
    limitationCodes: [...limitationCodes].sort(),
  };
}

function emptyStoreArguments(
  operation: DataFlowOperation,
  limitationCodes: Set<string>,
): StoreArguments {
  if (operation !== 'DATABASE_READ' && operation !== 'CACHE_READ') {
    limitationCodes.add(DATA_FLOW_LIMITATIONS.STORE_ARGUMENT_NOT_READ);
  }
  return {
    writtenFields: [],
    readFields: [],
    filterKeys: [],
    inputValueIds: [],
    mappings: [],
    limitationCodes: [...limitationCodes].sort(),
  };
}

function readFieldObject(
  state: TraceState,
  frame: Frame,
  node: Node,
  limitationCodes: Set<string>,
): {
  names: string[];
  valueIds: string[];
  mappings: DataFlowFieldMappingDto[];
} {
  const names: string[] = [];
  const valueIds: string[] = [];
  const mappings: DataFlowFieldMappingDto[] = [];

  if (!Node.isObjectLiteralExpression(node)) {
    const evaluation = evaluate(state, frame, node);
    valueIds.push(...evaluation.valueIds);
    limitationCodes.add(DATA_FLOW_LIMITATIONS.STORE_ARGUMENT_NOT_READ);
    return { names, valueIds, mappings };
  }

  for (const property of node.getProperties()) {
    if (Node.isSpreadAssignment(property)) {
      limitationCodes.add(DATA_FLOW_LIMITATIONS.SPREAD_NOT_RESOLVED);
      const evaluation = evaluate(state, frame, property.getExpression());
      valueIds.push(...evaluation.valueIds);
      continue;
    }

    const isShorthand = Node.isShorthandPropertyAssignment(property);
    if (!isShorthand && !Node.isPropertyAssignment(property)) continue;

    const key = isShorthand
      ? property.getName()
      : literalPropertyName((property as unknown as { getNameNode(): Node }).getNameNode());

    if (key === undefined) {
      limitationCodes.add(DATA_FLOW_LIMITATIONS.DYNAMIC_PROPERTY_KEY);
      continue;
    }

    names.push(key);

    const initializer = isShorthand
      ? property.getNameNode()
      : (property as unknown as { getInitializer(): Node | undefined }).getInitializer();
    if (!initializer) continue;

    const evaluation = evaluate(state, frame, initializer);
    valueIds.push(...evaluation.valueIds);

    const outputId = state.values.register({
      name: key,
      kind: 'FIELD',
      candidateOriginValueIds: evaluation.valueIds,
      derivation: evaluation.unknown ? 'UNKNOWN' : 'PROVEN',
      discriminator: `stored::${frame.file}::${property.getStartLineNumber()}::${key}`,
      evidence: [
        evidenceForAstNode({
          context: state.context,
          path: frame.file,
          node: property,
          label: `\`${key}\` written here`,
          symbolName: key,
        }),
      ],
    });

    const sourceName = evaluation.valueIds
      .map((id) => state.values.get(id)?.name)
      .find((name) => name !== undefined);

    mappings.push(
      mapping(state, frame, {
        node: property,
        inputValueIds: evaluation.valueIds,
        outputValueIds: [outputId],
        operation: sourceName && sourceName !== key ? 'FIELD_RENAME' : 'OBJECT_CONSTRUCTION',
        kind: sourceName && sourceName !== key ? 'RENAME' : 'ONE_TO_ONE',
        summary:
          sourceName && sourceName !== key
            ? `stored as \`${key}\``
            : `stored under its own name`,
        derivation: evaluation.unknown ? 'UNKNOWN' : 'PROVEN',
      }),
    );
  }

  return { names, valueIds, mappings };
}

function asyncStep(
  state: TraceState,
  frame: Frame,
  node: Node,
  input: {
    readonly adapter: AdapterEntry;
    readonly operation: DataFlowOperation;
    readonly name: string;
    readonly args: readonly Node[];
    readonly symbol: string;
  },
): Evaluation {
  const subject = state.subjects.asyncWork(input.name);
  const inputs = input.args.flatMap((argument) => evaluate(state, frame, argument).valueIds);

  const label =
    input.operation === 'QUEUE_PUBLISH'
      ? `The source hands \`${input.name}\` to a queue to be done later`
      : `The source announces the \`${input.name}\` event`;

  const stepId = emit(state, frame, {
    operation: input.operation,
    label,
    technicalSymbol: input.symbol,
    inputValueIds: inputs,
    subjectId: subject?.id,
    asynchronous: true,
    derivation: subject ? 'PROVEN' : 'RESOLVED',
    evidence: [
      evidenceForAstNode({
        context: state.context,
        path: frame.file,
        node,
        label,
        symbolName: input.symbol,
      }),
    ],
    limitationCodes: [
      DATA_FLOW_LIMITATIONS.ASYNC_CONTINUATION_NOT_ESTABLISHED,
      ...(subject ? [] : [DATA_FLOW_LIMITATIONS.ENTITY_NOT_MATCHED_TO_SUBJECT]),
    ],
  });

  if (stepId) {
    recordTerminal(
      state,
      stepId,
      'ASYNCHRONOUS_CONTINUATION',
      'Work continues after the request has been answered',
      [DATA_FLOW_LIMITATIONS.ASYNC_CONTINUATION_NOT_ESTABLISHED],
    );
  }

  return { valueIds: [], stepId };
}

/* ------------------------------------------------------- calls into source */

function readLocalCall(
  state: TraceState,
  frame: Frame,
  node: Node,
  expression: Node,
  parts: readonly string[],
  args: readonly Node[],
): Evaluation {
  const symbol = parts[parts.length - 1] ?? shortText(expression);
  const root = parts[0] ?? symbol;
  const argumentValues = args.map((argument) => evaluate(state, frame, argument).valueIds);
  const flatArguments = argumentValues.flat();

  const binding = bindingFor(state, frame.file, root);

  if (binding?.kind === 'PACKAGE') {
    const adapter = adapterForSpecifier(binding.specifier);
    return opaqueCall(state, frame, node, {
      symbol: parts.join('.'),
      inputs: flatArguments,
      target: binding.specifier,
      reason: adapter
        ? `\`${binding.specifier}\` is a supported library and this call is not one of the shapes Procli reads.`
        : `\`${binding.specifier}\` is outside the analysed repository, so what it does with this value was not established.`,
      plainReason: adapter
        ? 'This call goes into a library Procli supports, in a shape it does not read, so what happens to the value there was not established.'
        : 'This call goes into a library outside the analysed repository, so what it does with this value was not established.',
      operation: 'EXTERNAL_BOUNDARY',
      limitationCodes: [
        DATA_FLOW_LIMITATIONS.CALL_TARGET_OUTSIDE_SNAPSHOT,
        ...(adapter ? [] : [DATA_FLOW_LIMITATIONS.UNSUPPORTED_ADAPTER]),
      ],
    });
  }

  const target = resolveCallTarget(state, frame, binding, symbol, parts.length === 1);

  if (!target) {
    // A client built from a package, reached through a local module that holds
    // it — the ordinary `lib/db` arrangement, with a library this pass does
    // not read. Naming the package is the difference between "Procli cannot
    // follow this" and "Procli cannot follow this *because* it does not read
    // that library", and only the second tells a reader whether to expect
    // support later.
    const behind = packageBehind(state, binding);
    if (behind !== undefined) {
      return opaqueCall(state, frame, node, {
        symbol: parts.join('.'),
        inputs: flatArguments,
        target: behind,
        reason: adapterForSpecifier(behind)
          ? `\`${behind}\` is a supported library and this call is not one of the shapes Procli reads.`
          : `\`${behind}\` is outside the analysed repository, so what it does with this value was not established.`,
        plainReason: adapterForSpecifier(behind)
          ? 'This call goes into a library Procli supports, in a shape it does not read, so what happens to the value there was not established.'
          : 'This call goes into a library outside the analysed repository, so what it does with this value was not established.',
        operation: 'EXTERNAL_BOUNDARY',
        limitationCodes: [
          DATA_FLOW_LIMITATIONS.CALL_TARGET_OUTSIDE_SNAPSHOT,
          ...(adapterForSpecifier(behind) ? [] : [DATA_FLOW_LIMITATIONS.UNSUPPORTED_ADAPTER]),
        ],
      });
    }

    return opaqueCall(state, frame, node, {
      symbol: parts.join('.'),
      inputs: flatArguments,
      target: parts.join('.'),
      reason: 'Procli could not find the definition of this function in the analysed source.',
      operation: 'UNRESOLVED_TRANSFORMATION',
      limitationCodes: [DATA_FLOW_LIMITATIONS.CALL_TARGET_NOT_RESOLVED],
    });
  }

  const key = `${target.file}#${target.name}`;

  if (frame.seen.has(key)) {
    state.limitations.add(DATA_FLOW_LIMITATIONS.RECURSION_STOPPED);
    return opaqueCall(state, frame, node, {
      symbol: parts.join('.'),
      inputs: flatArguments,
      target: parts.join('.'),
      reason: 'This function calls itself, directly or through another function, so the walk stopped here.',
      operation: 'UNRESOLVED_TRANSFORMATION',
      limitationCodes: [DATA_FLOW_LIMITATIONS.RECURSION_STOPPED],
    });
  }

  if (frame.depth + 1 > MAX_CALL_DEPTH) {
    state.truncation.depth = true;
    state.limitations.add(DATA_FLOW_LIMITATIONS.CALL_DEPTH_LIMIT_REACHED);
    return opaqueCall(state, frame, node, {
      symbol: parts.join('.'),
      inputs: flatArguments,
      target: parts.join('.'),
      reason: `The call chain reached ${String(MAX_CALL_DEPTH)} levels, which is as far as this pass follows one.`,
      operation: 'UNRESOLVED_TRANSFORMATION',
      limitationCodes: [DATA_FLOW_LIMITATIONS.CALL_DEPTH_LIMIT_REACHED],
    });
  }

  const subject = state.subjects.atLocation(
    { path: target.file, symbolName: target.name },
    ['SERVICE', 'SERVER_ACTION', 'API_ENDPOINT', 'COMPONENT'],
  );

  const callStepId = emit(state, frame, {
    operation: subject?.subjectType === 'SERVER_ACTION' ? 'SERVER_ACTION' : subject?.subjectType === 'SERVICE' ? 'SERVICE_CALL' : 'FUNCTION_CALL',
    label: `The source passes this to \`${target.name}\``,
    technicalSymbol: parts.join('.'),
    inputValueIds: flatArguments,
    subjectId: subject?.id,
    derivation: 'PROVEN',
    evidence: [
      evidenceForAstNode({
        context: state.context,
        path: frame.file,
        node,
        label: `\`${target.name}\` called here`,
        symbolName: target.name,
      }),
    ],
  });

  if (!callStepId) return { valueIds: [], unknown: true };

  const result = traceFunction(state, {
    file: target.file,
    declaration: target.declaration,
    label: target.name,
    symbolName: target.name,
    subjectId: subject?.id,
    argumentValueIds: argumentValues,
    depth: frame.depth + 1,
    seen: new Set([...frame.seen, key]),
    previous: [callStepId],
  });

  // The callee's own last steps become this frame's predecessors, so the
  // diagram shows the caller continuing after what the callee did rather than
  // jumping over it.
  if (result.lastStepIds.length > 0) {
    frame.previous = result.lastStepIds.map((stepId) => ({ stepId }));
  }

  if (result.returnValueIds.length === 0) {
    return {
      valueIds: [
        state.values.register({
          name: symbol,
          kind: 'UNKNOWN',
          derivation: 'UNKNOWN',
          discriminator: `callresult::${frame.file}::${node.getStartLineNumber()}::${symbol}`,
          limitationCodes: [DATA_FLOW_LIMITATIONS.HELPER_BODY_NOT_ESTABLISHED],
          evidence: [
            evidenceForAstNode({
              context: state.context,
              path: frame.file,
              node,
              label: `What \`${symbol}\` returns was not established`,
              symbolName: symbol,
              confidence: 'LOW',
            }),
          ],
        }),
      ],
      stepId: callStepId,
      unknown: true,
    };
  }

  return { valueIds: result.returnValueIds, stepId: callStepId };
}

/**
 * A call whose target could not be opened.
 *
 * Its output is a fresh unknown value, never the input passed through. That is
 * the whole point: a reader following `email` into this step is told the trail
 * stops, rather than being shown `email` coming out of a function nobody read.
 */
function opaqueCall(
  state: TraceState,
  frame: Frame,
  node: Node,
  input: {
    readonly symbol: string;
    readonly inputs: readonly string[];
    readonly target?: string;
    readonly reason: string;
    /** The same gap without naming the target. Defaults to `reason`. */
    readonly plainReason?: string;
    readonly operation: DataFlowOperation;
    readonly limitationCodes: readonly string[];
  },
): Evaluation {
  const outputId = state.values.register({
    name: input.symbol.split('.').pop() ?? 'result',
    visibleLabel: 'A value this walk could not follow',
    kind: 'UNKNOWN',
    derivation: 'UNKNOWN',
    discriminator: `opaque::${frame.file}::${node.getStartLineNumber()}::${input.symbol}`,
    limitationCodes: [...input.limitationCodes],
    evidence: [
      evidenceForAstNode({
        context: state.context,
        path: frame.file,
        node,
        label: `\`${input.symbol}\` called here`,
        symbolName: input.symbol,
        confidence: 'LOW',
      }),
    ],
  });

  const stepId = emit(state, frame, {
    operation: input.operation,
    label: `The source passes this to \`${input.symbol}\`, which Procli could not open`,
    technicalSymbol: input.symbol,
    inputValueIds: input.inputs,
    outputValueIds: [outputId],
    mappings: [
      mapping(state, frame, {
        node,
        inputValueIds: input.inputs,
        outputValueIds: [outputId],
        operation: input.operation,
        kind: 'UNKNOWN',
        summary: 'what comes out was not established',
        fallbackReason: input.reason,
        derivation: 'UNKNOWN',
        limitationCodes: input.limitationCodes,
      }),
    ],
    unresolvedTarget: input.target,
    externalTarget: input.operation === 'EXTERNAL_BOUNDARY' ? input.target : undefined,
    derivation: 'UNKNOWN',
    evidence: [
      evidenceForAstNode({
        context: state.context,
        path: frame.file,
        node,
        label: `\`${input.symbol}\` called here`,
        symbolName: input.symbol,
        confidence: 'LOW',
      }),
    ],
    limitationCodes: input.limitationCodes,
  });

  if (stepId) {
    recordUnresolved(
      state,
      stepId,
      input.reason,
      input.target,
      input.limitationCodes,
      input.plainReason,
    );
    if (input.operation === 'EXTERNAL_BOUNDARY') {
      recordTerminal(state, stepId, 'UNKNOWN_OUTCOME', 'The trail stops at a library boundary', [
        ...input.limitationCodes,
      ]);
    }
  }

  for (const code of input.limitationCodes) state.limitations.add(code);

  return { valueIds: [outputId], stepId, unknown: true };
}

interface CallTarget {
  readonly file: string;
  readonly name: string;
  readonly declaration: Node;
}

function resolveCallTarget(
  state: TraceState,
  frame: Frame,
  binding: NameBinding | undefined,
  symbol: string,
  /** True when the call is written as a bare name: `format(x)`, not `helper.format(x)`. */
  isBareCall: boolean,
): CallTarget | undefined {
  if (binding?.kind === 'SNAPSHOT') {
    return findDeclaration(state, binding.file, binding.exportName === 'default' ? 'default' : binding.exportName);
  }
  if (binding?.kind === 'LOCAL') {
    return findDeclaration(state, binding.file, binding.exportName);
  }
  if (binding?.kind === 'UNRESOLVED') return undefined;

  // Only a bare call may be looked up as a declaration in the calling file.
  // `symbol` is the *leaf* of the chain, so for `helper.format(x)` it is
  // `format` — and searching this file for a top-level `format` matched an
  // unrelated function of the same name, walked its body, and attributed
  // everything it does to this flow. `this.doThing(x)` reached the same path,
  // because `calleeParts` drops `this`.
  //
  // With a receiver that resolved to nothing, the call goes unresolved
  // instead. That is the honest answer: nothing established what `helper` is.
  if (!isBareCall) return undefined;

  return findDeclaration(state, frame.file, symbol);
}

function findDeclaration(
  state: TraceState,
  file: string,
  exportName: string,
  /**
   * The re-export hops already taken, as `file::name`.
   *
   * Two barrels that re-export each other - `a/index.ts: export * from '../b'`
   * beside `b/index.ts: export * from '../a'`, an ordinary monorepo shape -
   * recursed until the stack ran out. `export *` takes the unnamed branch
   * below, so the name never changes and the cycle is guaranteed. The
   * RangeError landed in the per-entry catch and the flow disappeared with no
   * reason recorded, which is the silent skip this model is built to avoid.
   */
  seen: ReadonlySet<string> = new Set(),
): CallTarget | undefined {
  const source = state.snapshot.parsed(file);
  if (!source) return undefined;

  const here = `${file}::${exportName}`;
  if (seen.has(here)) return undefined;
  const visited = new Set([...seen, here]);

  if (exportName === 'default') {
    const fn = source.getFunctions().find((entry) => entry.isDefaultExport());
    if (fn) return { file, name: fn.getName() ?? 'default', declaration: fn };
  }

  const fn = source.getFunctions().find((entry) => entry.getName() === exportName);
  if (fn) return { file, name: exportName, declaration: fn };

  for (const statement of source.getVariableStatements()) {
    for (const declaration of statement.getDeclarations()) {
      if (declaration.getName() !== exportName) continue;
      const initializer = declaration.getInitializer();
      if (
        initializer &&
        (Node.isArrowFunction(initializer) || Node.isFunctionExpression(initializer))
      ) {
        return { file, name: exportName, declaration: initializer };
      }
      return undefined;
    }
  }

  // One re-export hop, which is what a barrel file is. Deeper chains resolve
  // through the same path because the hop lands in another file and is asked
  // again.
  for (const exportDeclaration of source.getExportDeclarations()) {
    const specifier = exportDeclaration.getModuleSpecifierValue();
    if (!specifier) continue;
    const resolved = resolveSpecifier(state.snapshot, file, specifier);
    if (!('file' in resolved)) continue;

    const named = exportDeclaration
      .getNamedExports()
      .find(
        (entry) =>
          (entry.getAliasNode()?.getText() ?? entry.getNameNode().getText()) === exportName,
      );
    const nextName =
      exportDeclaration.getNamedExports().length === 0
        ? exportName
        : named?.getNameNode().getText();
    if (!nextName) continue;

    const found = findDeclaration(state, resolved.file, nextName, visited);
    if (found) return found;
  }

  return undefined;
}

/* -------------------------------------------------------------- bindings */

const bindingCache = new WeakMap<object, Map<string, ReadonlyMap<string, NameBinding>>>();

function bindingFor(
  state: TraceState,
  file: string,
  name: string,
): NameBinding | undefined {
  let perSnapshot = bindingCache.get(state.snapshot as unknown as object);
  if (!perSnapshot) {
    perSnapshot = new Map();
    bindingCache.set(state.snapshot as unknown as object, perSnapshot);
  }

  let bindings = perSnapshot.get(file);
  if (!bindings) {
    bindings = bindingsFor(state.snapshot, file);
    perSnapshot.set(file, bindings);
  }

  return bindings.get(name);
}

/**
 * The supported library behind a name, following at most one module hop.
 *
 * One hop, because `import { db } from '@/lib/db'` where `lib/db.ts` imports
 * Prisma is how nearly every repository is written, and refusing to follow it
 * would leave every database call in the application unresolved. Two hops
 * would start attributing a client to a module that merely re-exports
 * something unrelated.
 */
function adapterFromBinding(
  state: TraceState,
  file: string,
  binding: NameBinding | undefined,
): AdapterEntry | undefined {
  const specifier = packageBehind(state, binding);
  return specifier === undefined ? undefined : adapterForSpecifier(specifier);
}

/**
 * The package a value was built from, following at most one module hop.
 *
 * One hop, because `import { db } from '@/lib/db'` where `lib/db.ts` imports
 * Prisma is how nearly every repository is written, and refusing to follow it
 * would leave every database call in the application unresolved. Two hops
 * would start attributing a client to a module that merely re-exports
 * something unrelated.
 *
 * Inside that hop the *initializer* decides, not the file's import list. A
 * `lib/store.ts` that imports both Redis and BullMQ exports two clients built
 * from two packages, and taking the file's first import would report every
 * queue publish in the repository as a cache operation. Only when the
 * initializer says nothing and the file imports exactly one recognisable
 * package does that package stand in — with one candidate there is nothing to
 * choose wrongly between.
 */
function packageBehind(state: TraceState, binding: NameBinding | undefined): string | undefined {
  if (!binding) return undefined;
  if (binding.kind === 'PACKAGE') return binding.specifier;
  if (binding.kind !== 'SNAPSHOT' && binding.kind !== 'LOCAL') return undefined;

  const source = state.snapshot.parsed(binding.file);
  if (!source) return undefined;

  for (const statement of source.getVariableStatements()) {
    for (const declaration of statement.getDeclarations()) {
      if (declaration.getName() !== binding.exportName) continue;

      const initializer = declaration.getInitializer();
      if (!initializer) continue;

      const constructor =
        Node.isNewExpression(initializer) || Node.isCallExpression(initializer)
          ? calleeParts(initializer.getExpression()).parts[0]
          : undefined;

      const constructorBinding = constructor
        ? bindingFor(state, binding.file, constructor)
        : undefined;
      if (constructorBinding?.kind === 'PACKAGE') return constructorBinding.specifier;

      // The declaration exists and its initializer is not a package
      // constructor — an object literal, a local factory, a plain value. That
      // is the initializer *saying something*, and what it says is "not this
      // package". Falling through to the file's import list here is what made
      // `export const flags = buildFlagStore()` in a file that also imports
      // ioredis report every `flags.get(...)` as a cache read: an import
      // standing in as proof of a call, which is the one inference this
      // feature is built not to make.
      return undefined;
    }
  }

  const imported = [
    ...new Set(
      source
        .getImportDeclarations()
        .map((declaration) => declaration.getModuleSpecifierValue())
        .filter((specifier) => !specifier.startsWith('.') && !specifier.startsWith('@/')),
    ),
  ];

  return imported.length === 1 ? imported[0] : undefined;
}

/* --------------------------------------------------------------- helpers */

function mapping(
  state: TraceState,
  frame: Frame,
  input: {
    readonly node: Node;
    readonly inputValueIds: readonly string[];
    readonly outputValueIds: readonly string[];
    readonly operation: DataFlowOperation;
    readonly kind: DataFlowFieldMappingDto['kind'];
    readonly summary: string;
    readonly fallbackReason?: string;
    readonly derivation: KnowledgeDerivationState;
    readonly limitationCodes?: readonly string[];
  },
): DataFlowFieldMappingDto {
  return {
    id: `dfm_${stableHash(
      `${state.flowKey}::${frame.file}::${String(input.node.getStart())}::${input.operation}::${input.outputValueIds.join(',')}`,
    )}`,
    inputValueIds: [...input.inputValueIds],
    outputValueIds: [...input.outputValueIds],
    operation: input.operation,
    kind: input.kind,
    summary: input.summary,
    // The same mapping said without naming a field, composed from the kind
    // alone. The projection swaps it in for a reader with no source
    // entitlement rather than editing the technical summary.
    plainSummary: PLAIN_MAPPING_SUMMARIES[input.kind],
    fallbackReason: input.fallbackReason,
    derivation: input.derivation,
    evidence: [
      evidenceForAstNode({
        context: state.context,
        path: frame.file,
        node: input.node,
        label: input.summary,
      }),
    ],
    limitationCodes: [...(input.limitationCodes ?? [])].sort(),
  };
}

/** Every tracked value an expression mentions, for a guard's input list. */
function referencedValues(state: TraceState, frame: Frame, expression: Node): string[] {
  const found = new Set<string>();

  const visit = (node: Node): void => {
    if (Node.isIdentifier(node)) {
      const bound = frame.bindings.get(node.getText());
      if (bound) for (const id of bound) found.add(id);
    }
    if (Node.isPropertyAccessExpression(node)) {
      const base = node.getExpression();
      if (Node.isIdentifier(base) && frame.bindings.has(base.getText())) {
        // Read as a field rather than as its object. A guard on `body.email`
        // is a check on that field, and recording only `body` leaves a reader
        // unable to follow the field they came for past the guard. Property
        // access emits no step, so this adds nothing to the diagram.
        for (const id of evaluatePropertyAccess(state, frame, node).valueIds) found.add(id);
        return;
      }
    }
    node.forEachChild(visit);
  };

  visit(expression);
  return [...found];
}

/** The expression as written, bounded so one line of a bundle cannot arrive. */
function shortText(node: Node): string {
  const text = node.getText().replace(/\s+/g, ' ').trim();
  return text.length > 120 ? `${text.slice(0, 117)}…` : text;
}
