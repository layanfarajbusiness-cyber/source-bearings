/**
 * What the two domains this phase owns are entitled to claim.
 *
 * `RECONCILIATION` and `DUPLICATION` were both `UNAVAILABLE` with
 * "not implemented in model version 1.0.0" until this workstream landed. They
 * are raised here, and they are raised the same way every other domain is: by
 * a ratio of what could have been analysed to what was, so a run that hit its
 * bound cannot report itself as complete.
 *
 * The ratio matters more here than anywhere else in Builder Only, because both
 * domains produce *absences* as findings. "No frontend calls this endpoint"
 * rests entirely on having read the frontends, and a run that read half of
 * them would otherwise state as a fact about the application what is only a
 * fact about the run.
 */
import { KNOWLEDGE_DOMAINS, NOT_IMPLEMENTED_IN_MODEL_VERSION } from '@procli/contracts';
import type { KnowledgeDomain, KnowledgeDomainCoverage } from '@procli/contracts';

import { combineCoverage } from '../coverage-combine';

/**
 * The two "this rests on something weaker" codes, declared here rather than
 * imported from the coverage projection.
 *
 * The projection imports this module, so importing it back would be a cycle
 * for two string constants. They are asserted equal by the coverage tests, so
 * the duplication cannot drift silently.
 */
const RECONCILIATION_DEPENDS_ON = 'RECONCILIATION_ANALYSIS_IS_LIMITED_BY';
const DUPLICATION_DEPENDS_ON = 'DUPLICATION_ANALYSIS_IS_LIMITED_BY';

/**
 * What reconciliation achieved for one snapshot.
 *
 * `eligible` is how many frontend requirements and backend capabilities were
 * found; `reconciled` is how many were carried through matching. They differ
 * when the pass stopped on its bound, and the two cases must not look the same
 * on screen.
 */
export interface ReconciliationTally {
  readonly eligible: number;
  readonly reconciled: number;
}

/**
 * What duplication comparison achieved for one snapshot.
 *
 * `eligible` counts the subjects that entered a comparison block at all;
 * `compared` counts the ones that were actually compared against every other
 * member of their block. A bounded block compares a prefix of its members, and
 * the difference between the two numbers is exactly that shortfall.
 */
export interface DuplicationTally {
  readonly eligible: number;
  readonly compared: number;
}

export const RECONCILIATION_BUDGET_LIMITATION = 'RECONCILIATION_NOT_COMPLETED_WITHIN_BUDGET';
export const NO_RECONCILIATION_SUBJECTS_LIMITATION = 'NO_FRONTEND_OR_BACKEND_SUBJECTS_IN_SNAPSHOT';
export const RECONCILIATION_PRODUCED_NOTHING_LIMITATION = 'RECONCILIATION_PRODUCED_NO_RECORDS';

export const DUPLICATION_BUDGET_LIMITATION = 'DUPLICATION_NOT_COMPLETED_WITHIN_BUDGET';
export const NO_DUPLICATION_SUBJECTS_LIMITATION = 'NO_COMPARABLE_SUBJECTS_IN_SNAPSHOT';

export function reconciliationCoverage(
  tally: ReconciliationTally | undefined,
): KnowledgeDomainCoverage {
  if (!tally || tally.eligible === 0 || tally.reconciled === 0) {
    // Three situations, three codes. "Procli does not do this yet", "this
    // application has no frontends or backends to reconcile" and "the pass ran
    // and produced nothing" send a reader to three different places, and only
    // the third is a bug report.
    const reason = !tally
      ? NOT_IMPLEMENTED_IN_MODEL_VERSION
      : tally.eligible === 0
        ? NO_RECONCILIATION_SUBJECTS_LIMITATION
        : RECONCILIATION_PRODUCED_NOTHING_LIMITATION;

    return { domain: 'RECONCILIATION', state: 'UNAVAILABLE', limitationCodes: [reason] };
  }

  if (tally.reconciled < tally.eligible) {
    return {
      domain: 'RECONCILIATION',
      state: 'PARTIAL',
      limitationCodes: [RECONCILIATION_BUDGET_LIMITATION],
    };
  }

  return { domain: 'RECONCILIATION', state: 'AVAILABLE', limitationCodes: [] };
}

