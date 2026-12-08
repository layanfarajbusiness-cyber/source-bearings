/**
 * One route in, one `StaticPageModel` out.
 *
 * The model is inert data by construction. Nothing below imports, evaluates,
 * bundles or renders the analysed repository: the snapshot is parsed as text,
 * the tree is read, and the result is a structure with no field that can hold
 * a component, a handler, a constructor or a fragment of source to run.
 *
 * Degradation is local. A layout that will not parse costs its own chrome and
 * nothing else; a page that will not parse leaves a labelled unknown region
 * and a named limitation rather than an empty page that reads as "this route
 * has nothing on it".
 */
import { STATIC_PAGE_MODEL_VERSION } from '@procli/contracts';
import type {
  KnowledgeDerivationState,
  StaticPageAction,
  StaticPageModel,
  StaticPageNode,
  StaticPageState,
} from '@procli/contracts';

import { labelForStateKind, type StateKind } from './conditions';
import type { EvidenceContext } from './evidence';
import { evidenceForAstNode, evidenceForFile } from './evidence';
import {
  componentChildren,
  createWorld,
  makeNode,
  newState,
  rootFrame,
  routeSlotScope,
  type StateBuilder,
  type WalkWorld,
} from './jsx-walk';
import { resolveComponent } from './module-graph';
import { PAGE_LIMITATIONS } from './page-model.constants';
import type { PageModelRequest } from './page-model.types';
import { routeFileChain, type ConventionalRole, type RouteFileChain } from './route-files';
import { loadSnapshot, type Snapshot } from './source-project';

const CONVENTIONAL_STATE_KIND: Readonly<Record<ConventionalRole, StateKind>> = {
  LOADING: 'LOADING',
  ERROR: 'REQUEST_ERROR',
  NOT_FOUND: 'NOT_FOUND',
};

const CONVENTIONAL_SUMMARY: Readonly<Record<ConventionalRole, string>> = {
  LOADING:
    'Shown by the App Router while this route segment is still resolving, because the segment has a `loading` file.',
  ERROR:
    'Shown by the App Router when this route segment throws, because the segment has an `error` file.',
  NOT_FOUND:
    'Shown by the App Router when this route segment reports the thing being shown does not exist, because the segment has a `not-found` file.',
};

export function extractStaticPageModel(request: PageModelRequest): StaticPageModel {
  const snapshot = request.snapshot ?? loadSnapshot(request.files);
  const context: EvidenceContext = {
    snapshotId: request.snapshotId,
    commitSha: request.commitSha,
  };
  const world = createWorld({
    snapshot,
    context,
    routeSubjectId: request.routeSubjectId,
    cache: request.cache,
  });

  const chain = routeFileChain(snapshot, request.pageFile);

  if (!snapshot.contents.has(chain.page)) {
    return degraded(request, world, PAGE_LIMITATIONS.PAGE_FILE_NOT_IN_SNAPSHOT);
  }

  newState(world, {
    idPath: `${chain.page}#default`,
    kind: 'DEFAULT',
    label: labelForStateKind('DEFAULT'),
    conditionSummary: 'Shown whenever no other proven branch applies.',
    derivation: 'PROVEN',
    evidence: [fileEvidenceFor(snapshot, context, chain.page, 'Route page file')],
  });

  const { roots, pageRoots } = composeRoute(world, snapshot, context, chain);

  const pageFailed = pageRoots.some((root) => root.kind === 'UNKNOWN');
  if (pageFailed) world.limitations.add(PAGE_LIMITATIONS.PAGE_FILE_DID_NOT_PARSE);

  // An empty variant list is a claim, so it is named. Without this a reader
  // resizing the canvas would be shown a layout that does not change and would
  // reasonably conclude the source says it should not — when in fact nothing
  // here established whether it does.
  const viewports = [...world.variants.viewports.values()].sort((left, right) =>
    (left.minWidth ?? 0) - (right.minWidth ?? 0) || left.id.localeCompare(right.id),
  );
  if (viewports.length === 0) {
    world.limitations.add(PAGE_LIMITATIONS.RESPONSIVE_VARIANTS_NOT_ESTABLISHED);
  }

  const themeVariants = [...world.variants.themes.values()].sort((left, right) =>
    left.id.localeCompare(right.id),
  );
  if (themeVariants.length === 0) {
    world.limitations.add(PAGE_LIMITATIONS.THEME_VARIANTS_NOT_ESTABLISHED);
  }

  return {
    version: STATIC_PAGE_MODEL_VERSION,
    routeSubjectId: request.routeSubjectId,
    snapshotId: request.snapshotId,
    derivation: pageFailed ? 'UNKNOWN' : modelDerivation(roots),
    roots,
    states: freezeStates(world.states),
    actions: dedupeActions(world.actions),
    viewports,
    themeVariants,
    limitations: [...world.limitations].sort(),
  };
}

