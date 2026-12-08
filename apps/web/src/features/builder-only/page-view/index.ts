/**
 * The safe page renderer.
 *
 * Everything exported here takes a `StaticPageModel` — inert data produced by
 * the extractor — and draws it. Nothing here accepts a component, a function,
 * a markup string or a source fragment, and there is deliberately no way to
 * pass one: the product's central promise is that Source Bearings reads a repository
 * and never runs it, and this is the surface where that promise is either kept
 * or quietly broken.
 */
export {
  CANVAS_PRESETS,
  DEFAULT_ZOOM,
  MAX_CANVAS_WIDTH,
  MIN_CANVAS_WIDTH,
  ZOOM_STEPS,
  activeViewportIds,
  canvasWidthsFor,
  clampCanvasWidth,
  fitZoom,
  hasSourceViewports,
  themeChoicesFor,
  zoomIn,
  zoomLabel,
  zoomOut,
  type CanvasWidth,
} from './canvas-model';
export {
  fidelityHeadline,
  pageFidelity,
  type FidelityDimension,
  type FidelityReading,
  type FidelityState,
} from './fidelity';
export { FidelityNotice, type FidelityNoticeProps } from './FidelityNotice';
export { PageCanvas, type PageCanvasProps } from './PageCanvas';
export { PageNode, type PageNodeProps } from './PageNode';
export { PageToolbar, type PageToolbarProps } from './PageToolbar';
export { ReconstructionNotice } from './ReconstructionNotice';
export {
  reconstructionStatus,
  type ReconstructionInput,
  type ReconstructionState,
  type ReconstructionStatus,
  type ReconstructionTone,
} from './reconstruction-status';
export { PageReplica, type PageReplicaProps } from './PageReplica';
export { PageViewModeSwitch, type PageViewModeSwitchProps } from './PageViewModeSwitch';
export { PageViewSurface, type PageViewSurfaceProps } from './PageViewSurface';
export { RouteWorkspace, type RouteWorkspaceProps } from './RouteWorkspace';
export {
  SAFE_STYLE_PROPERTIES,
  refusedStyleTokens,
  safeStyle,
  tokenApplies,
  type RefusedStyleToken,
  type StyleConditions,
} from './safe-styles';
export {
  DERIVATION_WORDS,
  NODE_KIND_WORDS,
  PAGE_VIEW_MODES,
  collectNodes,
  headingLevel,
  isNodeInState,
  isUnattributed,
  nodeAccessibleName,
  nodeIds,
  propertyPairs,
  readNodeText,
  statesOfNode,
  type NodeTextReading,
  type PageViewMode,
} from './view-model';
export {
  ancestorsOf,
  breadcrumbOf,
  findNode,
  moveSelection,
  resolveSelection,
  visibleNodes,
  type SelectionMove,
  type SelectionResolution,
} from './selection';
export {
  MAX_ANNOTATED_NODES,
  XRAY_OVERLAYS,
  nearestLayoutName,
  overlayPlan,
  displayTarget,
  overlayAnnotations,
  type XrayAnnotation,
  type XrayContext,
  type XrayOverlayId,
  type XrayPlan,
} from './xray';
