/**
 * The walk that turns JSX text into inert nodes.
 *
 * Two rules shape everything here.
 *
 * The first is that this is a walk over an *abstract syntax tree*, never an
 * evaluation. Nothing is called, nothing is resolved through a module loader,
 * and no value in a repository is ever computed — the walk reads what the
 * source spells out and says "unknown" about the rest.
 *
 * The second is that the walk has no discard branch. Every construct it meets
 * leaves something behind: a primitive it recognised, a bounded `COMPONENT`
 * for something it could name but not open, an `UNKNOWN` for something it
 * could not name at all, or a limitation code on the nearest node. A page that
 * quietly omits what the extractor did not understand looks complete exactly
 * where it is least trustworthy, and a builder has no way to see the hole.
 */
import {
  Node,
  SyntaxKind,
  type ArrowFunction,
  type FunctionDeclaration,
  type FunctionExpression,
  type JsxAttributeLike,
} from 'ts-morph';
import { stableHash } from '@procli/shared/stable-hash';
import type {
  EvidenceRef,
  KnowledgeDerivationState,
  StaticAssetRef,
  StaticPageAction,
  StaticPageNode,
  StaticPageNodeKind,
  StaticTextContent,
  StaticWrapperRef,
  StaticWrapperRole,
} from '@procli/contracts';

import { returningBranches, type ReturningBranch } from './branches';
import { classifyCondition, labelForStateKind, type StateKind } from './conditions';
import type { EvidenceContext } from './evidence';
import { evidenceForAstNode } from './evidence';
import type { ExtractionCache } from './extraction-cache';
import { createExtractionCache } from './extraction-cache';
import type { NameBinding } from './module-graph';
import { MAX_COMPONENT_BRANCHES, MAX_COMPONENT_DEPTH, PAGE_LIMITATIONS } from './page-model.constants';
import { NON_VISUAL_ELEMENTS, kindForElement, kindForPackageComponent } from './primitives';
import { semanticFor } from '../component-semantics';
import type { TagResolution } from './tag-resolution';
import { resolveProperties } from './properties';
import type { Snapshot } from './source-project';
import {
  EMPTY_SCOPE,
  MAX_STATIC_REPETITION,
  evaluate,
  literalValue,
  overlayScope,
  type StaticScope,
  type StaticValue,
} from './static-values';
import { createVariantSink, resolveStyles, type StylesheetIndex, type VariantSink } from './style-tokens';
import {
  describeExpression,
  describedText,
  expressionText,
  literalOf,
  normalizeJsxText,
  provenText,
  resolvedText,
} from './text-content';

/** A state under construction; frozen into the contract shape at the end. */
export interface StateBuilder {
  readonly id: string;
  kind: StateKind;
  label: string;
  condition?: string;
  /** True for the arm taken while `condition` is false. */
  conditionNegated?: boolean;
  conditionSummary?: string;
  readonly nodeIds: string[];
  derivation: KnowledgeDerivationState;
  readonly evidence: EvidenceRef[];
  readonly limitationCodes: string[];
}

export interface WalkWorld {
  readonly snapshot: Snapshot;
  readonly stylesheets: StylesheetIndex;
  readonly context: EvidenceContext;
  readonly routeSubjectId: string;
  readonly states: StateBuilder[];
  readonly actions: StaticPageAction[];
  readonly limitations: Set<string>;
  readonly usedIds: Set<string>;
  /** Snapshot-shaped work, shared with every other route in the same run. */
  readonly cache: ExtractionCache;
  /** Viewport and theme variants this page's own styling depends on. */
  readonly variants: VariantSink;
  /**
   * Where the next layer of the route is drawn, by slot id.
   *
   * A layout's `children` is bound to a `ROUTE_SLOT` value naming one of
   * these; the walk calls it at the point the layout renders `children`, so
   * the nested layout or page is composed inside it rather than beside it.
   */
  readonly routeSlots: Map<string, RouteSlotRenderer>;
}

/** Draws the next layer of a route at the frame where a layout placed it. */
export type RouteSlotRenderer = (frame: WalkFrame) => StaticPageNode[];

export function createWorld(input: {
  readonly snapshot: Snapshot;
  readonly context: EvidenceContext;
  readonly routeSubjectId: string;
  /** Omitted only by a caller rebuilding exactly one page. */
  readonly cache?: ExtractionCache;
}): WalkWorld {
  const cache = input.cache ?? createExtractionCache(input.snapshot);

  return {
    snapshot: input.snapshot,
    stylesheets: cache.stylesheets(),
    context: input.context,
    routeSubjectId: input.routeSubjectId,
    states: [],
    actions: [],
    limitations: new Set<string>(),
    usedIds: new Set<string>(),
    cache,
    variants: createVariantSink(),
    routeSlots: new Map(),
  };
}

export type WalkFrame = Frame;

interface Frame {
  readonly file: string;
  /** Structural path, which is what makes an id survive a rebuild. */
  readonly idPath: string;
  readonly stateIds: readonly string[];
  readonly depth: number;
  /**
   * How many JSX levels deep this frame is, across inlined components, so a
   * pathologically nested file stops at a bound rather than exhausting the
   * stack of the scan that reads it.
   */
  readonly nesting?: number;
  /** Components already being inlined, so a cycle stops instead of spinning. */
  readonly componentStack: ReadonlySet<string>;
  /**
   * Values bound by the call site that rendered this frame's component.
   *
   * Props travel down rather than being looked up, because the value of
   * `title` inside a component is a fact about who rendered it — the same
   * component two levels apart carries two different strings, and a scope
   * keyed by file could only hold one of them.
   */
  readonly props: StaticScope;
}

export function rootFrame(file: string, idPath: string): Frame {
  return { file, idPath, stateIds: [], depth: 0, componentStack: new Set(), props: EMPTY_SCOPE };
}

/**
 * The props a layout or template component receives from the App Router.
 *
 * Only `children` is known, and it is the route slot. Bound in both parameter
 * shapes, like any call site's props, so `{ children }` and `props.children`
 * reach the same slot.
 */
export function routeSlotScope(declaration: Node, slotId: string): StaticScope {
  const slot: StaticValue = { kind: 'ROUTE_SLOT', slotId };
  const parameterName = singleParameterName(declaration);
  if (parameterName) {
    return new Map([
      [parameterName, { kind: 'OBJECT', entries: new Map([['children', slot]]) } as StaticValue],
    ]);
  }
  return new Map([['children', slot]]);
}

function walkRouteSlot(world: WalkWorld, frame: Frame, slotId: string, evidence: EvidenceRef): StaticPageNode[] {
  const render = world.routeSlots.get(slotId);
  if (render) return render(frame);
  return [
    makeNode(world, frame, {
      kind: 'REGION',
      sourceName: 'children',
      label: 'Nested route content',
      derivation: 'PROVEN',
      evidence: [evidence],
    }),
  ];
}

/**
 * Everything a name can mean in this frame: the file's constants, overlaid by
 * the props its caller passed. Constants are parsed once per file per page.
 */
function scopeFor(world: WalkWorld, frame: Frame): StaticScope {
  return overlayScope(world.cache.constantsOf(frame.file), frame.props);
}

export function newState(
  world: WalkWorld,
  input: {
    readonly idPath: string;
    readonly kind: StateKind;
    readonly label: string;
    readonly condition?: string;
    readonly conditionNegated?: boolean;
    readonly conditionSummary?: string;
    readonly derivation: KnowledgeDerivationState;
    readonly evidence: readonly EvidenceRef[];
  },
): StateBuilder {
  const state: StateBuilder = {
    id: `st_${stableHash(`${world.routeSubjectId}::${input.idPath}`)}`,
    kind: input.kind,
    label: input.label,
    condition: input.condition,
    conditionNegated: input.conditionNegated,
    conditionSummary: input.conditionSummary,
    nodeIds: [],
    derivation: input.derivation,
    evidence: [...input.evidence],
    limitationCodes: [],
  };
  world.states.push(state);
  return state;
}

function mintId(world: WalkWorld, idPath: string): string {
  let candidate = `nod_${stableHash(`${world.routeSubjectId}::${idPath}`)}`;
  let suffix = 1;
  while (world.usedIds.has(candidate)) {
    suffix += 1;
    candidate = `nod_${stableHash(`${world.routeSubjectId}::${idPath}#${suffix}`)}`;
  }
  world.usedIds.add(candidate);
  return candidate;
}

