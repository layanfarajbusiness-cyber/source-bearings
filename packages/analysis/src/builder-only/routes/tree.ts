/**
 * The application's real routing structure, enumerated rather than built.
 *
 * Phase one grouped routes by application, family, layout and segment kind.
 * That sorts a flat list; it does not say what contains what. A reader looking
 * at `/projects/[projectId]` could not see that it sits beneath `/projects`,
 * could not see the `(marketing)` group that organises half the repository,
 * and could not tell a layout boundary from a label on a row.
 *
 * This walks the structure the framework actually declares: application, then
 * every source directory segment in order — route groups and parallel slots
 * included, marked as absent from the URL — with the routes themselves as
 * leaves under the directory that holds them.
 *
 * It is enumerated the same way the flat hierarchy was, and for the same
 * reason. Records are sorted once into tree order, which makes every branch a
 * contiguous span; the walk emits a row per visible node and a collapsed
 * branch costs one row plus a span scan rather than its subtree. A nested tree
 * object would be the obvious implementation and would put the 2,000-route
 * budget back on the table.
 */
import { compareTree, filterRoutes } from './catalogue';
import type {
  RouteRecord,
  RouteTreeRow,
  RouteTreeRowKind,
  RouteTreeView,
  RouteWindowRequest,
} from './types';

/** How many rows one view may ask for. Matches the flat catalogue's window. */
export const DEFAULT_TREE_WINDOW_LIMIT = 60;

/** Expansion token meaning "open everything" — what a search result needs. */
export const EXPAND_ALL = '*';

/**
 * The most branch ids one "expand a level" may add.
 *
 * Expansion travels in the URL, and a URL that grows with the repository stops
 * being shareable somewhere around the first few hundred branches. Capping the
 * operation keeps the address bounded; a reader who wants everything open has
 * `expand=all`, which is one token however large the tree.
 */
export const MAX_EXPANSION_IDS = 120;

const ROUTE_GROUP = /^\([^()]+\)$/;

function branchKindAt(key: string, level: number): RouteTreeRowKind {
  if (level === 0) return 'APPLICATION';
  if (ROUTE_GROUP.test(key)) return 'ROUTE_GROUP';
  if (key.startsWith('@')) return 'PARALLEL_SLOT';
  return 'SEGMENT';
}

function branchId(keys: readonly string[], level: number): string {
  return keys.slice(0, level + 1).join('/');
}

/** Every branch id on the way to one route, outermost first. */
export function ancestorBranchIds(route: RouteRecord): string[] {
  return route.branchKeys.map((_key, level) => branchId(route.branchKeys, level));
}

function routeRow(
  route: RouteRecord,
  depth: number,
  ancestorLabels: readonly string[],
  selected: boolean,
): RouteTreeRow {
  return {
    kind: 'ROUTE',
    id: route.subjectId,
    depth,
    label: route.humanName,
    ancestorLabels,
    inUrl: true,
    segmentKind: route.segmentKind,
    routeKind: route.kind,
    subjectId: route.subjectId,
    path: route.path,
    urlPath: route.urlPath,
    // A route is a leaf of this tree. Anything nested beneath its URL is a
    // sibling branch, so "no children" here is a fact about the tree shape
    // rather than a claim that nothing was analysed.
    childrenLoaded: true,
    derivation: route.derivation,
    authentication: route.authentication,
    reachability: route.reachability,
    limitationCodes: route.limitationCodes,
    unresolvedOutbound: route.unresolvedOutbound,
    selected,
    layoutIds: route.inheritedLayoutIds,
  };
}

/**
 * The expansion actually in force.
 *
 * The selected route's ancestors are always open. A view that honoured only
 * the explicit expansion would answer a "show me this route" link with a
 * collapsed tree and the route nowhere on it.
 */
function effectiveExpansion(
  index: { bySubjectId: ReadonlyMap<string, RouteRecord> },
  request: RouteWindowRequest,
): { readonly ids: Set<string>; readonly all: boolean } {
  const ids = new Set(request.expandedGroupIds ?? []);
  const all = ids.has(EXPAND_ALL);

  const revealed = request.revealSubjectId
    ? index.bySubjectId.get(request.revealSubjectId)
    : undefined;

  if (revealed) for (const id of ancestorBranchIds(revealed)) ids.add(id);

  return { ids, all };
}

interface TreeIndexView {
  readonly routes: readonly RouteRecord[];
  readonly bySubjectId: ReadonlyMap<string, RouteRecord>;
}

/**
 * A window over the visible rows of the tree.
 *
 * `emit` is called for every row the current expansion would show, in order,
 * and decides for itself whether to keep one. The walk is complete so the
 * total is honest; the retention is bounded so the caller never receives more
 * than it asked for.
 */
