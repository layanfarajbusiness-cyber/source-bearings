/**
 * What Builder Only is allowed to claim it knows, per analysis domain.
 *
 * The interface shows nine domains. The System Model produces some of them
 * today and none of the rest, and the difference has to survive all the way to
 * the screen — because an empty Data Flow page and a Data Flow page for an
 * application with no data flow look exactly the same, and only one of them is
 * telling the truth.
 *
 * So coverage is derived rather than assumed. A Builder Only domain is only as
 * available as the System Model domain behind it, and a domain nothing extracts
 * at this model version starts `UNAVAILABLE` with a named reason rather than
 * `AVAILABLE` with nothing in it. Raising one of these is a deliberate act by
 * the workstream that makes it true.
 */
import { NOT_IMPLEMENTED_IN_MODEL_VERSION } from '@procli/contracts';
import type { KnowledgeDomain, KnowledgeDomainCoverage } from '@procli/contracts';

import { KNOWLEDGE_DOMAINS } from '@procli/contracts';
import type { SystemDomain, SystemDomainStatus, SystemModelBundle } from '../system-model';
import { combineCoverage } from './coverage-combine';
import { dataFlowCoverage, type DataFlowExtractionTally } from './data-flow/data-flow-knowledge';
import {
  duplicationCoverage,
  reconciliationCoverage,
  type DuplicationTally,
  type ReconciliationTally,
} from './gaps/gaps-coverage';

/**
 * What page reconstruction achieved for one snapshot.
 *
 * Two numbers rather than a state, because the interesting cases are ratios.
 * `eligible` is how many routes could have had a page rebuilt; `extracted` is
 * how many did. A budget-truncated run and a complete one differ only here,
 * and they must not look the same on screen.
 */
export interface PageExtractionTally {
  readonly eligible: number;
  readonly extracted: number;
}

export interface DomainCoverageOptions {
  /** Absent when nothing has reconstructed a page for this snapshot. */
  readonly pageExtraction?: PageExtractionTally;
  /** Absent when nothing has traced a data flow for this snapshot. */
  readonly dataFlowExtraction?: DataFlowExtractionTally;
  /** Absent when nothing has reconciled frontend and backend for this snapshot. */
  readonly reconciliationExtraction?: ReconciliationTally;
  /** Absent when nothing has compared subjects for duplication in this snapshot. */
  readonly duplicationExtraction?: DuplicationTally;
}

/**
 * The System Model domains each Builder Only domain rests on.
 *
 * A Builder Only domain is no stronger than the weakest domain it depends on:
 * journeys read subjects, relationships and journey extraction, so a journey
 * claim with unavailable relationships is not a partial journey, it is an
 * unknown one.
 *
 * The domains mapped to `null` are resolved after the ones above rather than
 * from a System Model domain of their own — page structure and styling from
 * the page extractor, states and journeys from the domains they rest on, data
 * flow from the flow extractor combined with both. Reconciliation and
 * duplication are resolved from the gap analysis, which runs after all of
 * them — and both stay unavailable, with a named reason, for a snapshot that
 * gap analysis never reached.
 */
const DOMAIN_SOURCES: Readonly<Record<KnowledgeDomain, readonly SystemDomain[] | null>> = {
  ROUTES: ['SUBJECTS', 'EXTRACTION'],
  // Page structure and styling come from the page-model extractor rather than
  // from a System Model domain, so they are resolved separately below.
  PAGE_STRUCTURE: null,
  STYLES: null,
  ACTIONS: ['RELATIONSHIPS'],
  // States and journeys rest on the domains above rather than on one of their
  // own, and are resolved after them.
  STATES: null,
  JOURNEYS: null,
  DATA_FLOW: null,
  // Both are resolved from the gap analysis's own tallies below.
  RECONCILIATION: null,
  DUPLICATION: null,
};

const WEAKEST_FIRST = ['UNAVAILABLE', 'PARTIAL', 'AVAILABLE'] as const;

function weakest(
  statuses: readonly SystemDomainStatus[],
): { state: KnowledgeDomainCoverage['state']; limitations: string[] } {
  let worst: KnowledgeDomainCoverage['state'] = 'AVAILABLE';
  const limitations: string[] = [];

  for (const status of statuses) {
    if (WEAKEST_FIRST.indexOf(status.availability) < WEAKEST_FIRST.indexOf(worst)) {
      worst = status.availability;
    }
    if (status.limitation && !limitations.includes(status.limitation)) {
      limitations.push(status.limitation);
    }
  }

  return { state: worst, limitations };
}