interface NodeDraft {
  readonly kind: StaticPageNodeKind;
  readonly sourceName?: string;
  readonly label?: string;
  readonly text?: StaticTextContent;
  readonly asset?: StaticAssetRef;
  readonly styles?: StaticPageNode['styles'];
  readonly properties?: Record<string, string>;
  readonly actionIds?: readonly string[];
  readonly children?: readonly StaticPageNode[];
  readonly derivation: KnowledgeDerivationState;
  readonly evidence: readonly EvidenceRef[];
  readonly limitationCodes?: readonly string[];
  readonly unknownReason?: string;
}

/**
 * The single constructor for a node.
 *
 * Evidence is a required argument rather than an optional field, so the walk
 * has no path that produces something drawable without provenance. That is the
 * accuracy contract's first rule, enforced by the shape of the code instead of
 * by remembering.
 */
export function makeNode(world: WalkWorld, frame: Frame, draft: NodeDraft): StaticPageNode {
  if (draft.evidence.length === 0) {
    throw new Error(`page-model: refused to emit a ${draft.kind} node with no evidence`);
  }

  const id = mintId(world, `${frame.file}#${frame.idPath}`);

  for (const stateId of frame.stateIds) {
    const state = world.states.find((candidate) => candidate.id === stateId);
    if (state && !state.nodeIds.includes(id)) state.nodeIds.push(id);
  }

  return {
    id,
    kind: draft.kind,
    sourceName: draft.sourceName,
    label: draft.label,
    text: draft.text,
    asset: draft.asset,
    styles: draft.styles ?? [],
    properties:
      draft.properties && Object.keys(draft.properties).length > 0 ? draft.properties : undefined,
    actionIds: draft.actionIds ?? [],
    stateIds: [...frame.stateIds],
    children: draft.children ?? [],
    derivation: draft.derivation,
    evidence: [...draft.evidence],
    limitationCodes: [...new Set(draft.limitationCodes ?? [])].sort(),
    unknownReason: draft.unknownReason,
  };
}

/**
 * The JSX an expression contains, outermost elements only.
 *
 * Used for the shapes that are not a component body — a `map` callback, an
 * attribute — where there is no branching to read and the answer is simply
 * "the elements here".
 */
export function outermostJsx(node: Node): { roots: Node[]; multipleBranches: boolean } {
  const all = [
    ...node.getDescendantsOfKind(SyntaxKind.JsxElement),
    ...node.getDescendantsOfKind(SyntaxKind.JsxSelfClosingElement),
    ...node.getDescendantsOfKind(SyntaxKind.JsxFragment),
  ].sort((left, right) => left.getPos() - right.getPos());

  const roots = all.filter(
    (candidate) =>
      !all.some(
        (other) =>
          other !== candidate &&
          other.getPos() <= candidate.getPos() &&
          other.getEnd() >= candidate.getEnd(),
      ),
  );

  return { roots: roots.slice(0, 1), multipleBranches: roots.length > 1 };
}

export interface ComponentChildren {
  readonly children: readonly StaticPageNode[];
  /** True when the component draws more than one mutually exclusive view. */
  readonly multipleBranches: boolean;
}

/** `!(x)` as `guardsFor` writes it, unwrapped back into a condition and a sense. */
function readSense(condition: string): { readonly text: string; readonly negated: boolean } {
  const negated = /^!\((.*)\)$/.exec(condition);
  return negated?.[1] !== undefined
    ? { text: negated[1], negated: true }
    : { text: condition, negated: false };
}

/**
 * A component's body, drawn as one view per returning branch.
 *
 * Branches that share a guard share a state, so two sibling elements returned
 * together stay together. Branches that do not are mutually exclusive by
 * construction: each names its own state, and the renderer draws one state at
 * a time, so no arrangement of the selector composes a page the application
 * cannot be in.
 */
export function componentChildren(
  world: WalkWorld,
  frame: Frame,
  declaration: Node,
): ComponentChildren {
  const { branches, truncated } = returningBranches(declaration, MAX_COMPONENT_BRANCHES);
  if (truncated) world.limitations.add(PAGE_LIMITATIONS.BRANCH_LIMIT_REACHED);

  const groups = new Map<string, ReturningBranch[]>();
  for (const branch of branches) {
    const key = branch.conditions.join(' && ');
    const existing = groups.get(key);
    if (existing) existing.push(branch);
    else groups.set(key, [branch]);
  }

  // One *unguarded* group is the ordinary component: it draws unconditionally
  // and needs no state. One *guarded* group is not the same thing — a
  // component whose only JSX return sits behind `if (isLoading)` draws
  // nothing the rest of the time, and treating it as unconditional content
  // puts a loading view on the page as if it were always there.
  const onlyGroup = groups.size === 1 ? [...groups.entries()][0] : undefined;
  if (onlyGroup && onlyGroup[0] === '') {
    return {
      children: onlyGroup[1].flatMap((branch, index) => walkChild(world, frame, branch.root, index)),
      multipleBranches: false,
    };
  }
  if (groups.size === 0) return { children: [], multipleBranches: false };

  const children: StaticPageNode[] = [];
  let position = 0;
  let group = 0;

  for (const [key, members] of groups) {
    const condition = key === '' ? undefined : key;
    const last = members[0]?.conditions.at(-1);
    const sense = last ? readSense(last) : undefined;
    const classified = sense
      ? classifyCondition(sense.text, sense.negated)
      : { kind: 'DEFAULT' as StateKind, label: labelForStateKind('DEFAULT'), summary: '' };

    // The unguarded branch *is* the default view of this route, so it joins
    // the page's existing default state rather than minting a second one
    // beside it. Without this the whole body of a component with one early
    // return sits behind a state nobody selected, and the route opens showing
    // its layout chrome and nothing else — the page is all there, and all of
    // it is hidden.
    const state =
      condition === undefined
        ? (world.states.find((candidate) => candidate.kind === 'DEFAULT') ??
          defaultBranchState(world, frame, declaration, members[0]?.root))
        : newState(world, {
            idPath: `${frame.file}#${frame.idPath}/return/${group}`,
            kind: classified.kind,
            label: classified.label,
            condition,
            conditionSummary: `The source returns this view ${classified.summary.replace(/^Shown /, '')}`,
            // That the branch exists is proven by the return statement; what
            // the guard means is a reading of a name, so the state is
            // inferred.
            derivation: 'INFERRED',
            evidence: [
              evidenceForAstNode({
                context: world.context,
                path: frame.file,
                node: members[0]?.root ?? declaration,
                label: `Returned when \`${condition}\``,
                confidence: 'MEDIUM',
              }),
            ],
          });

    const branchFrame: Frame = { ...frame, stateIds: [...frame.stateIds, state.id] };
    for (const member of members) {
      children.push(...walkChild(world, branchFrame, member.root, position));
      position += 1;
    }
    group += 1;
  }

  return { children, multipleBranches: groups.size > 1 };
}

/**
 * The default state for a component walked outside a route page.
 *
 * A page always has one, created from its route file before the walk begins.
 * A component reached some other way may not, and its unguarded branch still
 * needs a state to belong to.
 */
function defaultBranchState(
  world: WalkWorld,
  frame: Frame,
  declaration: Node,
  root: Node | undefined,
): StateBuilder {
  return newState(world, {
    idPath: `${frame.file}#${frame.idPath}/return/default`,
    kind: 'DEFAULT',
    label: labelForStateKind('DEFAULT'),
    conditionSummary: 'Returned when no earlier guard in this component matched.',
    derivation: 'PROVEN',
    evidence: [
      evidenceForAstNode({
        context: world.context,
        path: frame.file,
        node: root ?? declaration,
        label: 'Returned by default',
      }),
    ],
  });
}

/** Walks one JSX root plus everything under it. */
export function walkJsxRoot(world: WalkWorld, frame: Frame, node: Node): StaticPageNode[] {
  return walkChild(world, frame, node, 0);
}

function childFrame(frame: Frame, index: number, stateIds?: readonly string[]): Frame {
  return {
    ...frame,
    idPath: `${frame.idPath}/${index}`,
    stateIds: stateIds ?? frame.stateIds,
    nesting: (frame.nesting ?? 0) + 1,
  };
}

/** How deep JSX may nest, counting through inlined components, before the walk stops. */
const MAX_JSX_NESTING = 160;

function walkChildren(world: WalkWorld, frame: Frame, children: readonly Node[]): StaticPageNode[] {
  return children.flatMap((child, index) => walkChild(world, frame, child, index));
}