const WRAPPER_LABEL = {
  LAYOUT: 'Layout applied to this route',
  TEMPLATE: 'Template applied to this route',
} as const;

/**
 * The route as the framework nests it: each layout and template receives the
 * rest of the route as its `children`, and the page sits at the innermost
 * slot with its `loading`, `error` and `not-found` alternatives beside it.
 *
 * Nesting is the claim. Emitting the files as sibling roots would draw the
 * root layout's header, then the section layout's sidebar, then the page, one
 * under the other — a page nobody has ever seen.
 *
 * A layer whose file could not be read, or that never renders `children`,
 * still passes the route inward: the rest of the page is appended to what was
 * drawn and the gap is named, rather than the page disappearing behind a
 * layout this analysis could not follow.
 */
function composeRoute(
  world: WalkWorld,
  snapshot: Snapshot,
  context: EvidenceContext,
  chain: RouteFileChain,
): { roots: StaticPageNode[]; pageRoots: StaticPageNode[] } {
  let pageRoots: StaticPageNode[] = [];

  const innermost = (stateIds: readonly string[]): StaticPageNode[] => {
    pageRoots = componentRoots(world, snapshot, context, chain.page, 'PAGE', 'The route page', stateIds);
    return [...pageRoots, ...conventionalRoots(world, snapshot, context, chain, stateIds)];
  };

  const layer = (index: number, stateIds: readonly string[]): StaticPageNode[] => {
    const wrapper = chain.wrappers[index];
    if (!wrapper) return innermost(stateIds);

    const slotId = `slot:${wrapper.file}`;
    let filled = false;
    world.routeSlots.set(slotId, (frame) => {
      // The rest of the route exists once. A layout that renders `children`
      // in two places (two exclusive branches, say) gets the route in the
      // first and nothing in the others, so no node or state is minted twice.
      if (filled) {
        world.limitations.add(PAGE_LIMITATIONS.ROUTE_SLOT_RENDERED_MORE_THAN_ONCE);
        return [];
      }
      filled = true;
      return layer(index + 1, frame.stateIds);
    });

    const drawn = componentRoots(
      world,
      snapshot,
      context,
      wrapper.file,
      'LAYOUT',
      WRAPPER_LABEL[wrapper.role],
      stateIds,
      slotId,
    );
    world.routeSlots.delete(slotId);
    if (filled) return drawn;

    const rest = layer(index + 1, stateIds);
    const [only] = drawn;
    if (drawn.length === 1 && only && only.kind === 'LAYOUT') {
      world.limitations.add(PAGE_LIMITATIONS.ROUTE_SLOT_NOT_RENDERED);
      const limitationCodes = [
        ...new Set([...only.limitationCodes, PAGE_LIMITATIONS.ROUTE_SLOT_NOT_RENDERED]),
      ].sort();
      return [{ ...only, children: [...only.children, ...rest], limitationCodes }];
    }
    return [...drawn, ...rest];
  };

  const roots = layer(0, []);
  return { roots, pageRoots };
}

