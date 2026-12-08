/**
 * A reconstructed page, as one role may see it.
 *
 * The page carries a file path and a line range on every drawable node, plus a
 * bounded window of source beside it. Builder Only is a builder's product, but
 * a project can have readers without source visibility, so the same page has
 * to be servable to somebody who may not see source at all.
 *
 * What redaction removes is provenance, never structure. A page stripped of
 * its nodes would render as an application with nothing in it — the reader
 * would be shown a lie about their system because of a rule about their
 * permissions. So the tree, the labels, the states and the actions all
 * survive; the paths, ranges, symbols and excerpts do not.
 *
 * The evidence narrowing delegates to `projectEvidence` rather than listing
 * fields itself. A second list would agree today and diverge the first time
 * `EvidenceRef` gains a field, and the divergence would be silent: a leak only
 * visible in a payload nobody inspects. One rule, applied twice, is a rule;
 * two rules that happen to match is a coincidence with an expiry date.
 */
import type {
  EvidenceRef,
  PageModelView,
  StaticPageAction,
  StaticPageModel,
  StaticPageNode,
  StaticPageState,
} from '@procli/contracts';
import type { StoredPageModel } from '@procli/domain/application-knowledge';
import { projectEvidence, seesSource } from '@procli/domain/system-model';
import type { RoleProjection, SourceEvidenceRef } from '@procli/domain/system-model';

/**
 * One evidence reference, narrowed by the canonical rule.
 *
 * `EvidenceRef` (the wire type) and `SourceEvidenceRef` (the canonical record)
 * overlap on exactly the fields redaction touches, so the wire reference is
 * widened, passed through the one implementation, and narrowed back. Doing it
 * this way costs a cast and buys the guarantee that this projection can never
 * disagree with the system workspace about what a reader may see.
 */
export function narrowEvidenceRef(evidence: EvidenceRef, role: RoleProjection): EvidenceRef {
  const projected = projectEvidence(
    {
      ...evidence,
      limitationCodes: evidence.limitationCodes ?? [],
      confidence: evidence.confidence ?? 'UNKNOWN',
    } as unknown as SourceEvidenceRef,
    role,
  );

  return {
    ...evidence,
    // The label is prose, and the page-model extractor writes the symbol or the
    // filename into it — "`DashboardPage` declared here", "`page.tsx` in the
    // source". So the field that exists to say a claim *is* evidenced was
    // carrying the very identity the fields beside it had just been stripped
    // of. `projectEvidence` now replaces it with a sentence naming the origin:
    // replaced rather than blanked, because a reader who may not see where a
    // claim comes from must still see that it comes from somewhere.
    label: projected.label,
    path: projected.path,
    startLine: projected.startLine,
    endLine: projected.endLine,
    symbolName: projected.symbolName,
  };
}

/**
 * Node properties a reader without source access may see.
 *
 * An allow-list, exactly as `PLAIN_DETAIL_KEYS` is one in the canonical
 * visibility rules, and for the same reason: properties are populated by
 * extractors, and an extractor added next month will put whatever it knows in
 * there. A deny-list lets each new leak through until somebody notices, which is
 * the wrong direction for a field whose whole risk is revealing technical
 * identity to the wrong audience.
 *
 * `file` is conspicuously absent. Every root, layout and page node carried the
 * exact repository path there, and because the node was spread through
 * untouched it reached every reader on every request — while the path in
 * `evidence.path` beside it was being carefully stripped.
 */
const SOURCE_FREE_PROPERTY_KEYS: ReadonlySet<string> = new Set([
  'level',
  'kind',
  'variant',
  'role',
  'type',
  'orientation',
  'columns',
  'rows',
  'state',
]);

/** Said in place of a reason that named a file. */
const REDACTED_UNKNOWN_REASON =
  'Procli could not establish what this draws. The reason names a source location, which is not shown to this reader.';

function narrowProperties(
  properties: StaticPageNode['properties'],
): StaticPageNode['properties'] {
  if (!properties) return undefined;

  const safe: Record<string, string> = {};
  for (const [key, value] of Object.entries(properties)) {
    if (SOURCE_FREE_PROPERTY_KEYS.has(key)) safe[key] = value;
  }

  return Object.keys(safe).length > 0 ? safe : undefined;
}