export function selectRouteTree(
  index: TreeIndexView,
  request: RouteWindowRequest,
): RouteTreeView {
  const limit = Math.max(0, request.limit ?? DEFAULT_TREE_WINDOW_LIMIT);
  const offset = Math.max(0, request.offset ?? 0);
  const { ids: expanded, all: expandAll } = effectiveExpansion(index, request);

  const records = filterRoutes(index, request).sort(compareTree);

  const rows: RouteTreeRow[] = [];
  let seen = 0;

  function emit(row: RouteTreeRow): void {
    if (seen >= offset && rows.length < limit) rows.push(row);
    seen += 1;
  }

  walk(records, 0, records.length, 0, [], expanded, expandAll, request.revealSubjectId, emit);

  return {
    rows,
    offset,
    limit,
    totalRows: seen,
    matchedRoutes: records.length,
    truncated: seen > offset + rows.length,
    expandedIds: [...expanded].sort(),
  };
}

function walk(
  records: readonly RouteRecord[],
  start: number,
  end: number,
  level: number,
  ancestorLabels: readonly string[],
  expanded: ReadonlySet<string>,
  expandAll: boolean,
  selectedId: string | undefined,
  emit: (row: RouteTreeRow) => void,
): void {
  let cursor = start;

  // Routes whose branch path ends here are this branch's own leaves. They sort
  // first, so they are emitted before any sub-branch.
  while (cursor < end && records[cursor]!.branchKeys.length <= level) {
    const route = records[cursor]!;
    emit(routeRow(route, level, ancestorLabels, route.subjectId === selectedId));
    cursor += 1;
  }

  while (cursor < end) {
    const key = records[cursor]!.branchKeys[level]!;
    let span = cursor;
    while (
      span < end &&
      records[span]!.branchKeys.length > level &&
      records[span]!.branchKeys[level] === key
    ) {
      span += 1;
    }

    const kind = branchKindAt(key, level);
    const id = branchId(records[cursor]!.branchKeys, level);
    const isExpanded = expandAll || expanded.has(id);

    // The label a reader reads. An application row carries the application's
    // name rather than its key, which may be an opaque subject id.
    const label = kind === 'APPLICATION' ? records[cursor]!.applicationName : key;

    // Layouts declared directly in this directory. Everything beneath this row
    // inherits them, which is what makes a layout a boundary rather than a
    // label on one route.
    const layoutIds: string[] = [];
    let childCount = 0;
    let previousChildKey: string | undefined;

    for (let position = cursor; position < span; position += 1) {
      const record = records[position]!;
      if (record.branchKeys.length === level + 1) {
        childCount += 1;
        if (record.kind === 'LAYOUT') layoutIds.push(record.subjectId);
        continue;
      }
      const childKey = record.branchKeys[level + 1]!;
      if (childKey !== previousChildKey) {
        childCount += 1;
        previousChildKey = childKey;
      }
    }

    emit({
      kind,
      id,
      depth: level,
      label,
      ancestorLabels,
      // A route group organises the source tree and never appears in an
      // address. Saying so on the row is the only thing standing between a
      // reader and a URL that does not exist.
      inUrl: kind === 'SEGMENT',
      expanded: isExpanded,
      routeCount: span - cursor,
      childCount,
      childrenLoaded: isExpanded,
      layoutIds,
    });

    if (isExpanded) {
      walk(
        records,
        cursor,
        span,
        level + 1,
        [...ancestorLabels, label],
        expanded,
        expandAll,
        selectedId,
        emit,
      );
    }

    cursor = span;
  }
}

/**
 * One more level of the tree, as a bounded set of branch ids.
 *
 * Collected from the frontier — every branch currently visible and closed —
 * rather than from the whole tree, so "expand a level" opens what the reader
 * can see and not the twelve levels beneath it. Capped, because this travels
 * in the URL.
 */
export function expandOneLevel(
  index: TreeIndexView,
  request: RouteWindowRequest,
): string[] {
  const { ids: expanded, all: expandAll } = effectiveExpansion(index, request);

  // Everything is already open, so there is no next level. Returning the
  // "open everything" token here would write it into an explicit expansion
  // list, where nothing can ever close it again: the per-branch arrows can
  // only remove an id equal to their own branch.
  if (expandAll) return [...expanded].filter((id) => id !== EXPAND_ALL);

  const records = filterRoutes(index, request).sort(compareTree);
  const frontier: string[] = [];

  function collect(start: number, end: number, level: number): void {
    let cursor = start;
    while (cursor < end && records[cursor]!.branchKeys.length <= level) cursor += 1;

    while (cursor < end) {
      const key = records[cursor]!.branchKeys[level]!;
      let span = cursor;
      while (
        span < end &&
        records[span]!.branchKeys.length > level &&
        records[span]!.branchKeys[level] === key
      ) {
        span += 1;
      }

      const id = branchId(records[cursor]!.branchKeys, level);
      if (expanded.has(id)) collect(cursor, span, level + 1);
      else if (frontier.length < MAX_EXPANSION_IDS) frontier.push(id);

      cursor = span;
    }
  }

  collect(0, records.length, 0);

  // Everything already open stays open and the frontier fills what is left.
  // Evicting the oldest would drop the ancestors the new level hangs from,
  // closing the branch it lives in — the action would shrink the tree while
  // claiming to expand it. At the cap it does nothing instead, and a reader
  // who wants the whole tree has "expand everything", which is one token
  // however large the repository.
  //
  // Sorting before the cap would decide which branches survive by their
  // names, which is not a decision the reader made.
  return [...new Set([...expanded, ...frontier])].slice(0, MAX_EXPANSION_IDS);
}
