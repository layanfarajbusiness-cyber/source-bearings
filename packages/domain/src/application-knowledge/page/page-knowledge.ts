/**
 * What a page model is allowed to claim about itself.
 *
 * The extractor produces the page; this reads it back and answers the two
 * questions the interface has to ask before it draws anything: how much of
 * this page is established, and what is missing. Both answers belong on the
 * domain side rather than inside the extractor, because the extractor is the
 * party with an interest in its own output looking complete.
 *
 * The load-bearing rule is the coverage one. A route with no style tokens and
 * a route whose styles were never extracted look identical on screen — a page
 * with no styling — and only one of those is true about the application. So
 * `PAGE_STRUCTURE` and `STYLES` coverage is derived from the model's own
 * limitations, and a page that could not be read reports itself unavailable
 * instead of rendering an authoritative empty page.
 */
import type {
  KnowledgeDomainCoverage,
  StaticPageModel,
  StaticPageNode,
  StaticPageNodeKind,
  StaticPageState,
} from '@procli/contracts';

/** One region of the page the extractor could not reconstruct. */
export interface PageUnknownRegion {
  readonly nodeId: string;
  readonly kind: Extract<StaticPageNodeKind, 'UNKNOWN' | 'COMPONENT'>;
  readonly sourceName?: string;
  readonly reason: string;
  readonly limitationCodes: readonly string[];
}

export interface PageKnowledgeSummary {
  readonly routeSubjectId: string;
  readonly nodeCount: number;
  /** Counts by kind, only for kinds the page actually contains. */
  readonly countsByKind: Readonly<Partial<Record<StaticPageNodeKind, number>>>;
  readonly unknownRegions: readonly PageUnknownRegion[];
  /**
   * Nodes with no provenance. Always empty for a model this platform built;
   * carried so a model arriving from anywhere else is checked rather than
   * trusted.
   */
  readonly nodesWithoutEvidence: readonly string[];
  readonly stateKinds: readonly StaticPageState['kind'][];
  /** Destinations the extractor read but could not resolve to a subject. */
  readonly unresolvedActionTargets: readonly string[];
  readonly limitationCodes: readonly string[];
}

export function pageNodes(model: StaticPageModel): StaticPageNode[] {
  const out: StaticPageNode[] = [];
  const visit = (node: StaticPageNode): void => {
    out.push(node);
    node.children.forEach(visit);
  };
  model.roots.forEach(visit);
  return out;
}

export function summarizePageModel(model: StaticPageModel): PageKnowledgeSummary {
  const nodes = pageNodes(model);
  const countsByKind: Partial<Record<StaticPageNodeKind, number>> = {};
  const unknownRegions: PageUnknownRegion[] = [];
  const nodesWithoutEvidence: string[] = [];
  const limitationCodes = new Set<string>(model.limitations);

  for (const node of nodes) {
    countsByKind[node.kind] = (countsByKind[node.kind] ?? 0) + 1;
    for (const code of node.limitationCodes) limitationCodes.add(code);
    if (node.evidence.length === 0) nodesWithoutEvidence.push(node.id);

    if (node.kind === 'UNKNOWN' || node.kind === 'COMPONENT') {
      unknownRegions.push({
        nodeId: node.id,
        kind: node.kind,
        sourceName: node.sourceName,
        // An unknown without a stated reason is the failure this whole
        // summary exists to surface, so it is named rather than left blank.
        reason: node.unknownReason ?? 'No reason was recorded for this region.',
        limitationCodes: [...node.limitationCodes],
      });
    }
  }

  const unresolvedActionTargets = (model.actions ?? [])
    .filter((action) => !action.targetRouteSubjectId && !action.targetSubjectId)
    .map((action) => action.unresolvedTarget)
    .filter((target): target is string => typeof target === 'string');

  return {
    routeSubjectId: model.routeSubjectId,
    nodeCount: nodes.length,
    countsByKind,
    unknownRegions,
    nodesWithoutEvidence,
    stateKinds: [...new Set(model.states.map((state) => state.kind))],
    unresolvedActionTargets: [...new Set(unresolvedActionTargets)].sort(),
    limitationCodes: [...limitationCodes].sort(),
  };
}

/**
 * Whether the interface may present this page's structure as knowledge.
 *
 * `UNAVAILABLE` when the page itself could not be read: there is nothing to
 * be partially right about. `PARTIAL` when part of it is an unknown region,
 * which is the ordinary state of a real application with third-party
 * components in it. `AVAILABLE` only when every node was established.
 */
export function pageStructureCoverage(model: StaticPageModel): KnowledgeDomainCoverage {
  const summary = summarizePageModel(model);

  if (model.derivation === 'UNKNOWN' || model.roots.length === 0) {
    return {
      domain: 'PAGE_STRUCTURE',
      state: 'UNAVAILABLE',
      limitationCodes: [...new Set([...summary.limitationCodes, 'PAGE_STRUCTURE_NOT_COVERED'])].sort(),
    };
  }

  if (summary.unknownRegions.length > 0 || summary.nodesWithoutEvidence.length > 0) {
    return {
      domain: 'PAGE_STRUCTURE',
      state: 'PARTIAL',
      limitationCodes: summary.limitationCodes,
    };
  }

  return { domain: 'PAGE_STRUCTURE', state: 'AVAILABLE', limitationCodes: [] };
}

/**
 * Whether the interface may present this page's styling as knowledge.
 *
 * A token whose derivation is `UNKNOWN` is an unexpanded utility class — the
 * extractor saw the class and refused to guess what it means, because the only
 * faithful way to expand it is to run a configuration file. That is a partial
 * answer, not a complete one, and the difference is the difference between a
 * page that resembles the application and a page that claims to.
 */
export function pageStyleCoverage(model: StaticPageModel): KnowledgeDomainCoverage {
  const tokens = pageNodes(model).flatMap((node) => node.styles);

  if (model.derivation === 'UNKNOWN' || model.roots.length === 0) {
    return {
      domain: 'STYLES',
      state: 'UNAVAILABLE',
      limitationCodes: ['STYLES_NOT_COVERED'],
    };
  }

  if (tokens.length === 0) {
    return { domain: 'STYLES', state: 'UNAVAILABLE', limitationCodes: ['NO_STYLE_TOKENS_EXTRACTED'] };
  }

  const unresolved = [
    ...new Set(
      tokens
        .filter((token) => token.derivation === 'UNKNOWN' || token.derivation === 'INFERRED')
        .map((token) => `STYLE_SOURCE_NOT_PROVEN_${token.source}`),
    ),
  ].sort();

  return unresolved.length > 0
    ? { domain: 'STYLES', state: 'PARTIAL', limitationCodes: unresolved }
    : { domain: 'STYLES', state: 'AVAILABLE', limitationCodes: [] };
}