/**
 * Duplication's coverage.
 *
 * Unlike reconciliation, producing no candidates is a perfectly good outcome:
 * an application with no duplicated validation is not an application nobody
 * analysed. So `AVAILABLE` here means every comparable subject was compared,
 * whether or not anything came of it — the number that decides is `compared`
 * against `eligible`, never the number of candidates found.
 */
export function duplicationCoverage(
  tally: DuplicationTally | undefined,
): KnowledgeDomainCoverage {
  if (!tally) {
    return {
      domain: 'DUPLICATION',
      state: 'UNAVAILABLE',
      limitationCodes: [NOT_IMPLEMENTED_IN_MODEL_VERSION],
    };
  }

  if (tally.eligible === 0) {
    return {
      domain: 'DUPLICATION',
      state: 'UNAVAILABLE',
      limitationCodes: [NO_DUPLICATION_SUBJECTS_LIMITATION],
    };
  }

  if (tally.compared < tally.eligible) {
    return {
      domain: 'DUPLICATION',
      state: 'PARTIAL',
      limitationCodes: [DUPLICATION_BUDGET_LIMITATION],
    };
  }

  return { domain: 'DUPLICATION', state: 'AVAILABLE', limitationCodes: [] };
}

/**
 * The full nine-domain coverage list, with this phase's two filled in.
 *
 * The gap analysis needs coverage *while it classifies*, because a claim that
 * rests on an incompletely analysed domain is demoted rather than made. But
 * two of the nine domains are the analysis's own output, so it cannot simply
 * be handed a finished list. This takes the seven that are already settled and
 * resolves the remaining two from the tallies the analysis just produced.
 *
 * The same combination rule the rest of the coverage projection uses: a domain
 * is no stronger than the weakest domain it rests on. Reconciliation rests on
 * routes and on reconstructed pages, because a frontend requirement is read
 * out of a page and a backend capability out of a route. Duplication rests on
 * routes alone — two identical schemas are duplicated whether or not anything
 * rendered them.
 */
export function resolveGapsCoverage(input: {
  readonly base: readonly KnowledgeDomainCoverage[];
  readonly reconciliation?: ReconciliationTally;
  readonly duplication?: DuplicationTally;
}): KnowledgeDomainCoverage[] {
  const of = (domain: KnowledgeDomain): KnowledgeDomainCoverage =>
    input.base.find((entry) => entry.domain === domain) ?? {
      domain,
      state: 'UNAVAILABLE',
      limitationCodes: [NOT_IMPLEMENTED_IN_MODEL_VERSION],
    };

  const routes = of('ROUTES');
  const pageStructure = of('PAGE_STRUCTURE');

  const reconciliation = combineCoverage(
    combineCoverage(
      reconciliationCoverage(input.reconciliation),
      { ...routes, domain: 'RECONCILIATION' },
      'RECONCILIATION',
      RECONCILIATION_DEPENDS_ON,
    ),
    { ...pageStructure, domain: 'RECONCILIATION' },
    'RECONCILIATION',
    RECONCILIATION_DEPENDS_ON,
  );

  const duplication = combineCoverage(
    duplicationCoverage(input.duplication),
    { ...routes, domain: 'DUPLICATION' },
    'DUPLICATION',
    DUPLICATION_DEPENDS_ON,
  );

  return KNOWLEDGE_DOMAINS.map((domain) =>
    domain === 'RECONCILIATION'
      ? reconciliation
      : domain === 'DUPLICATION'
        ? duplication
        : of(domain),
  );
}