function walkChild(world: WalkWorld, frame: Frame, child: Node, index: number): StaticPageNode[] {
  const here = childFrame(frame, index);

  if ((here.nesting ?? 0) > MAX_JSX_NESTING) {
    if ((here.nesting ?? 0) > MAX_JSX_NESTING + 1) return [];
    world.limitations.add(PAGE_LIMITATIONS.JSX_NESTING_LIMIT_REACHED);
    return [
      makeNode(world, here, {
        kind: 'UNKNOWN',
        sourceName: '#nesting',
        label: 'Nested too deeply to draw',
        derivation: 'UNKNOWN',
        evidence: [
          evidenceForAstNode({ context: world.context, path: here.file, node: child, label: 'Deeply nested JSX' }),
        ],
        limitationCodes: [PAGE_LIMITATIONS.JSX_NESTING_LIMIT_REACHED],
        unknownReason: `The markup here is nested more than ${MAX_JSX_NESTING} levels deep, which is where this analysis stops so one file cannot exhaust the scan.`,
      }),
    ];
  }

  if (Node.isJsxText(child)) {
    const text = normalizeJsxText(child.getText());
    if (text === '') return [];
    return [
      makeNode(world, here, {
        kind: 'TEXT',
        sourceName: '#text',
        text: provenText(text),
        derivation: 'PROVEN',
        evidence: [
          evidenceForAstNode({
            context: world.context,
            path: here.file,
            node: child,
            label: 'Literal text in the source',
          }),
        ],
      }),
    ];
  }

  if (Node.isJsxFragment(child)) {
    return walkChildren(world, here, child.getJsxChildren());
  }

  if (Node.isJsxElement(child) || Node.isJsxSelfClosingElement(child)) {
    return walkElement(world, here, child);
  }

  if (Node.isJsxExpression(child)) {
    return walkExpressionContainer(world, here, child);
  }

  return [];
}

/* --------------------------------------------------------------- expressions */

function walkExpressionContainer(world: WalkWorld, frame: Frame, container: Node): StaticPageNode[] {
  if (!Node.isJsxExpression(container)) return [];
  const expression = container.getExpression();
  if (!expression) return [];

  const evidence = evidenceForAstNode({
    context: world.context,
    path: frame.file,
    node: container,
    label: 'Expression rendered into the page',
  });

  const scope = scopeFor(world, frame);

  // `children` given by a call site is that call site's JSX, walked in the
  // file that wrote it. `children` with nothing bound is the App Router's own
  // slot, which is a different claim and keeps its own wording.
  if (Node.isIdentifier(expression) && expression.getText() === 'children') {
    const bound = scope.get('children');
    if (bound?.kind === 'JSX') return walkBoundJsx(world, frame, bound);
    if (bound?.kind === 'ROUTE_SLOT') return walkRouteSlot(world, frame, bound.slotId, evidence);
    return [
      makeNode(world, frame, {
        kind: 'REGION',
        sourceName: 'children',
        label: 'Nested route content',
        derivation: 'PROVEN',
        evidence: [evidence],
      }),
    ];
  }

  if (Node.isConditionalExpression(expression)) {
    return walkTernary(world, frame, expression);
  }

  if (Node.isBinaryExpression(expression)) {
    const operator = expression.getOperatorToken().getText();
    if (operator === '&&' || operator === '||') {
      return walkGuard(world, frame, expression, operator);
    }
  }

  if (Node.isCallExpression(expression)) {
    const repeated = walkRepetition(world, frame, expression);
    if (repeated) return repeated;
    const helper = walkHelperCall(world, frame, expression);
    if (helper) return helper;
  }

  const resolved = evaluate(expression, scope);

  if (resolved?.kind === 'JSX') return walkBoundJsx(world, frame, resolved);
  if (resolved?.kind === 'ROUTE_SLOT') return walkRouteSlot(world, frame, resolved.slotId, evidence);

  if (resolved?.kind === 'LITERAL') {
    return [
      makeNode(world, frame, {
        kind: 'TEXT',
        sourceName: '#text',
        text: resolved.proven ? provenText(resolved.value) : resolvedText(resolved.value),
        derivation: resolved.proven ? 'PROVEN' : 'RESOLVED',
        evidence: [evidence],
      }),
    ];
  }

  if (resolved?.kind === 'DYNAMIC') {
    return [
      makeNode(world, frame, {
        kind: 'TEXT',
        sourceName: '#dynamic',
        text: describedText(resolved.description),
        derivation: 'UNKNOWN',
        evidence: [evidence],
        limitationCodes: [PAGE_LIMITATIONS.DYNAMIC_TEXT_CONTENT],
      }),
    ];
  }

  if (
    Node.isJsxElement(expression) ||
    Node.isJsxSelfClosingElement(expression) ||
    Node.isJsxFragment(expression)
  ) {
    return walkChild(world, frame, expression, 0);
  }

  return [
    makeNode(world, frame, {
      kind: 'TEXT',
      sourceName: '#dynamic',
      text: describedText(describeExpression(expression)),
      derivation: 'UNKNOWN',
      evidence: [evidence],
      limitationCodes: [PAGE_LIMITATIONS.DYNAMIC_TEXT_CONTENT],
    }),
  ];
}

/**
 * `{renderHeader()}` or `{renderRow(item)}`: a function in this file that
 * returns JSX, drawn as if it were a component whose parameters are the
 * arguments given. Nothing is called; the function's body is walked with its
 * parameters bound to what the call site passes, exactly as props are.
 */
function walkHelperCall(world: WalkWorld, frame: Frame, call: Node): StaticPageNode[] | undefined {
  if (!Node.isCallExpression(call)) return undefined;
  const callee = call.getExpression();
  if (!Node.isIdentifier(callee)) return undefined;

  const name = callee.getText();
  const binding = world.cache.bindingsOf(frame.file).get(name);
  if (binding?.kind !== 'LOCAL') return undefined;

  const key = `${binding.file}::${name}::helper`;
  if (frame.componentStack.has(key) || frame.depth >= MAX_COMPONENT_DEPTH) return undefined;

  const resolved = world.cache.componentOf(binding.file, name);
  const holder = resolved ? functionOf(resolved.declaration) : undefined;
  if (!resolved || !holder) return undefined;

  const scope = scopeFor(world, frame);
  const props = new Map<string, StaticValue>();
  const parameters = holder.getParameters();
  const argumentsGiven = call.getArguments();
  parameters.forEach((parameter, index) => {
    const parameterName = parameter.getNameNode();
    const argument = argumentsGiven[index];
    if (!Node.isIdentifier(parameterName)) return;
    const value = argument ? evaluate(argument, scope) : undefined;
    props.set(
      parameterName.getText(),
      value ?? { kind: 'DYNAMIC', description: argument ? describeExpression(argument) : parameterName.getText() },
    );
  });

  const innerFrame: Frame = {
    file: resolved.file,
    idPath: `${frame.idPath}~${name}()`,
    stateIds: frame.stateIds,
    depth: frame.depth + 1,
    nesting: frame.nesting,
    componentStack: new Set([...frame.componentStack, key]),
    props,
  };

  return [...componentChildren(world, innerFrame, resolved.body).children];
}

/** `{a ? <X/> : <Y/>}` — two branches that can never be on screen together. */
function walkTernary(world: WalkWorld, frame: Frame, expression: Node): StaticPageNode[] {
  if (!Node.isConditionalExpression(expression)) return [];
  const condition = expressionText(expression.getCondition());

  const evidence = evidenceForAstNode({
    context: world.context,
    path: frame.file,
    node: expression,
    label: `Conditional branch on \`${condition}\``,
    confidence: 'MEDIUM',
  });

  const branch = (arm: Node, negated: boolean, index: number): StaticPageNode[] => {
    const classified = classifyCondition(condition, negated);
    const state = newState(world, {
      idPath: `${frame.file}#${frame.idPath}/${negated ? 'else' : 'then'}`,
      kind: classified.kind,
      label: classified.label,
      condition,
      // Both arms record the expression the source wrote once. This is the
      // only thing that tells them apart.
      conditionNegated: negated,
      conditionSummary: classified.summary,
      derivation: 'INFERRED',
      evidence: [evidence],
    });
    return walkChild(world, { ...frame, stateIds: [...frame.stateIds, state.id] }, arm, index);
  };

  return [...branch(expression.getWhenTrue(), false, 0), ...branch(expression.getWhenFalse(), true, 1)];
}

