/**
 * What each kind of route can show in Page View — the one policy.
 *
 * The extractor decides which routes get a page rebuilt, the query service
 * counts how many did, and the interface decides which routes offer "Open page
 * view". When those three read separate lists, the interface offers a page
 * view for a layout the extractor never builds a page for, and the reader gets
 * a "not found" for a route that plainly exists. Every one of them reads this
 * table instead.
 *
 * Kinds from both vocabularies are accepted: the canonical subject's
 * `detail.routeKind` (`PAGE`, `DYNAMIC`, `LAYOUT`, …) and the route
 * catalogue's finer kinds (`TEMPLATE`, `LOADING`, `ERROR`, …). A kind this
 * table does not name is non-visual, which is the conservative answer: no
 * button that leads nowhere.
 */

/** The part a route file plays in what a person sees. */
export type RouteVisualRole = 'PAGE' | 'LAYOUT' | 'TEMPLATE' | 'STATE' | 'NON_VISUAL';

export interface RouteRenderCapability {
  readonly visualRole: RouteVisualRole;
  /** The extractor rebuilds a page model keyed by this route. */
  readonly canReconstructPage: boolean;
  /** The route has a Page View of its own, reachable from the interface. */
  readonly canOpenStandalonePageView: boolean;
  /** The route's file is drawn inside other routes' pages (a layout, a state). */
  readonly participatesInComposition: boolean;
}

const PAGE: RouteRenderCapability = {
  visualRole: 'PAGE',
  canReconstructPage: true,
  canOpenStandalonePageView: true,
  participatesInComposition: true,
};

const WRAPPER = (visualRole: 'LAYOUT' | 'TEMPLATE'): RouteRenderCapability => ({
  visualRole,
  canReconstructPage: false,
  canOpenStandalonePageView: false,
  participatesInComposition: true,
});

/** `loading`, `error`, `not-found`, parallel `default`: alternatives drawn inside a page. */
const STATE: RouteRenderCapability = {
  visualRole: 'STATE',
  canReconstructPage: false,
  canOpenStandalonePageView: false,
  participatesInComposition: true,
};

const NON_VISUAL: RouteRenderCapability = {
  visualRole: 'NON_VISUAL',
  canReconstructPage: false,
  canOpenStandalonePageView: false,
  participatesInComposition: false,
};

const CAPABILITY_BY_KIND: Readonly<Record<string, RouteRenderCapability>> = {
  // A dynamic route is a page: `/projects/[projectId]` draws a page for
  // whatever id it is given, and its structure is what a builder wants to see.
  PAGE,
  DYNAMIC: PAGE,
  LAYOUT: WRAPPER('LAYOUT'),
  TEMPLATE: WRAPPER('TEMPLATE'),
  LOADING: STATE,
  ERROR: STATE,
  NOT_FOUND: STATE,
  DEFAULT: STATE,
};

export function renderCapabilityOf(kind: string | undefined): RouteRenderCapability {
  return (kind !== undefined ? CAPABILITY_BY_KIND[kind] : undefined) ?? NON_VISUAL;
}

/** Kinds whose routes get a page rebuilt, derived from the table above. */
export const RECONSTRUCTABLE_ROUTE_KINDS: ReadonlySet<string> = new Set(
  Object.entries(CAPABILITY_BY_KIND)
    .filter(([, capability]) => capability.canReconstructPage)
    .map(([kind]) => kind),
);