/** Domains answered by the page-model extractor rather than by the System Model. */
const PAGE_DOMAINS: readonly KnowledgeDomain[] = ['PAGE_STRUCTURE', 'STYLES'];

export const PAGE_MODEL_BUDGET_LIMITATION = 'PAGE_MODEL_NOT_EXTRACTED_WITHIN_BUDGET';
export const NO_PAGE_ROUTES_LIMITATION = 'NO_PAGE_ROUTES_IN_SNAPSHOT';

/**
 * Said when interactions were read from relationships alone.
 *
 * A control's label, the node it sits on and the branch it is rendered inside
 * all come from page reconstruction. Without it the interaction list is the
 * subset the relationship graph happens to carry, which is a real answer and a
 * smaller one than the application has.
 */
export const ACTIONS_WITHOUT_PAGES_LIMITATION =
  'INTERACTIONS_READ_FROM_RELATIONSHIPS_ONLY_WITHOUT_PAGE_RECONSTRUCTION';

/** Said when journeys rest on a domain that is itself incomplete. */
export const JOURNEYS_DEPEND_ON_LIMITATION = 'JOURNEY_ANALYSIS_IS_LIMITED_BY';

/** Said when data flows rest on a domain that is itself incomplete. */
export const DATA_FLOW_DEPENDS_ON_LIMITATION = 'DATA_FLOW_ANALYSIS_IS_LIMITED_BY';

/** Said when reconciliation rests on a domain that is itself incomplete. */
export const RECONCILIATION_DEPENDS_ON_LIMITATION = 'RECONCILIATION_ANALYSIS_IS_LIMITED_BY';

/** Said when duplication rests on a domain that is itself incomplete. */
export const DUPLICATION_DEPENDS_ON_LIMITATION = 'DUPLICATION_ANALYSIS_IS_LIMITED_BY';

/**
 * Said when there were pages to reconstruct and none was reconstructed.
 *
 * Distinct from "this model version does not do pages" and from "this snapshot
 * has no pages". All three render as an empty Page Structure section, and only
 * this one means something went wrong that somebody could fix.
 */
export const PAGE_MODEL_EXTRACTED_NOTHING_LIMITATION = 'PAGE_MODEL_EXTRACTED_NO_PAGES'

/**
 * What page reconstruction entitles the interface to claim.
 *
 * `AVAILABLE` requires that every route which could have had a page got one.
 * Anything less is `PARTIAL`, because a page set that is missing the route
 * somebody came to look at is not a complete page set — and a run that
 * extracted nothing stays `UNAVAILABLE` however many routes exist.
 *
 * A snapshot with no page routes at all is also `UNAVAILABLE` rather than
 * `AVAILABLE` over an empty set. "This application has no pages" and "nothing
 * here reconstructs pages" render identically, so the weaker claim is the one
 * that gets made.
 */
export function pageCoverage(
  domain: KnowledgeDomain,
  tally: PageExtractionTally | undefined,
): KnowledgeDomainCoverage {
  if (!tally || tally.eligible === 0 || tally.extracted === 0) {
    // Three different situations, three different codes. They were collapsed into
    // two, so a run that had routes to reconstruct and reconstructed none of them
    // reported `NOT_IMPLEMENTED_IN_MODEL_VERSION` — telling the reader Procli does
    // not do this yet, when Procli does do it and had just failed. One sends them
    // away, the other sends them to a bug report.
    const reason = !tally
      ? NOT_IMPLEMENTED_IN_MODEL_VERSION
      : tally.eligible === 0
        ? NO_PAGE_ROUTES_LIMITATION
        : PAGE_MODEL_EXTRACTED_NOTHING_LIMITATION;

    return { domain, state: 'UNAVAILABLE', limitationCodes: [reason] };
  }

  if (tally.extracted < tally.eligible) {
    return { domain, state: 'PARTIAL', limitationCodes: [PAGE_MODEL_BUDGET_LIMITATION] };
  }

  return { domain, state: 'AVAILABLE', limitationCodes: [] };
}

/**
 * Coverage for every Builder Only domain, in a fixed order.
 *
 * Fixed order matters more than it looks: this projection is compared between
 * snapshots and asserted byte-for-byte by the determinism gate, and an order
 * that depended on object-key iteration would make identical inputs produce
 * different output on a different engine.
 */
/**
 * The weaker of two coverage readings, keeping both sets of reasons.
 *
 * Shared with the gap analysis, which combines the same way over the two
 * domains it owns. One implementation rather than two, because two would
 * eventually disagree about whether a caveat survives a merge.
 */
const combine = combineCoverage;

