/**
 * Moving around the page, as a tree rather than as a picture.
 *
 * Every view of a route — the replica, the X-ray overlay, the hierarchy, the
 * inspector, the source window — is a view of one selected node. That is the
 * whole synchronisation design: there is one selection, it is a node id, and
 * each surface reads it. The alternative, each surface holding its own idea of
 * what is selected, produces the failure where clicking a button highlights it
 * in one panel while the inspector still describes the heading above it, and a
 * reader has no way to know which panel is lying.
 *
 * So the functions here are the only way selection moves, and they are pure
 * over the model. They are also what makes the keyboard a first-class way to
 * use this: next, previous, parent and first child are four keys, and between
 * them they reach every node a mouse can reach — in the same order the page is
 * drawn, because a keyboard order that disagrees with the visual order is a
 * different page again.
 *
 * `resolveSelection` is the unglamorous one that matters most. Selections
 * arrive from URLs — shared links, bookmarks, the back button — and a node id
 * from last week's commit may name nothing in this one. Rejecting it cleanly,
 * and saying so, is the difference between a shared link that degrades and a
 * workspace that renders an inspector for an element that is not there.
 */
import type { StaticPageModel, StaticPageNode } from '@procli/contracts';

import { collectNodes, isNodeInState } from './view-model';

/** Every node drawn in the chosen state, in the order the page draws them. */
export function visibleNodes(
  model: StaticPageModel,
  selectedStateId?: string,
): readonly StaticPageNode[] {
  const out: StaticPageNode[] = [];

  function walk(nodes: readonly StaticPageNode[]): void {
    for (const node of nodes) {
      if (!isNodeInState(node, selectedStateId)) continue;
      out.push(node);
      walk(node.children ?? []);
    }
  }

  walk(model.roots ?? []);
  return out;
}

/** The chain of nodes containing this one, outermost first, excluding itself. */
export function ancestorsOf(model: StaticPageModel, nodeId: string): readonly StaticPageNode[] {
  const path: StaticPageNode[] = [];

  function walk(node: StaticPageNode, trail: readonly StaticPageNode[]): boolean {
    if (node.id === nodeId) {
      path.push(...trail);
      return true;
    }
    return (node.children ?? []).some((child) => walk(child, [...trail, node]));
  }

  for (const root of model.roots ?? []) {
    if (walk(root, [])) break;
  }

  return path;
}

export function findNode(model: StaticPageModel, nodeId: string): StaticPageNode | undefined {
  return collectNodes(model).find((node) => node.id === nodeId);
}

/**
 * The breadcrumb for a selection: its ancestors and then itself.
 *
 * Includes the node so a reader can see where they are as well as how they got
 * there, and so the last crumb is a stable place to return to after following
 * a relationship somewhere else.
 */
export function breadcrumbOf(model: StaticPageModel, nodeId: string): readonly StaticPageNode[] {
  const node = findNode(model, nodeId);
  if (!node) return [];
  return [...ancestorsOf(model, nodeId), node];
}

export type SelectionMove = 'NEXT' | 'PREVIOUS' | 'PARENT' | 'FIRST_CHILD';

/**
 * Where a move lands, or nothing when it does not land anywhere.
 *
 * Undefined rather than wrapping around. A reader pressing "next" at the end
 * of a page and finding themselves at the top has been moved somewhere they
 * did not ask to go; staying put is a smaller surprise and an honest one.
 */
export function moveSelection(
  model: StaticPageModel,
  nodeId: string | undefined,
  move: SelectionMove,
  selectedStateId?: string,
): string | undefined {
  const order = visibleNodes(model, selectedStateId);
  if (order.length === 0) return undefined;

  if (!nodeId) return move === 'PREVIOUS' ? order[order.length - 1]?.id : order[0]?.id;

  const index = order.findIndex((node) => node.id === nodeId);
  // A selection the current state does not draw does not move: jumping to the
  // top of the page would answer a keypress the reader did not make. The
  // stale-selection notice is what handles this case, visibly.
  if (index < 0) return undefined;

  switch (move) {
    case 'NEXT':
      return order[index + 1]?.id;
    case 'PREVIOUS':
      return order[index - 1]?.id;
    case 'PARENT': {
      const ancestors = ancestorsOf(model, nodeId);
      const parent = ancestors[ancestors.length - 1];
      // The parent has to be a node the reader can actually see. A parent
      // hidden by the current state would move the selection somewhere the
      // page is not drawing, and the highlight would simply vanish.
      return parent && order.some((node) => node.id === parent.id) ? parent.id : undefined;
    }
    case 'FIRST_CHILD': {
      const node = order[index];
      const child = (node?.children ?? []).find((candidate) =>
        order.some((visible) => visible.id === candidate.id),
      );
      return child?.id;
    }
  }
}

export type SelectionResolution =
  | { readonly status: 'NONE' }
  | { readonly status: 'SELECTED'; readonly nodeId: string }
  | { readonly status: 'NOT_IN_THIS_PAGE'; readonly requestedNodeId: string }
  | {
      readonly status: 'HIDDEN_IN_THIS_STATE';
      readonly requestedNodeId: string;
      /** A state the element is drawn in, so the interface can offer it. */
      readonly shownInStateId?: string;
    };

/**
 * What to do with a selection that arrived from outside.
 *
 * Three outcomes rather than two, because "this id is not on this page" and
 * "this id is on this page but not in the state you are looking at" call for
 * different things: the first is a stale link, the second is one click from
 * being right, and collapsing them would throw away the difference.
 */
export function resolveSelection(
  model: StaticPageModel,
  requestedNodeId: string | undefined,
  selectedStateId?: string,
): SelectionResolution {
  if (!requestedNodeId) return { status: 'NONE' };

  const node = findNode(model, requestedNodeId);
  if (!node) return { status: 'NOT_IN_THIS_PAGE', requestedNodeId };

  if (!isNodeInState(node, selectedStateId)) {
    return {
      status: 'HIDDEN_IN_THIS_STATE',
      requestedNodeId,
      shownInStateId: (node.stateIds ?? [])[0],
    };
  }

  return { status: 'SELECTED', nodeId: requestedNodeId };
}