/**
 * `loading`, `error` and `not-found`, drawn where the page is drawn.
 *
 * The framework swaps them in for the page inside the same layouts, so they
 * sit in the innermost slot beside the page, each scoped to its own state.
 */
function conventionalRoots(
  world: WalkWorld,
  snapshot: Snapshot,
  context: EvidenceContext,
  chain: RouteFileChain,
  stateIds: readonly string[],
): StaticPageNode[] {
  const roots: StaticPageNode[] = [];

  for (const conventional of chain.conventional) {
    const kind = CONVENTIONAL_STATE_KIND[conventional.role];
    const state = newState(world, {
      idPath: `${conventional.file}#${conventional.role}`,
      kind,
      label: labelForStateKind(kind),
      conditionSummary: CONVENTIONAL_SUMMARY[conventional.role],
      // A framework convention is a deterministic fact about the file's name
      // and position, which the accuracy contract calls proven.
      derivation: 'PROVEN',
      evidence: [fileEvidenceFor(snapshot, context, conventional.file, `Route ${conventional.role} file`)],
    });

    roots.push(
      ...componentRoots(
        world,
        snapshot,
        context,
        conventional.file,
        'REGION',
        `Shown in the ${labelForStateKind(kind).toLowerCase()} state`,
        [...stateIds, state.id],
      ),
    );
  }

  return roots;
}

function fileEvidenceFor(
  snapshot: Snapshot,
  context: EvidenceContext,
  path: string,
  label: string,
) {
  return evidenceForFile({
    context,
    path,
    label,
    lineCount: (snapshot.contents.get(path) ?? '').split(/\r?\n/).length,
  });
}

/**
 * One root for one route file.
 *
 * Returns an `UNKNOWN` root rather than nothing whenever the file will not
 * parse or has no default component. The route still exists in the
 * application; what is missing is this analysis's reading of it, and the
 * difference has to be visible on the page rather than inferred from a gap.
 */
function componentRoots(
  world: WalkWorld,
  snapshot: Snapshot,
  context: EvidenceContext,
  file: string,
  kind: 'LAYOUT' | 'PAGE' | 'REGION',
  label: string,
  stateIds: readonly string[] = [],
  /** For a layout or template: the slot its `children` fills. */
  slotId?: string,
): StaticPageNode[] {
  const frame = { ...rootFrame(file, 'root'), stateIds };
  const properties = { file };

  const unknownRoot = (reason: string, limitation: string): StaticPageNode =>
    makeNode(world, frame, {
      kind: 'UNKNOWN',
      sourceName: file.split('/').pop(),
      label,
      properties,
      derivation: 'UNKNOWN',
      evidence: [fileEvidenceFor(snapshot, context, file, label)],
      limitationCodes: [limitation],
      unknownReason: reason,
    });

  if (snapshot.hasSyntaxError(file)) {
    world.limitations.add(PAGE_LIMITATIONS.FILE_DID_NOT_PARSE);
    return [
      unknownRoot(
        `\`${file}\` could not be parsed as TypeScript or JSX, so nothing it renders can be established from source.`,
        PAGE_LIMITATIONS.FILE_DID_NOT_PARSE,
      ),
    ];
  }

  // TypeScript's own binder recurses per JSX level, so a pathologically
  // nested file can exhaust the stack inside the parser library before this
  // walk's own bounds apply. That costs this file's region, never the page.
  try {
    return readComponentRoot(world, snapshot, context, file, kind, label, frame, properties, unknownRoot, slotId);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    world.limitations.add(PAGE_LIMITATIONS.JSX_NESTING_LIMIT_REACHED);
    return [
      unknownRoot(
        `\`${file}\` is nested too deeply for this analysis to read, so what it renders is not established.`,
        PAGE_LIMITATIONS.JSX_NESTING_LIMIT_REACHED,
      ),
    ];
  }
}

