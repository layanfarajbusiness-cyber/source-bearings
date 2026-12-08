/**
 * Page-level knowledge derived from a `StaticPageModel`.
 *
 * Reads the frozen page contract; declares none of it.
 */
export {
  pageNodes,
  pageStructureCoverage,
  pageStyleCoverage,
  summarizePageModel,
  type PageKnowledgeSummary,
  type PageUnknownRegion,
} from './page-knowledge';

export {
  RECONSTRUCTABLE_ROUTE_KINDS,
  renderCapabilityOf,
  type RouteRenderCapability,
  type RouteVisualRole,
} from './render-capability';

export {
  classifyPageModel,
  substantiveLimitations,
  type PageReconstructionStore,
  type StoredPageReconstruction,
} from './reconstruction';

export { githubBlobUrl, type GitHubBlobLink } from './github-link';

export {
  countPageRoutes,
  isPageRouteSubject,
  PAGE_ROUTE_KINDS,
} from './page-routes';

export {
  MAX_PAGE_EXCERPT_CHARS,
  MAX_PAGE_EXCERPT_LINES,
  type PageModelSnapshotKey,
  type PageModelStore,
  type PageModelStoreKey,
  type StoredPageModel,
} from './page-store';