/** `{cond && <X/>}` — one branch the source proves, plus its condition. */
function walkGuard(
  world: WalkWorld,
  frame: Frame,
  expression: Node,
  operator: string,
): StaticPageNode[] {
  if (!Node.isBinaryExpression(expression)) return [];
  const condition = expressionText(expression.getLeft());
  const classified = classifyCondition(condition, operator === '||');

  const state = newState(world, {
    idPath: `${frame.file}#${frame.idPath}/guard`,
    kind: classified.kind,
    label: classified.label,
    condition,
    conditionNegated: operator === '||',
    conditionSummary: classified.summary,
    derivation: 'INFERRED',
    evidence: [
      evidenceForAstNode({
        context: world.context,
        path: frame.file,
        node: expression,
        label: `Conditional branch on \`${condition}\``,
        confidence: 'MEDIUM',
      }),
    ],
  });

  return walkChild(
    world,
    { ...frame, stateIds: [...frame.stateIds, state.id] },
    expression.getRight(),
    0,
  );
}

/**
 * JSX a call site passed down as a prop, drawn where it was received.
 *
 * The nodes are walked against the file and scope they were *written* in, not
 * the component that rendered them. Their evidence has to point at the call
 * site, because that is where a reader will look for the element they can see.
 */
function walkBoundJsx(
  world: WalkWorld,
  frame: Frame,
  bound: Extract<StaticValue, { kind: 'JSX' }>,
): StaticPageNode[] {
  const outer: Frame = {
    ...frame,
    file: bound.file,
    props: bound.scope,
    idPath: `${frame.idPath}~slot`,
  };
  return bound.nodes.flatMap((node, index) => walkChild(world, outer, node, index));
}

/**
 * `{items.map(item => <Row/>)}`.
 *
 * Two different answers, and which one applies is decided by the source rather
 * than by taste. A collection the file declares in full is drawn in full: the
 * three tabs in a `const tabs = [...]` are as proven as three `<li>` elements
 * written out, and drawing one row labelled "repeated" would hide content the
 * source spells out.
 *
 * A collection that only the running application has gets exactly one row,
 * labelled with the expression that repeats it. Emitting three because three
 * looks right would be inventing customer data, and a builder cannot tell an
 * invented row from a real one.
 */
function walkRepetition(world: WalkWorld, frame: Frame, call: Node): StaticPageNode[] | undefined {
  if (!Node.isCallExpression(call)) return undefined;
  const callee = call.getExpression();
  const isMap =
    (Node.isPropertyAccessExpression(callee) && callee.getName() === 'map') ||
    (Node.isElementAccessExpression(callee) && /map/.test(callee.getText()));
  if (!isMap) return undefined;

  const template = outermostJsx(call);
  if (template.roots.length === 0) return undefined;

  const source = Node.isPropertyAccessExpression(callee) ? callee.getExpression().getText() : 'the collection';
  const repeated = expressionText(call);

  const expanded = expandStaticRepetition(world, frame, call, callee, template.roots);
  if (expanded) return expanded;

  return template.roots.flatMap((root, index) =>
    walkChild(world, frame, root, index).map((node) => ({
      ...node,
      label: node.label ?? `Repeated for each item in ${source}`,
      properties: { ...(node.properties ?? {}), repeatedFrom: repeated },
      limitationCodes: [...new Set([...node.limitationCodes, PAGE_LIMITATIONS.DYNAMIC_TEXT_CONTENT])].sort(),
    })),
  );
}

/** The item parameter of a `map` callback, when it is a plain name. */
function mapItemBinding(call: Node): { readonly name: string; readonly indexName?: string } | undefined {
  if (!Node.isCallExpression(call)) return undefined;
  const callback = call.getArguments()[0];
  if (!callback) return undefined;
  if (!Node.isArrowFunction(callback) && !Node.isFunctionExpression(callback)) return undefined;

  const parameters = callback.getParameters();
  const first = parameters[0]?.getNameNode();
  if (!first || !Node.isIdentifier(first)) return undefined;

  const second = parameters[1]?.getNameNode();
  return {
    name: first.getText(),
    indexName: second && Node.isIdentifier(second) ? second.getText() : undefined,
  };
}

/**
 * One drawn row per declared entry, when the collection is declared.
 *
 * Bounded by `MAX_STATIC_REPETITION`, and the bound is reported rather than
 * silent: a list cut off at two dozen entries with nothing saying so is a page
 * that quietly disagrees with the application.
 */
function expandStaticRepetition(
  world: WalkWorld,
  frame: Frame,
  call: Node,
  callee: Node,
  roots: readonly Node[],
): StaticPageNode[] | undefined {
  if (!Node.isPropertyAccessExpression(callee)) return undefined;

  const collection = evaluate(callee.getExpression(), scopeFor(world, frame));
  if (collection?.kind !== 'ARRAY' || collection.items.length === 0) return undefined;

  const binding = mapItemBinding(call);
  if (!binding) return undefined;

  const items = collection.items.slice(0, MAX_STATIC_REPETITION);
  if (items.length < collection.items.length) {
    world.limitations.add(PAGE_LIMITATIONS.STATIC_REPETITION_TRUNCATED);
  }

  return items.flatMap((item, itemIndex) => {
    const props = new Map(frame.props);
    props.set(binding.name, item);
    if (binding.indexName) props.set(binding.indexName, literalValue(String(itemIndex)));

    const itemFrame: Frame = {
      ...frame,
      idPath: `${frame.idPath}[${itemIndex}]`,
      props,
    };

    return roots.flatMap((root, index) => walkChild(world, itemFrame, root, index));
  });
}

/* ------------------------------------------------------------------ elements */

function attributesOf(element: Node): JsxAttributeLike[] {
  if (Node.isJsxSelfClosingElement(element)) return element.getAttributes();
  if (Node.isJsxElement(element)) return element.getOpeningElement().getAttributes();
  return [];
}

function tagNameOf(element: Node): string {
  if (Node.isJsxSelfClosingElement(element)) return element.getTagNameNode().getText();
  if (Node.isJsxElement(element)) return element.getOpeningElement().getTagNameNode().getText();
  return '';
}

function jsxChildrenOf(element: Node): Node[] {
  return Node.isJsxElement(element) ? element.getJsxChildren() : [];
}

function literalAttribute(
  attributes: readonly JsxAttributeLike[],
  name: string,
  scope: StaticScope = EMPTY_SCOPE,
): string | undefined {
  for (const attribute of attributes) {
    if (!Node.isJsxAttribute(attribute)) continue;
    if (attribute.getNameNode().getText() !== name) continue;
    const initializer = attribute.getInitializer();
    if (!initializer) return undefined;
    if (Node.isStringLiteral(initializer)) return initializer.getLiteralValue();
    if (Node.isJsxExpression(initializer)) {
      const expression = initializer.getExpression();
      if (!expression) return undefined;
      const value = evaluate(expression, scope);
      return value?.kind === 'LITERAL' ? value.value : literalOf(expression);
    }
  }
  return undefined;
}

/**
 * What one JSX attribute binds, as a static value.
 *
 * A JSX element passed as a prop (`icon={<Star />}`) is carried as JSX rather
 * than described, so the component that receives it draws the real element.
 * Anything the scope cannot fold becomes a `DYNAMIC` carrying the expression
 * as written, which is what lets the receiving component show a placeholder
 * naming the caller's expression instead of its own parameter name.
 */
function attributeValue(
  frame: Frame,
  scope: StaticScope,
  attribute: JsxAttributeLike,
): StaticValue | undefined {
  if (!Node.isJsxAttribute(attribute)) return undefined;

  const initializer = attribute.getInitializer();
  if (!initializer) return literalValue('true', true);
  if (Node.isStringLiteral(initializer)) return literalValue(initializer.getLiteralValue(), true);
  if (!Node.isJsxExpression(initializer)) return undefined;

  const expression = initializer.getExpression();
  if (!expression) return undefined;

  if (
    Node.isJsxElement(expression) ||
    Node.isJsxSelfClosingElement(expression) ||
    Node.isJsxFragment(expression)
  ) {
    return { kind: 'JSX', file: frame.file, nodes: [expression], scope };
  }

  const folded = evaluate(expression, scope);
  if (folded) return folded;

  return { kind: 'DYNAMIC', description: describeExpression(expression) };
}

/**
 * The scope a component body sees, built from its call site.
 *
 * Both parameter shapes are bound: a destructured `{ title, children }` reads
 * each name directly, and a single `props` parameter reads them through an
 * object. Binding both means the extractor's fidelity does not depend on which
 * style a repository happens to prefer.
 */