export function projectDomainCoverage(
  bundle: SystemModelBundle,
  options: DomainCoverageOptions = {},
): KnowledgeDomainCoverage[] {
  const direct = (domain: KnowledgeDomain): KnowledgeDomainCoverage => {
    if (PAGE_DOMAINS.includes(domain)) return pageCoverage(domain, options.pageExtraction);

    const sources = DOMAIN_SOURCES[domain];

    if (sources === null) {
      return {
        domain,
        state: 'UNAVAILABLE' as const,
        limitationCodes: [NOT_IMPLEMENTED_IN_MODEL_VERSION],
      };
    }

    const { state, limitations } = weakest(sources.map((source) => bundle.domains[source]));

    return {
      domain,
      state,
      limitationCodes:
        state === 'AVAILABLE' ? limitations : [...new Set([...limitations, `${domain}_NOT_COVERED`])],
    };
  };

  const routes = direct('ROUTES');
  const pageStructure = pageCoverage('PAGE_STRUCTURE', options.pageExtraction);

  // Interactions come from the relationship graph and from reconstructed
  // pages. The relationship graph alone is a real answer and a smaller one
  // than the application has, so it never reads as complete on its own.
  const actions = combine(
    direct('ACTIONS'),
    { ...pageStructure, domain: 'ACTIONS' },
    'ACTIONS',
    ACTIONS_WITHOUT_PAGES_LIMITATION,
  );

  // States are branches in reconstructed pages plus framework state files, so
  // they are exactly as available as page reconstruction and the subjects that
  // carry the state files.
  const states = combine(
    { ...pageStructure, domain: 'STATES' },
    { ...routes, domain: 'STATES' },
    'STATES',
  );

  // A journey is screens, their states and the interactions between them. It
  // cannot be more established than the weakest of the three — a journey drawn
  // over partial interactions is a partial journey, not a complete one over
  // fewer screens.
  const journeys = combine(
    combine(
      { ...routes, domain: 'JOURNEYS' },
      { ...actions, domain: 'JOURNEYS' },
      'JOURNEYS',
      JOURNEYS_DEPEND_ON_LIMITATION,
    ),
    { ...states, domain: 'JOURNEYS' },
    'JOURNEYS',
    JOURNEYS_DEPEND_ON_LIMITATION,
  );

  // A flow is read out of source, but the *inputs* it starts from are read out
  // of reconstructed pages and the subjects it resolves against come from route
  // extraction. So a flow set is no stronger than the weakest of the three: a
  // complete set of flows over half the application's routes is a partial
  // answer, not a complete one over fewer pages.
  const dataFlow = combine(
    combine(
      dataFlowCoverage(options.dataFlowExtraction),
      { ...routes, domain: 'DATA_FLOW' },
      'DATA_FLOW',
      DATA_FLOW_DEPENDS_ON_LIMITATION,
    ),
    { ...pageStructure, domain: 'DATA_FLOW' },
    'DATA_FLOW',
    DATA_FLOW_DEPENDS_ON_LIMITATION,
  );

  // Reconciliation reads frontend requirements out of reconstructed pages and
  // backend capabilities out of route extraction, so it is no stronger than
  // either. A reconciliation set that looked complete over half the routes
  // would report "no backend accepts this field" about a backend nobody read.
  const reconciliation = combine(
    combine(
      reconciliationCoverage(options.reconciliationExtraction),
      { ...routes, domain: 'RECONCILIATION' },
      'RECONCILIATION',
      RECONCILIATION_DEPENDS_ON_LIMITATION,
    ),
    { ...pageStructure, domain: 'RECONCILIATION' },
    'RECONCILIATION',
    RECONCILIATION_DEPENDS_ON_LIMITATION,
  );

  // Duplication compares subjects, so it answers to subject extraction alone.
  // It deliberately does not answer to page reconstruction: two identical
  // validation schemas are duplicated whether or not anything rendered them.
  const duplication = combine(
    duplicationCoverage(options.duplicationExtraction),
    { ...routes, domain: 'DUPLICATION' },
    'DUPLICATION',
    DUPLICATION_DEPENDS_ON_LIMITATION,
  );

  const resolved: Partial<Record<KnowledgeDomain, KnowledgeDomainCoverage>> = {
    ROUTES: routes,
    ACTIONS: actions,
    STATES: states,
    JOURNEYS: journeys,
    DATA_FLOW: dataFlow,
    RECONCILIATION: reconciliation,
    DUPLICATION: duplication,
  };

  return KNOWLEDGE_DOMAINS.map((domain) => resolved[domain] ?? direct(domain));
}
