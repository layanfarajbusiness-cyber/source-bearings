/**
 * The Builder Only static page model extractor.
 *
 * One entry point, `extractStaticPageModel`, which reads a snapshot as text
 * and returns the frozen `StaticPageModel` contract. The output types are
 * imported from `@procli/contracts`; nothing here redeclares them, because the
 * renderer is built against that same declaration by a different workstream.
 */
export { extractStaticPageModel } from './extract-static-page-model';
export {
  extractPageModelsForSnapshot,
  PAGE_EXCERPT_CONTEXT_LINES,
  PAGE_MODEL_LIMITATIONS,
  PAGE_MODEL_TIME_BUDGET_MS,
  MAX_EXCERPTS_PER_PAGE,
  type PageExtractionResumeToken,
  type PageModelExtractionInput,
  type PageModelExtractionOutcome,
  type PageModelExtractionResult,
  type PageModelOutcomeState,
} from './extract-page-models';
export {
  MAX_COMPONENT_BRANCHES,
  MAX_COMPONENT_DEPTH,
  PAGE_LIMITATIONS,
  PAGE_MODEL_EXTRACTOR_ID,
  PAGE_MODEL_EXTRACTOR_VERSION,
} from './page-model.constants';
export type { PageModelRequest } from './page-model.types';
export { routeFileChain, type RouteFileChain, type ConventionalRole } from './route-files';
export { loadSnapshot, type Snapshot } from './source-project';
export { createExtractionCache, type ExtractionCache } from './extraction-cache';