function propScopeFor(
  frame: Frame,
  scope: StaticScope,
  element: Node,
  declaration: Node,
): StaticScope {
  const bound = new Map<string, StaticValue>();

  for (const attribute of attributesOf(element)) {
    if (!Node.isJsxAttribute(attribute)) continue;
    const value = attributeValue(frame, scope, attribute);
    if (value) bound.set(attribute.getNameNode().getText(), value);
  }

  const jsxChildren = jsxChildrenOf(element).filter(
    (child) => !Node.isJsxText(child) || normalizeJsxText(child.getText()) !== '',
  );
  if (jsxChildren.length > 0) {
    bound.set('children', { kind: 'JSX', file: frame.file, nodes: jsxChildren, scope });
  }

  // `function Button({ variant = 'default', size = 'md' })`: a prop the call
  // site did not pass takes the default the declaration spells out.
  for (const [name, value] of parameterDefaults(declaration)) {
    if (!bound.has(name)) bound.set(name, value);
  }

  // `{ as: Heading = 'h2' }` binds the local name `Heading` to the `as` prop.
  for (const [propName, localName, fallback] of renamedParameters(declaration)) {
    const value = bound.get(propName) ?? fallback;
    if (value && !bound.has(localName)) bound.set(localName, value);
  }

  const parameterName = singleParameterName(declaration);
  if (parameterName) {
    return new Map([[parameterName, { kind: 'OBJECT', entries: bound } as StaticValue]]);
  }

  return bound;
}

/** The literal defaults of a component's destructured first parameter. */
function parameterDefaults(declaration: Node): Map<string, StaticValue> {
  const defaults = new Map<string, StaticValue>();
  const holder = functionOf(declaration);
  const pattern = holder?.getParameters()[0]?.getNameNode();
  if (!pattern || !Node.isObjectBindingPattern(pattern)) return defaults;

  for (const element of pattern.getElements()) {
    const initializer = element.getInitializer();
    const name = element.getNameNode();
    if (!initializer || !Node.isIdentifier(name)) continue;
    const value = evaluate(initializer, EMPTY_SCOPE);
    // Keyed by the prop's own name, so a call site that passes it wins.
    const propName = element.getPropertyNameNode()?.getText() ?? name.getText();
    if (value && value.kind !== 'DYNAMIC') defaults.set(propName, value);
  }
  return defaults;
}

/** `[propName, localName, default]` for every renamed destructured prop. */
function renamedParameters(declaration: Node): [string, string, StaticValue | undefined][] {
  const out: [string, string, StaticValue | undefined][] = [];
  const pattern = functionOf(declaration)?.getParameters()[0]?.getNameNode();
  if (!pattern || !Node.isObjectBindingPattern(pattern)) return out;
  for (const element of pattern.getElements()) {
    const propName = element.getPropertyNameNode()?.getText();
    const local = element.getNameNode();
    if (!propName || !Node.isIdentifier(local) || propName === local.getText()) continue;
    const initializer = element.getInitializer();
    const fallback = initializer ? evaluate(initializer, EMPTY_SCOPE) : undefined;
    out.push([propName, local.getText(), fallback && fallback.kind !== 'DYNAMIC' ? fallback : undefined]);
  }
  return out;
}

/**
 * The function a component declaration holds, through `forwardRef(...)` and
 * `memo(...)` wrappers.
 */
function functionOf(
  declaration: Node,
): FunctionDeclaration | ArrowFunction | FunctionExpression | undefined {
  let holder: Node | undefined = Node.isVariableDeclaration(declaration)
    ? declaration.getInitializer()
    : declaration;
  for (let hops = 0; holder && hops < 3 && Node.isCallExpression(holder); hops += 1) {
    holder = holder.getArguments()[0];
  }
  if (
    holder &&
    (Node.isFunctionDeclaration(holder) || Node.isArrowFunction(holder) || Node.isFunctionExpression(holder))
  ) {
    return holder;
  }
  return undefined;
}

/** The name of a component's sole parameter when it is not destructured. */
function singleParameterName(declaration: Node): string | undefined {
  const holder = functionOf(declaration);
  if (!holder) return undefined;

  const name = holder.getParameters()[0]?.getNameNode();
  return name && Node.isIdentifier(name) ? name.getText() : undefined;
}

function expressionAttribute(
  attributes: readonly JsxAttributeLike[],
  predicate: (name: string) => boolean,
): { name: string; text: string } | undefined {
  for (const attribute of attributes) {
    if (!Node.isJsxAttribute(attribute)) continue;
    const name = attribute.getNameNode().getText();
    if (!predicate(name)) continue;
    const initializer = attribute.getInitializer();
    if (!initializer) continue;
    if (Node.isJsxExpression(initializer)) {
      const expression = initializer.getExpression();
      if (expression) return { name, text: expressionText(expression) };
    }
  }
  return undefined;
}

function walkElement(world: WalkWorld, frame: Frame, element: Node): StaticPageNode[] {
  const tag = tagNameOf(element);
  if (tag === '') return [];

  const isHtmlElement = /^[a-z]/.test(tag) && !tag.includes('.');

  if (isHtmlElement) return htmlElement(world, frame, element, tag, tag);

  return walkComponent(world, frame, element, tag);
}

function htmlElement(
  world: WalkWorld,
  frame: Frame,
  element: Node,
  tag: string,
  sourceName: string,
): StaticPageNode[] {
  if (NON_VISUAL_ELEMENTS.has(tag)) {
    world.limitations.add(PAGE_LIMITATIONS.NON_VISUAL_ELEMENT_SKIPPED);
    return [];
  }

  const mapped = kindForElement(tag);
  return [
    drawnElement(world, frame, element, {
      kind: mapped ?? 'REGION',
      sourceName,
      derivation: sourceName === tag ? 'PROVEN' : 'RESOLVED',
      // A recognised element gets no label. The kind already says what it
      // is, and captioning every `<form>` and `<li>` "HTML element" puts a
      // row of identical technical noise down the middle of the reader's
      // own page. An element outside the mapping keeps its tag, because
      // there the name is the only thing saying what was drawn.
      label: mapped ? undefined : `\`<${tag}>\`, drawn as a plain region`,
      extraLimitations: mapped ? [] : [PAGE_LIMITATIONS.UNMAPPED_HTML_ELEMENT],
    }),
  ];
}

/**
 * A capitalised or dotted tag, resolved statically and then read through the
 * component-semantics registry.
 *
 * Structural wrappers — fragments, context providers, library roots — draw
 * nothing: their children are drawn in their place, carrying the wrapper as
 * provenance for X-ray. Known library parts become the control they are. Only
 * what neither the snapshot nor the registry can speak for is a bounded box.
 */
function walkComponent(world: WalkWorld, frame: Frame, element: Node, tag: string): StaticPageNode[] {
  const resolution = world.cache.tagOf(frame.file, tag);

  switch (resolution.kind) {
    case 'UNKNOWN_NAME': {
      // `const Heading = level` inside the component: an element chosen by a
      // local variable whose value the scope settles is that element.
      // A tag bound as a prop (`as: Heading = 'h2'`) is the element it names.
      const bound = scopeFor(world, frame).get(tag);
      if (bound?.kind === 'LITERAL' && /^[a-z][a-z0-9]*$/.test(bound.value)) {
        return htmlElement(world, frame, element, bound.value, tag);
      }
      const local = localElementTag(world, frame, element, tag);
      if (local?.element) return htmlElement(world, frame, element, local.element, tag);
      if (local?.kind) {
        // The type admits several tags of one kind (`'h4' | 'h5'`): the kind
        // is established, the exact tag is not.
        return [
          drawnElement(world, frame, element, {
            kind: local.kind,
            sourceName: tag,
            derivation: 'RESOLVED',
            extraLimitations: [PAGE_LIMITATIONS.DYNAMIC_ELEMENT_TAG],
          }),
        ];
      }
      return [
        drawnElement(world, frame, element, {
          kind: 'UNKNOWN',
          sourceName: tag,
          derivation: 'UNKNOWN',
          label: `Unresolved element \`${tag}\``,
          unknownReason: `\`${tag}\` is not a name this file declares or imports, so what it renders depends on a value only the running application has.`,
          extraLimitations: [PAGE_LIMITATIONS.DYNAMIC_ELEMENT_TAG],
        }),
      ];
    }

    case 'UNRESOLVED_IMPORT':
      return [
        drawnElement(world, frame, element, {
          kind: 'COMPONENT',
          sourceName: tag,
          derivation: 'BROKEN',
          label: `\`${tag}\``,
          unknownReason: `\`${tag}\` is imported from \`${resolution.specifier}\`, which matched no file in this snapshot.`,
          extraLimitations: [PAGE_LIMITATIONS.COMPONENT_NOT_RESOLVED],
        }),
      ];

    case 'CONTEXT_PROVIDER':
      return transparentWrapper(world, frame, element, tag, {
        role: 'CONTEXT_PROVIDER',
        confidence: resolution.proven ? 'PROVEN_TRANSPARENT' : 'INFERRED_TRANSPARENT',
      });

    case 'ELEMENT_ALIAS':
      return htmlElement(world, frame, element, resolution.element, tag);

    case 'COMPONENT': {
      // A component whose every branch only passes `children` through — an
      // auth or feature-flag wrapper that picks a provider — draws nothing of
      // its own. Walking its branches would put the whole page under one
      // conditional state; drawing through it keeps the page in every state.
      const declared = world.cache.componentOf(resolution.file, resolution.exportName);
      const passThrough = declared ? passThroughConfidence(declared.body) : undefined;
      if (passThrough) {
        return transparentWrapper(world, frame, element, tag, { role: 'SLOT', confidence: passThrough });
      }
      return [
        inlineComponent(world, frame, element, tag, {
          kind: 'SNAPSHOT',
          file: resolution.file,
          exportName: resolution.exportName,
        }),
      ];
    }

    case 'OPAQUE_DECLARATION':
      return [
        drawnElement(world, frame, element, {
          kind: 'COMPONENT',
          sourceName: tag,
          derivation: 'INFERRED',
          label: `\`${tag}\``,
          unknownReason: `\`${tag}\` is declared in \`${resolution.file}\` as a value this analysis does not open — a wrapped or generated component rather than one that returns JSX directly.`,
          extraLimitations: [PAGE_LIMITATIONS.COMPONENT_NOT_RESOLVED],
        }),
      ];

    case 'MEMBER_UNRESOLVED':
      return [
        drawnElement(world, frame, element, {
          kind: 'COMPONENT',
          sourceName: tag,
          derivation: 'INFERRED',
          label: `\`${tag}\``,
          unknownReason: `\`${tag}\` is reached through a member the source does not settle statically, so which component it is was not established.`,
          extraLimitations: [PAGE_LIMITATIONS.COMPONENT_NOT_RESOLVED],
        }),
      ];

    case 'PACKAGE':
      return packageComponent(world, frame, element, tag, resolution);
  }
}