/**
 * One node, narrowed.
 *
 * This used to spread the node and narrow its evidence, which redacted the one
 * field that had been designed to be redacted and let every other
 * source-bearing field straight through: `properties.file` (the exact
 * repository path), `sourceName` (the component symbol, or the filename for an
 * unknown root), `unknownReason` (a sentence with the path interpolated into
 * it, rendered on screen), and `asset.path`. A reader who may not see
 * `evidence.path` could read the same path three other ways, and one of them
 * without leaving the page.
 *
 * Structure still survives redaction. The tree, the labels, the states and the
 * actions are all here — a page stripped of its nodes would render as an
 * application with nothing in it, and the reader would be shown a lie about
 * their system because of a rule about their permissions.
 */
function narrowNode(node: StaticPageNode, role: RoleProjection): StaticPageNode {
  const narrowed: StaticPageNode = {
    ...node,
    evidence: node.evidence.map((item) => narrowEvidenceRef(item, role)),
    children: node.children.map((child) => narrowNode(child, role)),
    wrappers: node.wrappers?.map((wrapper) => ({
      ...wrapper,
      // The tag as written is a symbol name, stripped like `sourceName`.
      name: seesSource(role) ? wrapper.name : '',
      evidence: narrowEvidenceRef(wrapper.evidence, role),
    })),
  };

  if (seesSource(role)) return narrowed;

  return {
    ...narrowed,
    // The symbol name, or the source filename. `projectEvidence` strips exactly
    // this as `symbolName`; leaving it here made that strip decorative.
    sourceName: undefined,
    properties: narrowProperties(node.properties),
    unknownReason: node.unknownReason === undefined ? undefined : REDACTED_UNKNOWN_REASON,
    // The asset's own path is a repository path. Whether there is an asset at
    // all is structure, so the reference survives without its location.
    asset: node.asset === undefined ? undefined : { ...node.asset, path: '' },
  };
}

/**
 * A state, narrowed.
 *
 * `condition` is the branch expression as written — identifiers, flag names,
 * permission checks — so it goes with the paths and the excerpts. The
 * plain-language summary stays: it is source-free by construction (see
 * `classifyCondition`), and it is the only thing that lets a reader without
 * source entitlement tell one state from another.
 */
function narrowState(state: StaticPageState, role: RoleProjection): StaticPageState {
  const narrowed: StaticPageState = {
    ...state,
    evidence: state.evidence.map((item) => narrowEvidenceRef(item, role)),
  };

  if (seesSource(role)) return narrowed;

  // `condition` is the expression as written — raw source, and frequently the
  // most revealing kind: a role test, an entitlement check, a feature flag.
  // `conditionSummary` is the same fact in the product's words and is what the
  // interface shows, so removing the expression costs the reader nothing.
  return { ...narrowed, condition: undefined };
}

/**
 * An action, narrowed.
 *
 * `unresolvedTarget` is whatever the source wrote where a destination should
 * be — an href, a server action's symbol, a handler expression. The action
 * still reports itself unresolved through its derivation and limitation
 * codes, so the gap stays visible; only the string goes.
 */
function narrowAction(action: StaticPageAction, role: RoleProjection): StaticPageAction {
  return {
    ...action,
    unresolvedTarget: seesSource(role) ? action.unresolvedTarget : undefined,
    evidence: action.evidence.map((item) => narrowEvidenceRef(item, role)),
  };
}

export function buildPageModelView(
  stored: StoredPageModel,
  options: { readonly role: RoleProjection },
): PageModelView {
  const { role } = options;
  const model = stored.model;

  return {
    routeSubjectId: stored.routeSubjectId,
    snapshotId: stored.snapshotId,
    model: {
      ...model,
      roots: model.roots.map((root) => narrowNode(root, role)),
      states: model.states.map((state) => narrowState(state, role)),
      actions: model.actions?.map((action) => narrowAction(action, role)),
    },
    // All or nothing. A partially redacted excerpt is still source text, and
    // there is no version of "some of the file" that is safe for a reader who
    // may not see the file.
    excerpts: seesSource(role) ? stored.excerpts : [],
    extractorId: stored.extractorId,
    extractorVersion: stored.extractorVersion,
    extractedAt: stored.extractedAt,
  };
}