function readComponentRoot(
  world: WalkWorld,
  snapshot: Snapshot,
  context: EvidenceContext,
  file: string,
  kind: 'LAYOUT' | 'PAGE' | 'REGION',
  label: string,
  frame: ReturnType<typeof rootFrame>,
  properties: { file: string },
  unknownRoot: (reason: string, limitation: string) => StaticPageNode,
  slotId: string | undefined,
): StaticPageNode[] {
  const resolved = resolveComponent(snapshot, file, 'default');
  if (!resolved) {
    world.limitations.add(PAGE_LIMITATIONS.NO_DEFAULT_EXPORT_COMPONENT);
    return [
      unknownRoot(
        `\`${file}\` has no default-exported component returning JSX, so the App Router convention does not say what it draws.`,
        PAGE_LIMITATIONS.NO_DEFAULT_EXPORT_COMPONENT,
      ),
    ];
  }

  const bodyFrame = slotId
    ? { ...frame, props: routeSlotScope(resolved.declaration, slotId) }
    : frame;
  const { children, multipleBranches } = componentChildren(world, bodyFrame, resolved.body);

  return [
    makeNode(world, frame, {
      kind,
      sourceName: resolved.name,
      label,
      properties,
      children,
      derivation: 'PROVEN',
      evidence: [
        evidenceForAstNode({
          context,
          path: file,
          node: resolved.declaration,
          label: `\`${resolved.name}\` declared here`,
          symbolName: resolved.name,
        }),
      ],
      limitationCodes: multipleBranches ? [PAGE_LIMITATIONS.MULTIPLE_RETURN_BRANCHES] : [],
    }),
  ];
}

/**
 * How well the page as a whole is established.
 *
 * A page carrying an unknown region is `RESOLVED` rather than `PROVEN`: the
 * structure was followed through imports and exports, and part of it is
 * admittedly not established. Calling that page proven would be the single
 * confidence score the accuracy contract rules out.
 */
function modelDerivation(roots: readonly StaticPageNode[]): KnowledgeDerivationState {
  let sawUnestablished = false;

  const visit = (node: StaticPageNode): void => {
    if (node.kind === 'UNKNOWN' || node.kind === 'COMPONENT') sawUnestablished = true;
    if (node.derivation === 'INFERRED' || node.derivation === 'BROKEN') sawUnestablished = true;
    node.children.forEach(visit);
  };
  roots.forEach(visit);

  if (roots.length === 0) return 'UNKNOWN';
  return sawUnestablished ? 'RESOLVED' : 'PROVEN';
}

function freezeStates(states: readonly StateBuilder[]): StaticPageState[] {
  return states.map((state) => ({
    id: state.id,
    kind: state.kind,
    label: state.label,
    condition: state.condition,
    conditionNegated: state.conditionNegated,
    conditionSummary: state.conditionSummary,
    nodeIds: [...state.nodeIds],
    derivation: state.derivation,
    evidence: [...state.evidence],
    limitationCodes: [...state.limitationCodes].sort(),
  }));
}

function dedupeActions(actions: readonly StaticPageAction[]): StaticPageAction[] {
  const byId = new Map<string, StaticPageAction>();
  for (const action of actions) if (!byId.has(action.id)) byId.set(action.id, action);
  return [...byId.values()];
}

function degraded(
  request: PageModelRequest,
  world: WalkWorld,
  limitation: string,
): StaticPageModel {
  world.limitations.add(limitation);

  return {
    version: STATIC_PAGE_MODEL_VERSION,
    routeSubjectId: request.routeSubjectId,
    snapshotId: request.snapshotId,
    derivation: 'UNKNOWN',
    roots: [],
    states: [],
    actions: [],
    viewports: [],
    themeVariants: [],
    limitations: [...world.limitations].sort(),
  };
}