function packageComponent(
  world: WalkWorld,
  frame: Frame,
  element: Node,
  tag: string,
  ref: Extract<TagResolution, { kind: 'PACKAGE' }>,
): StaticPageNode[] {
  const leaf = ref.path[ref.path.length - 1];

  // `motion.div`, `animated.section`: a library's wrapper around a plain
  // element draws that element.
  if (leaf && /^[a-z][a-z0-9]*$/.test(leaf) && ref.path.length > 1 && kindForElement(leaf)) {
    return htmlElement(world, frame, element, leaf, tag);
  }

  const semantic = semanticFor(ref);

  if (semantic?.visualKind === 'TRANSPARENT') {
    return transparentWrapper(world, frame, element, tag, semantic);
  }

  if (semantic) {
    const attributes = attributesOf(element);
    const asChild = (semantic.transparentWhen ?? []).some((name) => attributeIsTrue(frame, scopeFor(world, frame), attributes, name));
    if (asChild) {
      return transparentWrapper(world, frame, element, tag, {
        role: 'SLOT',
        confidence: 'KNOWN_LIBRARY_TRANSPARENT',
      });
    }

    return [
      drawnElement(world, frame, element, {
        kind: semantic.childrenPolicy === 'OPAQUE' ? 'COMPONENT' : semantic.visualKind,
        sourceName: tag,
        derivation: 'RESOLVED',
        label: labelledKinds.has(semantic.visualKind) ? semantic.label : undefined,
      }),
    ];
  }

  // Legacy table, kept for anything the registry does not yet name.
  const adapted = ref.path.length === 1 ? kindForPackageComponent(ref.specifier, ref.path[0] ?? '') : undefined;
  if (adapted) {
    return [
      drawnElement(world, frame, element, {
        kind: adapted,
        sourceName: tag,
        derivation: 'RESOLVED',
      }),
    ];
  }

  return [
    drawnElement(world, frame, element, {
      kind: 'COMPONENT',
      sourceName: tag,
      derivation: 'RESOLVED',
      label: `\`${tag}\` from \`${ref.specifier}\``,
      unknownReason: `\`${tag}\` comes from the package \`${ref.specifier}\`, which is outside the analysed repository, so its internals cannot be reconstructed from source.`,
      extraLimitations: [PAGE_LIMITATIONS.PACKAGE_COMPONENT_OPAQUE],
    }),
  ];
}

/** Kinds whose caption reads as part of the page ("Menu", "Dialog"). */
const labelledKinds: ReadonlySet<string> = new Set(['DIALOG', 'LIST', 'FORM', 'FIELD', 'TABLE']);

function attributeIsTrue(
  frame: Frame,
  scope: StaticScope,
  attributes: readonly JsxAttributeLike[],
  name: string,
): boolean {
  const attribute = attributes.find(
    (candidate) => Node.isJsxAttribute(candidate) && candidate.getNameNode().getText() === name,
  );
  if (!attribute) return false;
  const value = attributeValue(frame, scope, attribute);
  return value?.kind === 'LITERAL' && value.value === 'true';
}

/**
 * The plain element a function-local variable names, when the scope settles it.
 *
 * Only a `const` declared in a function enclosing the element, and only a
 * value that is a lowercase tag name — `'h2'`, a prop defaulting to `'h3'`.
 */
