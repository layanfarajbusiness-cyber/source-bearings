/**
 * The whole way of looking at a route, kept in the URL.
 *
 * A workspace whose state lives only in React is a workspace nobody can share.
 * The reader who found the broken link cannot send it to the person who has to
 * fix it; the back button undoes a route change and silently keeps a selection
 * from the previous page; a reload lands on the top of the page again. None of
 * those are exotic — they are what using the thing for twenty minutes feels
 * like.
 *
 * So six things are addressable: the route, the selected element, the state
 * being viewed, the view, the emphasised overlay, and the evidence reference
 * open in the source window. Six because those are exactly the choices that
 * change what is on screen; anything else in the URL would be noise a reader
 * has to look past when they share the link.
 *
 * Parsing is total and closed. An overlay the interface does not have, a view
 * that is neither page nor X-ray, a node id from a commit this one does not
 * contain: each is dropped here rather than carried inwards. A value forwarded
 * unchecked reaches a comparison that matches nothing, and the page then draws
 * an empty overlay or an inspector for an element that is not there — an
 * honest component rendering a dishonest result because the request was never
 * validated.
 */
import { XRAY_OVERLAYS, type PageViewMode, type XrayOverlayId } from '../page-view';

export type WorkspaceQueryParameters = Readonly<Record<string, string | string[] | undefined>>;

export interface WorkspaceSelection {
  /** The element the reader has selected, if it survived validation. */
  readonly nodeId?: string;
  readonly stateId?: string;
  readonly mode: PageViewMode;
  readonly overlay: XrayOverlayId;
  /** The evidence reference open in the source window. */
  readonly evidenceId?: string;
}

/** The parameter names, in one place, so a reader and a writer cannot disagree. */
export const WORKSPACE_PARAMETERS = {
  route: 'route',
  node: 'node',
  state: 'state',
  view: 'view',
  overlay: 'overlay',
  evidence: 'evidence',
} as const;

export const DEFAULT_OVERLAY: XrayOverlayId = 'COMPONENT_BOUNDARIES';

const OVERLAY_IDS: readonly XrayOverlayId[] = XRAY_OVERLAYS.map((overlay) => overlay.id);

function single(parameter: string | string[] | undefined): string | undefined {
  const value = Array.isArray(parameter) ? parameter[0] : parameter;
  return value && value.length > 0 ? value : undefined;
}

/** A URL spelling for an overlay: lowercase, hyphenated, and reversible. */
export function overlayToParameter(overlay: XrayOverlayId): string {
  return overlay.toLowerCase().replace(/_/g, '-');
}

export function parameterToOverlay(given: string | undefined): XrayOverlayId | undefined {
  if (!given) return undefined;
  const normalized = given.toUpperCase().replace(/-/g, '_');
  return OVERLAY_IDS.find((overlay) => overlay === normalized);
}

export function parseWorkspaceSelection(
  parameters: WorkspaceQueryParameters,
): WorkspaceSelection {
  const view = single(parameters[WORKSPACE_PARAMETERS.view])?.toUpperCase();

  return {
    // The node id is carried verbatim and validated against the page model
    // rather than here: this module does not have the page, and a shared link
    // to an element that no longer exists must produce a named recovery rather
    // than a silently dropped parameter.
    nodeId: single(parameters[WORKSPACE_PARAMETERS.node]),
    stateId: single(parameters[WORKSPACE_PARAMETERS.state]),
    mode: view === 'XRAY' ? 'XRAY' : 'PAGE',
    overlay: parameterToOverlay(single(parameters[WORKSPACE_PARAMETERS.overlay])) ?? DEFAULT_OVERLAY,
    evidenceId: single(parameters[WORKSPACE_PARAMETERS.evidence]),
  };
}

export type WorkspaceChanges = Readonly<Record<string, string | undefined>>;

/**
 * The search string for this workspace with some parameters changed.
 *
 * Everything not named in `changes` survives, including the catalogue's own
 * filters and search text: a reader who selects an element has not asked for
 * their filters to be forgotten. A change to `undefined` removes the
 * parameter, which is how "nothing selected" is expressed — an empty value
 * left in the URL is a parameter that reads as set.
 */
export function workspaceSearch(
  parameters: WorkspaceQueryParameters,
  changes: WorkspaceChanges,
): string {
  const search = new URLSearchParams();

  for (const [key, value] of Object.entries(parameters)) {
    if (key in changes) continue;
    for (const entry of Array.isArray(value) ? value : value === undefined ? [] : [value]) {
      if (entry.length > 0) search.append(key, entry);
    }
  }

  for (const [key, value] of Object.entries(changes)) {
    if (value !== undefined && value.length > 0) search.append(key, value);
  }

  search.sort();
  return search.toString();
}

/** A link to this workspace with some parameters changed. */
export function workspaceHref(
  basePath: string,
  parameters: WorkspaceQueryParameters,
  changes: WorkspaceChanges,
): string {
  const search = workspaceSearch(parameters, changes);
  return search ? `${basePath}?${search}` : basePath;
}

/**
 * The changes that express one selection.
 *
 * Built as a whole rather than one parameter at a time so a selection can
 * never be written half-updated — a node from one element beside the evidence
 * reference of another would open the source window on lines that have nothing
 * to do with what is selected.
 */
export function selectionChanges(selection: WorkspaceSelection): WorkspaceChanges {
  return {
    [WORKSPACE_PARAMETERS.node]: selection.nodeId,
    [WORKSPACE_PARAMETERS.state]: selection.stateId,
    [WORKSPACE_PARAMETERS.view]: selection.mode === 'XRAY' ? 'xray' : undefined,
    [WORKSPACE_PARAMETERS.overlay]:
      selection.mode === 'XRAY' && selection.overlay !== DEFAULT_OVERLAY
        ? overlayToParameter(selection.overlay)
        : undefined,
    [WORKSPACE_PARAMETERS.evidence]: selection.evidenceId,
  };
}

/** The search string for a selection, keeping every other parameter as it was. */
export function selectionSearch(
  parameters: WorkspaceQueryParameters,
  selection: WorkspaceSelection,
): string {
  return workspaceSearch(parameters, selectionChanges(selection));
}

/** A link to another route's workspace, carrying nothing of this element with it. */
export function routeWorkspaceHref(basePath: string, routeSubjectId: string): string {
  const search = new URLSearchParams({ [WORKSPACE_PARAMETERS.route]: routeSubjectId });
  return `${basePath}?${search.toString()}`;
}
