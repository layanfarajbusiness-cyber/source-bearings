/**
 * Every eligible route's reconstruction outcome, persisted.
 *
 * A page model exists only when extraction succeeded, so a route whose
 * extraction failed, was deferred, or had no page file used to leave no trace
 * at all — and the interface was left inferring the reason from a 404. This
 * record is written for every eligible route in every pass, so "was it
 * attempted, did it succeed, why not, and would another pass help" each have
 * a stored answer.
 *
 * Only safe classifications are kept. An exception thrown while reading a
 * customer's component can name their paths and symbols, so it is reduced to
 * a reason code before anything is written.
 */
import type {
  PageReconstructionReason,
  PageReconstructionStatus,
  StaticPageModel,
  StaticPageNode,
} from '@procli/contracts';

import type { PageModelSnapshotKey, PageModelStoreKey } from './page-store';

export interface StoredPageReconstruction {
  readonly tenantId: string;
  readonly projectId: string;
  readonly snapshotId: string;
  readonly routeSubjectId: string;
  readonly status: PageReconstructionStatus;
  readonly reason: PageReconstructionReason;
  /** The page file the extractor used, when one was found. */
  readonly pageFile?: string;
  /** False when the pass never reached this route (deferred by budget). */
  readonly attempted: boolean;
  readonly extractorId: string;
  readonly extractorVersion: string;
  readonly completedAt: string;
  readonly limitationCodes: readonly string[];
  readonly retryable: boolean;
  readonly deferred: boolean;
}

export interface PageReconstructionStore {
  /**
   * Writes reconstruction outcomes.
   *
   * Upserts by route, so a continuation pass that reaches deferred routes
   * replaces their `EXTRACTION_DEFERRED` record without touching the routes an
   * earlier pass already settled. An empty input is a no-op.
   */
  savePageReconstructions(records: readonly StoredPageReconstruction[]): Promise<void>;
  loadPageReconstruction(key: PageModelStoreKey): Promise<StoredPageReconstruction | null>;
  listPageReconstructions(key: PageModelSnapshotKey): Promise<StoredPageReconstruction[]>;
}

/**
 * Limitations that describe what the page does not vary on, not what was
 * missed. Nearly every page carries them, and counting them would make every
 * page "partial" and the word meaningless.
 */
const INFORMATIONAL_LIMITATIONS: ReadonlySet<string> = new Set([
  'RESPONSIVE_VARIANTS_NOT_ESTABLISHED',
  'THEME_VARIANTS_NOT_ESTABLISHED',
  'RESPONSIVE_BREAKPOINT_ASSUMED',
  'NON_VISUAL_ELEMENT_SKIPPED',
  'MULTIPLE_RETURN_BRANCHES',
]);

/** The more specific a reason, the earlier it is checked. */
const PARTIAL_REASON_BY_LIMITATION: readonly (readonly [string, PageReconstructionReason])[] = [
  ['PAGE_FILE_DID_NOT_PARSE', 'PARSE_FAILED'],
  ['NO_DEFAULT_EXPORT_COMPONENT', 'UNSUPPORTED_SYNTAX'],
  ['COMPONENT_NOT_RESOLVED', 'COMPONENT_UNRESOLVED'],
  ['DYNAMIC_ELEMENT_TAG', 'COMPONENT_UNRESOLVED'],
  ['DYNAMIC_TEXT_CONTENT', 'DYNAMIC_CONTENT'],
  ['DYNAMIC_CLASS_NOT_RESOLVED', 'STYLE_PARTIAL'],
];

function containsKind(roots: readonly StaticPageNode[], kind: StaticPageNode['kind']): boolean {
  const stack = [...roots];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node.kind === kind) return true;
    stack.push(...node.children);
  }
  return false;
}

/**
 * The limitations that make a page less than complete — the page's own and
 * every node's, since an unresolved component is recorded on the node.
 */
export function substantiveLimitations(model: StaticPageModel): string[] {
  const codes = new Set(model.limitations ?? []);
  const stack = [...(model.roots ?? [])];
  while (stack.length > 0) {
    const node = stack.pop()!;
    for (const code of node.limitationCodes ?? []) codes.add(code);
    stack.push(...(node.children ?? []));
  }
  return [...codes].filter((code) => !INFORMATIONAL_LIMITATIONS.has(code)).sort();
}

/** Status and reason for a route whose extraction produced a model. */
export function classifyPageModel(model: StaticPageModel): {
  status: PageReconstructionStatus;
  reason: PageReconstructionReason;
} {
  if ((model.roots ?? []).length === 0) return { status: 'UNAVAILABLE', reason: 'NO_VISUAL_OUTPUT' };

  const substantive = substantiveLimitations(model);
  for (const [code, reason] of PARTIAL_REASON_BY_LIMITATION) {
    if (substantive.includes(code)) return { status: 'PARTIAL', reason };
  }

  if (containsKind(model.roots, 'COMPONENT')) return { status: 'PARTIAL', reason: 'PACKAGE_COMPONENT_OPAQUE' };
  if (substantive.length > 0 || containsKind(model.roots, 'UNKNOWN')) return { status: 'PARTIAL', reason: 'DETAILS_UNRESOLVED' };
  return { status: 'RECONSTRUCTED', reason: 'COMPLETE' };
}