function localElementTag(
  world: WalkWorld,
  frame: Frame,
  element: Node,
  tag: string,
): { element?: string; kind?: StaticPageNodeKind } | undefined {
  if (tag.includes('.')) return undefined;
  for (const ancestor of element.getAncestors()) {
    if (!Node.isFunctionDeclaration(ancestor) && !Node.isArrowFunction(ancestor) && !Node.isFunctionExpression(ancestor)) {
      continue;
    }
    const declaration = ancestor
      .getDescendantsOfKind(SyntaxKind.VariableDeclaration)
      .find((candidate) => candidate.getName() === tag);
    const initializer = declaration?.getInitializer();
    if (!initializer) continue;

    const value = evaluate(initializer, scopeFor(world, frame));
    if (value?.kind === 'LITERAL' && /^[a-z][a-z0-9]*$/.test(value.value)) return { element: value.value };

    // Not settled by value: the candidates the source spells out instead —
    // the arms of a ternary, or the prop's declared union type. Candidates
    // that all name elements of one kind settle the kind.
    const typeText = parameterTypeOf(ancestor, initializer.getText());
    const fromType =
      typeText && /^\s*(['"][a-z0-9]+['"]\s*\|?\s*)+$/.test(typeText)
        ? [...typeText.matchAll(/['"]([a-z][a-z0-9]*)['"]/g)].map((match) => match[1] as string)
        : [];
    const tags = literalArms(initializer) ?? fromType;
    if (tags.length > 0) {
      const kinds = new Set(tags.map((candidate) => kindForElement(candidate)));
      const [only] = [...kinds];
      if (kinds.size === 1 && only) return { kind: only };
    }
    return undefined;
  }
  return undefined;
}

/** `a ? 'h3' : 'h4'`, nested: every literal the expression can be, or undefined. */
function literalArms(node: Node): string[] | undefined {
  if (Node.isParenthesizedExpression(node)) return literalArms(node.getExpression());
  if (Node.isStringLiteral(node) || Node.isNoSubstitutionTemplateLiteral(node)) {
    const value = node.getLiteralValue();
    return /^[a-z][a-z0-9]*$/.test(value) ? [value] : undefined;
  }
  if (Node.isConditionalExpression(node)) {
    const whenTrue = literalArms(node.getWhenTrue());
    const whenFalse = literalArms(node.getWhenFalse());
    return whenTrue && whenFalse ? [...whenTrue, ...whenFalse] : undefined;
  }
  return undefined;
}

/** The type written for a destructured prop in a component's first parameter. */
function parameterTypeOf(fn: Node, propName: string): string | undefined {
  if (!Node.isFunctionDeclaration(fn) && !Node.isArrowFunction(fn) && !Node.isFunctionExpression(fn)) return undefined;
  const typeNode = fn.getParameters()[0]?.getTypeNode();
  if (!typeNode || !Node.isTypeLiteral(typeNode)) return undefined;
  const member = typeNode.getProperty(propName);
  return member?.getTypeNode()?.getText();
}

/**
 * Whether every branch of a component renders only its `children`, possibly
 * inside fragments or providers. Undefined when any branch draws anything.
 */
function passThroughConfidence(declaration: Node): StaticWrapperRef['confidence'] | undefined {
  const { branches, truncated } = returningBranches(declaration, MAX_COMPONENT_BRANCHES);
  if (truncated || branches.length < 2) return undefined;

  let confidence: StaticWrapperRef['confidence'] = 'PROVEN_TRANSPARENT';
  const isChildren = (node: Node): boolean => {
    const text = node.getText().trim();
    return text === 'children' || text === 'props.children';
  };
  const passes = (node: Node): boolean => {
    if (Node.isParenthesizedExpression(node)) return passes(node.getExpression());
    if (isChildren(node)) return true;
    if (Node.isJsxExpression(node)) {
      const expression = node.getExpression();
      return expression !== undefined && isChildren(expression);
    }
    if (Node.isJsxFragment(node) || Node.isJsxElement(node)) {
      if (Node.isJsxElement(node)) {
        const tag = node.getOpeningElement().getTagNameNode().getText();
        const fragment = /^(React\.)?Fragment$/.test(tag);
        if (!fragment && !/Provider$/.test(tag)) return false;
        if (!fragment && confidence === 'PROVEN_TRANSPARENT') confidence = 'KNOWN_LIBRARY_TRANSPARENT';
      }
      const children = node
        .getJsxChildren()
        .filter((child) => !Node.isJsxText(child) || normalizeJsxText(child.getText()) !== '');
      return children.length === 1 && passes(children[0] as Node);
    }
    return false;
  };

  return branches.every((branch) => passes(branch.root)) ? confidence : undefined;
}

/**
 * A wrapper that draws nothing: its children are drawn in its place.
 *
 * Every node it yields carries the wrapper as provenance, so X-ray can still
 * say "inside `LocaleContext.Provider`, proven transparent" while Page View
 * shows the page. A `Suspense` fallback becomes a loading state rather than
 * being dropped.
 */
function transparentWrapper(
  world: WalkWorld,
  frame: Frame,
  element: Node,
  tag: string,
  semantic: { readonly role: StaticWrapperRole; readonly confidence: StaticWrapperRef['confidence'] },
): StaticPageNode[] {
  const evidence = evidenceForAstNode({
    context: world.context,
    path: frame.file,
    node: element,
    label: `\`${tag}\` wraps this content and draws nothing of its own`,
  });
  const wrapper: StaticWrapperRef = { role: semantic.role, name: tag, confidence: semantic.confidence, evidence };

  const scope = scopeFor(world, frame);
  const attributes = attributesOf(element);
  const drawnChildren = walkChildren(world, frame, jsxChildrenOf(element));

  // `<Slot>{children}</Slot>` and `<Trigger asChild>` pass their props to the
  // child; a child wrapped this way keeps its own kind.
  const fallback =
    semantic.role === 'SUSPENSE'
      ? attributes.find(
          (attribute) => Node.isJsxAttribute(attribute) && attribute.getNameNode().getText() === 'fallback',
        )
      : undefined;
  const fallbackValue = fallback ? attributeValue(frame, scope, fallback) : undefined;

  const loading: StaticPageNode[] = [];
  if (fallbackValue?.kind === 'JSX') {
    const state = newState(world, {
      idPath: `${frame.file}#${frame.idPath}#suspense`,
      kind: 'LOADING',
      label: labelForStateKind('LOADING'),
      conditionSummary: 'Shown while the content inside this Suspense boundary is still loading.',
      derivation: 'PROVEN',
      evidence: [evidence],
    });
    const fallbackFrame: Frame = { ...frame, idPath: `${frame.idPath}~fallback`, stateIds: [...frame.stateIds, state.id] };
    loading.push(...walkBoundJsx(world, fallbackFrame, fallbackValue));
  }

  return [...drawnChildren, ...loading].map((node) => ({
    ...node,
    wrappers: [wrapper, ...(node.wrappers ?? [])],
  }));
}

/**
 * A component declared in the snapshot, inlined into the page.
 *
 * Inlining is what makes Page View look like the application rather than like
 * a list of component names. The bounds below are what keep it a bounded
 * analysis job: a cycle stops, and so does a chain deeper than the limit, each
 * leaving a labelled box saying so rather than an unexplained absence.
 */
function inlineComponent(
  world: WalkWorld,
  frame: Frame,
  element: Node,
  tag: string,
  binding: Extract<NameBinding, { kind: 'LOCAL' | 'SNAPSHOT' }>,
): StaticPageNode {
  const key = `${binding.file}::${binding.exportName}`;

  if (frame.componentStack.has(key)) {
    return drawnElement(world, frame, element, {
      kind: 'COMPONENT',
      sourceName: tag,
      derivation: 'RESOLVED',
      label: `\`${tag}\``,
      unknownReason: `\`${tag}\` renders itself, directly or through another component, so the page is drawn down to this point and no further.`,
      extraLimitations: [PAGE_LIMITATIONS.COMPONENT_RECURSION_STOPPED],
    });
  }

  if (frame.depth >= MAX_COMPONENT_DEPTH) {
    return drawnElement(world, frame, element, {
      kind: 'COMPONENT',
      sourceName: tag,
      derivation: 'RESOLVED',
      label: `\`${tag}\``,
      unknownReason: `The component chain reached ${MAX_COMPONENT_DEPTH} levels here, which is where this analysis stops so one page cannot consume the scan.`,
      extraLimitations: [PAGE_LIMITATIONS.COMPONENT_DEPTH_LIMIT_REACHED],
    });
  }

  const resolved = world.cache.componentOf(binding.file, binding.exportName);
  if (!resolved) {
    return drawnElement(world, frame, element, {
      kind: 'COMPONENT',
      sourceName: tag,
      derivation: 'INFERRED',
      label: `\`${tag}\``,
      unknownReason: `\`${tag}\` resolves to \`${binding.file}\`, but no declaration there returns JSX this analysis can read.`,
      extraLimitations: [PAGE_LIMITATIONS.COMPONENT_NOT_RESOLVED],
    });
  }

  const scope = scopeFor(world, frame);
  const innerFrame: Frame = {
    file: resolved.file,
    idPath: `${frame.idPath}~${tag}`,
    stateIds: frame.stateIds,
    depth: frame.depth + 1,
    nesting: frame.nesting,
    componentStack: new Set([...frame.componentStack, key]),
    props: propScopeFor(frame, scope, element, resolved.declaration),
  };

  const { children, multipleBranches } = componentChildren(world, innerFrame, resolved.body);

  return makeNode(world, frame, {
    kind: 'REGION',
    sourceName: tag,
    label: `\`${tag}\` from \`${resolved.file}\``,
    derivation: 'RESOLVED',
    styles: resolveStyles({
      snapshot: world.snapshot,
      stylesheets: world.stylesheets,
      context: world.context,
      file: frame.file,
      attributes: attributesOf(element),
      scope,
      variants: world.variants,
    }).styles,
    properties: resolveProperties(attributesOf(element), scope).properties,
    children,
    evidence: [
      evidenceForAstNode({
        context: world.context,
        path: frame.file,
        node: element,
        label: `\`${tag}\` rendered here`,
      }),
      evidenceForAstNode({
        context: world.context,
        path: resolved.file,
        node: resolved.declaration,
        label: `\`${resolved.name}\` declared here`,
        symbolName: resolved.name,
      }),
    ],
    limitationCodes: multipleBranches ? [PAGE_LIMITATIONS.MULTIPLE_RETURN_BRANCHES] : [],
  });
}

/* ------------------------------------------------------- the drawn-node core */

interface DrawnElementInput {
  readonly kind: StaticPageNodeKind;
  readonly sourceName: string;
  readonly derivation: KnowledgeDerivationState;
  readonly label?: string;
  readonly unknownReason?: string;
  readonly extraLimitations?: readonly string[];
}

/**
 * Builds one node from one JSX element: styles, properties, text, asset,
 * children and any action it binds.
 *
 * Children are walked before the node is built because an action's label comes
 * from the text inside it — a link is "Settings" to a builder, not
 * `href="/settings"`.
 */
function drawnElement(
  world: WalkWorld,
  frame: Frame,
  element: Node,
  input: DrawnElementInput,
): StaticPageNode {
  const attributes = attributesOf(element);
  const scope = scopeFor(world, frame);
  const styles = resolveStyles({
    snapshot: world.snapshot,
    stylesheets: world.stylesheets,
    context: world.context,
    file: frame.file,
    attributes,
    scope,
    variants: world.variants,
  });
  const properties = resolveProperties(attributes, scope);

  const rawChildren = jsxChildrenOf(element);
  const text = ownText(world, frame, scope, rawChildren);
  const children = text ? [] : walkChildren(world, frame, rawChildren);

  const asset = assetFor(input.kind, attributes, scope);
  const action = actionFor(world, frame, element, {
    kind: input.kind,
    attributes,
    text,
    children,
    scope,
  });

  const node = makeNode(world, frame, {
    kind: input.kind,
    sourceName: input.sourceName,
    label: input.label,
    text,
    asset,
    styles: styles.styles,
    properties: properties.properties,
    actionIds: action ? [action.id] : [],
    children,
    derivation: input.derivation,
    evidence: [
      evidenceForAstNode({
        context: world.context,
        path: frame.file,
        node: element,
        label: `\`${input.sourceName}\` in the source`,
        confidence: input.derivation === 'UNKNOWN' ? 'LOW' : 'HIGH',
      }),
    ],
    limitationCodes: [
      ...styles.limitationCodes,
      ...properties.limitationCodes,
      ...(input.extraLimitations ?? []),
    ],
    unknownReason: input.unknownReason,
  });

  if (action) world.actions.push({ ...action, id: action.id });
  return node;
}

/**
 * The text an element carries itself, rather than through child nodes.
 *
 * Only when *every* child is text or a foldable expression. The moment one
 * part is dynamic and another is literal, the element keeps its children
 * instead: merging "3" and "projects found" into one string would present a
 * number this analysis does not have as part of a sentence it does.
 */
function ownText(
  world: WalkWorld,
  frame: Frame,
  scope: StaticScope,
  rawChildren: readonly Node[],
): StaticTextContent | undefined {
  if (rawChildren.length === 0) return undefined;

  let combined = '';
  let proven = true;
  let sawContent = false;
  let dynamic: string | undefined;
  let parts = 0;

  for (const child of rawChildren) {
    if (Node.isJsxText(child)) {
      // Collapsed but not trimmed, then trimmed once at the end. Trimming
      // each run first loses the space in `Hello {name}`, which reads
      // "HelloWorld" — a string the source does not contain.
      const raw = child.getText();
      const collapsed = raw.replace(/\s+/g, ' ');

      if (collapsed.trim() === '') {
        // JSX drops whitespace that spans a line break, so indentation
        // between two expressions contributes nothing and a deliberate space
        // on one line contributes one.
        if (!/[\r\n]/.test(raw) && combined !== '') combined += ' ';
        continue;
      }

      combined += collapsed;
      sawContent = true;
      parts += 1;
      continue;
    }

    if (!Node.isJsxExpression(child)) return undefined;
    const expression = child.getExpression();
    if (!expression) continue;

    const value = evaluate(expression, scope);
    if (value?.kind === 'LITERAL') {
      combined += value.value;
      proven = proven && value.proven;
      sawContent = true;
      parts += 1;
      continue;
    }
    if (value?.kind === 'DYNAMIC') {
      dynamic = value.description;
      parts += 1;
      continue;
    }
    if (value !== undefined) return undefined;

    if (Node.isIdentifier(expression) && expression.getText() === 'children') return undefined;
    if (Node.isCallExpression(expression)) return undefined;
    if (Node.isConditionalExpression(expression)) return undefined;
    if (Node.isBinaryExpression(expression)) {
      const operator = expression.getOperatorToken().getText();
      if (operator === '&&' || operator === '||') return undefined;
    }

    dynamic = describeExpression(expression);
    parts += 1;
  }

  // One dynamic part on its own is the element's own placeholder. Mixed with
  // literals it is not: those stay separate nodes so each keeps its own
  // derivation and its own evidence.
  if (dynamic !== undefined) return parts === 1 ? describedText(dynamic) : undefined;
  if (!sawContent) return undefined;

  const text = combined.trim();
  if (text === '') return undefined;

  void world;
  void frame;
  return proven ? provenText(text) : resolvedText(text);
}

function assetFor(
  kind: StaticPageNodeKind,
  attributes: readonly JsxAttributeLike[],
  scope: StaticScope,
): StaticAssetRef | undefined {
  if (kind !== 'IMAGE' && kind !== 'ICON') return undefined;
  const path = literalAttribute(attributes, 'src', scope) ?? literalAttribute(attributes, 'href', scope);
  if (path === undefined) return undefined;

  return {
    path,
    kind: kind === 'ICON' ? 'ICON' : 'IMAGE',
    alt: literalAttribute(attributes, 'alt', scope),
    derivation: 'PROVEN',
  };
}

function firstText(text: StaticTextContent | undefined, children: readonly StaticPageNode[]): string | undefined {
  if (text?.literal) return text.literal;
  for (const child of children) {
    const found = firstText(child.text, child.children);
    if (found) return found;
  }
  return undefined;
}

/**
 * The one thing a builder can do with this element, and where it goes.
 *
 * A destination is carried as `unresolvedTarget` rather than as a route
 * subject id, because resolving a URL to a canonical route is the route
 * hierarchy's identity to define and not this pipeline's to invent. The
 * interface shows an unresolved destination; it does not show a working link
 * that goes nowhere.
 */
function actionFor(
  world: WalkWorld,
  frame: Frame,
  element: Node,
  input: {
    readonly kind: StaticPageNodeKind;
    readonly attributes: readonly JsxAttributeLike[];
    readonly text?: StaticTextContent;
    readonly children: readonly StaticPageNode[];
    readonly scope: StaticScope;
  },
): StaticPageAction | undefined {
  const evidence = evidenceForAstNode({
    context: world.context,
    path: frame.file,
    node: element,
    label: 'Action binding in the source',
  });
  const label = firstText(input.text, input.children) ?? tagNameOf(element);
  const idFor = (kind: string, target: string): string =>
    `act_${stableHash(`${world.routeSubjectId}::${frame.file}#${frame.idPath}::${kind}::${target}`)}`;

  if (input.kind === 'LINK') {
    const href = literalAttribute(input.attributes, 'href', input.scope);
    if (href !== undefined) {
      const external = /^(?:[a-z]+:)?\/\//i.test(href) || /^(?:mailto|tel):/i.test(href);
      return {
        id: idFor(external ? 'EXTERNAL' : 'NAVIGATE', href),
        kind: external ? 'EXTERNAL' : 'NAVIGATE',
        label,
        event: 'navigation',
        unresolvedTarget: href,
        derivation: 'RESOLVED',
        evidence: [evidence],
        limitationCodes: [PAGE_LIMITATIONS.ROUTE_SUBJECT_RESOLUTION_NOT_AVAILABLE],
      };
    }
    const dynamic = expressionAttribute(input.attributes, (name) => name === 'href');
    return {
      id: idFor('UNKNOWN', dynamic?.text ?? 'href'),
      kind: 'UNKNOWN',
      label,
      event: 'navigation',
      unresolvedTarget: dynamic?.text,
      derivation: 'UNKNOWN',
      evidence: [evidence],
      limitationCodes: [PAGE_LIMITATIONS.NAVIGATION_TARGET_NOT_RESOLVED],
    };
  }

  if (input.kind === 'FORM') {
    const literal = literalAttribute(input.attributes, 'action', input.scope);
    if (literal !== undefined) {
      return {
        id: idFor('SUBMIT', literal),
        kind: 'SUBMIT',
        label,
        event: 'submit',
        unresolvedTarget: literal,
        derivation: 'RESOLVED',
        evidence: [evidence],
        limitationCodes: [PAGE_LIMITATIONS.ROUTE_SUBJECT_RESOLUTION_NOT_AVAILABLE],
      };
    }
    const dynamic = expressionAttribute(input.attributes, (name) => name === 'action');
    if (dynamic) {
      return {
        id: idFor('SERVER_ACTION', dynamic.text),
        kind: 'SERVER_ACTION',
        label,
        event: 'submit',
        unresolvedTarget: dynamic.text,
        derivation: 'INFERRED',
        evidence: [evidence],
        limitationCodes: [PAGE_LIMITATIONS.ROUTE_SUBJECT_RESOLUTION_NOT_AVAILABLE],
      };
    }
    return undefined;
  }

  const handler = expressionAttribute(input.attributes, (name) => /^on[A-Z]/.test(name));
  if (handler) {
    return {
      id: idFor('HANDLER', `${handler.name}:${handler.text}`),
      kind: 'HANDLER',
      label,
      // The attribute name, lowercased: `onClick` is a click, `onChange` a
      // change. A journey that says "the user clicks" where the source says
      // `onChange` is describing an interaction nobody has.
      event: handler.name.replace(/^on/, '').toLowerCase(),
      unresolvedTarget: handler.text,
      derivation: 'INFERRED',
      evidence: [evidence],
      limitationCodes: [],
    };
  }

  return undefined;
}
