/**
 * Extractor barrel (§3-§4). Each extractor is a stack-specific *seam* that turns
 * a repo snapshot into a `WorkspaceInput` the deterministic fact layer verifies.
 */
export type { SourceFile } from "./shared";
export { extractNextApp, looksLikeNextApp } from "./nextjs-extractor";
export { extractNodeBackend, looksLikeNodeBackend } from "./node-backend-extractor";
export { extractUniversal } from "./universal-extractor";
export {
  extractWorkspaceInput,
  detectStack,
  type DetectedStack,
} from "./select-extractor";
