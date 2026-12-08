/**
 * The whole gap analysis, in one pass over one snapshot.
 *
 * Six analyzers run, and then three things happen to what they produced, in
 * this order and for this reason:
 *
 * 1. **Identity.** Every candidate gets a fingerprint built the same way, from
 *    what it is about rather than from what it says. Analyzers do not mint
 *    their own, because two of them reporting the same missing action from
 *    different angles must produce one row.
 * 2. **Classification.** Each candidate's proposal is capped by what its
 *    subcategory is allowed to claim, and then demoted by the coverage it
 *    depends on. This is the only place a classification is decided, so no
 *    analyzer can promote a guess to a defect by writing a confident sentence.
 * 3. **Bounding.** The set is cut to its limit in a deterministic order, and
 *    says so. A truncated set that reported itself as complete would let a
 *    reader conclude the rest of the application is clean.
 *
 * Coverage is the input that makes step 2 possible and the output of step 0 —
 * reconciliation and duplication coverage come from tallies the analyzers
 * themselves produce. So the analyzers run first, coverage is resolved from
 * what they found, and only then is anything classified.
 */
import {
  GAP_ANALYSIS_LIMIT_DEFAULTS,
  GAP_ANALYZER_ID,
  GAP_ANALYZER_VERSION,
  type GapAnalysisInput,
  type GapAnalysisResult,
  type GapCandidate,
} from './types';
import type { GapFindingDto, KnowledgeDomainCoverage } from '@procli/contracts';
import {
  gapFingerprint,
  resolveClassification,
  resolveGapsCoverage,
  rootCauseFingerprint,
} from '@procli/domain/application-knowledge';

import { buildGapGraphIndex, routePatternOf } from './graph-index';
import { detectBrokenReferences } from './broken-references';
import { detectBrokenExperiences } from './broken-experience';
import { assessReachability, reachabilityCandidates } from './reachability';
import { reconcileFrontendAndBackend } from './reconciliation';
import { reconciliationCandidates } from './reconciliation-findings';
import { detectMissingStates } from './missing-states';
import { detectDuplication } from './duplication';
import { duplicationCandidates } from './duplication-findings';
import { impactExplanation } from './wording';

/** Said when the analysis stopped on its own bound rather than on its input. */
export const GAP_ANALYSIS_TRUNCATED_LIMITATION = 'GAP_ANALYSIS_STOPPED_AT_ITS_LIMIT';

export function analyseGapsForSnapshot(input: GapAnalysisInput): GapAnalysisResult {
  const limits = { ...GAP_ANALYSIS_LIMIT_DEFAULTS, ...input.limits };

  const index = buildGapGraphIndex({
    subjects: input.subjects,
    relationships: input.relationships,
  });

  const screensById = new Map(input.experience.screens.map((screen) => [screen.id, screen]));
  const screensByRoute = new Map(
    input.experience.screens.map((screen) => [screen.routeSubjectId, screen]),
  );

  const routeNameOf = (routeSubjectId: string): string =>
    screensByRoute.get(routeSubjectId)?.humanName ??
    index.subjectsById.get(routeSubjectId)?.humanName ??
    routeSubjectId;

  const routePatternFor = (routeSubjectId: string): string | undefined => {
    const screen = screensByRoute.get(routeSubjectId);
    if (screen?.routePattern) return screen.routePattern;
    const subject = index.subjectsById.get(routeSubjectId);
    return subject ? routePatternOf(subject) : undefined;
  };

  /**
   * The route a subject sits on.
   *
   * Walked upwards through containment rather than guessed from a path: a
   * component's file living under `app/checkout/` does not put it on the
   * checkout route, and reading the file system that way is exactly the
   * inference this product refuses to make elsewhere.
   */
  const routeOfSubject = (subjectId: string): string | undefined => {
    if (screensByRoute.has(subjectId)) return subjectId;

    const seen = new Set<string>();
    let queue = [subjectId];

    // Bounded: a containment chain longer than this is a cycle or a graph this
    // lookup has no business walking.
    for (let depth = 0; depth < 8 && queue.length > 0; depth += 1) {
      const next: string[] = [];

      for (const current of queue) {
        if (seen.has(current)) continue;
        seen.add(current);

        for (const relationship of index.incoming.get(current) ?? []) {
          const owner = relationship.sourceSubjectId;
          if (screensByRoute.has(owner)) return owner;
          const subject = index.subjectsById.get(owner);
          if (subject?.subjectType === 'ROUTE') return owner;
          next.push(owner);
        }
      }

      queue = next;
    }

    return undefined;
  };

  /* ------------------------------------------------------------ analyzers */

  const reconciliation = reconcileFrontendAndBackend({
    index,
    subjects: input.subjects,
    experience: input.experience,
    dataFlows: input.dataFlows,
    pages: input.pages,
    screensByRoute,
    limit: limits.reconciliation,
  });

  const duplication = detectDuplication({
    index,
    routeNameOf,
    subjects: input.subjects,
    dataFlows: input.dataFlows,
    pages: input.pages,
    blockLimit: limits.duplicationBlock,
    candidateLimit: limits.duplicationCandidates,
  });

  // Coverage is resolved here rather than passed in, because two of its nine
  // domains are the two analyzers above. Classification reads it, so nothing
  // may be classified before this line.
  const coverage = resolveGapsCoverage({
    base: input.baseCoverage,
    reconciliation: { eligible: reconciliation.eligible, reconciled: reconciliation.reconciled },
    duplication: { eligible: duplication.eligible, compared: duplication.compared },
  });

  const reachability = assessReachability({
    experience: input.experience,
    coverage,
    maxNodes: limits.reachabilityNodes,
  });

  const candidates: GapCandidate[] = [
    ...detectBrokenReferences({
      index,
      relationships: input.relationships,
      subjects: input.subjects,
      routeSubjectIdOf: routeOfSubject,
      routePatternFor,
    }),
    ...reachabilityCandidates({ experience: input.experience, reachability, screensById }),
    ...detectBrokenExperiences({
      experience: input.experience,
      dataFlows: input.dataFlows,
      screensById,
    }),
    ...reconciliationCandidates({
      records: reconciliation.records,
      dataFlows: input.dataFlows,
      routeNameOf,
    }),
    ...detectMissingStates({
      experience: input.experience,
      dataFlows: input.dataFlows,
      pages: input.pages,
      coverage,
    }),
    ...duplicationCandidates({ candidates: duplication.candidates, routeNameOf }),
  ];

  /* ------------------------------------------------- identity and grading */

  const findings = finalize({
    candidates,
    coverage,
    snapshotId: input.snapshotId,
    limit: limits.findings,
  });

  const truncated =
    findings.truncated || reconciliation.truncated || duplication.truncated;

  return {
    findings: findings.findings,
    reconciliation: reconciliation.records,
    duplication: duplication.candidates,
    coverage,
    reconciliationTally: {
      eligible: reconciliation.eligible,
      reconciled: reconciliation.reconciled,
    },
    duplicationTally: { eligible: duplication.eligible, compared: duplication.compared },
    truncated,
    limitationCodes: truncated ? [GAP_ANALYSIS_TRUNCATED_LIMITATION] : [],
    analyzerId: GAP_ANALYZER_ID,
    analyzerVersion: GAP_ANALYZER_VERSION,
  };
}

/**
 * Candidates turned into findings.
 *
 * De-duplicated by fingerprint: two analyzers reaching the same conclusion
 * about the same subjects produce one finding, and their impacts are merged
 * rather than one of them being dropped. That merge is what makes a missing
 * server action reported from the relationship graph and from the interaction
 * list into one row with both sets of impacts on it.
 */
function finalize(input: {
  readonly candidates: readonly GapCandidate[];
  readonly coverage: readonly KnowledgeDomainCoverage[];
  readonly snapshotId: string;
  readonly limit: number;
}): { findings: GapFindingDto[]; truncated: boolean } {
  const byFingerprint = new Map<string, GapFindingDto>();

  for (const candidate of input.candidates) {
    const fingerprint = gapFingerprint({
      category: candidate.category,
      subcategory: candidate.subcategory,
      subjectKeys: candidate.identityKeys,
    });

    const { classification, limitationCodes } = resolveClassification({
      subcategory: candidate.subcategory,
      proposed: candidate.proposedClassification,
      requiredCoverage: candidate.requiredCoverage,
      coverage: input.coverage,
    });

    const existing = byFingerprint.get(fingerprint);

    if (existing) {
      const merged = [...new Set([...existing.requiredCoverage, ...candidate.requiredCoverage])];

      byFingerprint.set(fingerprint, {
        ...existing,
        impacts: mergeImpacts(existing.impacts, candidate.impacts),
        evidence: [...existing.evidence, ...candidate.evidence],
        relatedSubjects: [...existing.relatedSubjects, ...candidate.relatedSubjects],
        // The weaker of the two, and the union of what they rest on. Keeping
        // the first one's classification while absorbing the second one's
        // limitation codes produced a `CONFIRMED_DEFECT` carrying
        // `<DOMAIN>_NOT_COVERED` — a claim that proves something and admits in
        // the same breath that it could not look.
        ...weaker(existing, {
          classification,
          requiredCoverage: merged,
        }),
        limitationCodes: [
          ...new Set([...existing.limitationCodes, ...candidate.limitationCodes, ...limitationCodes]),
        ],
      });
      continue;
    }

    byFingerprint.set(fingerprint, {
      // The id is the fingerprint, scoped to the snapshot. There is no second
      // identity: an id that differed from the fingerprint would be one more
      // thing for annotations, comparison and grouping to disagree about.
      id: `${input.snapshotId}:${fingerprint}`,
      fingerprint,
      rootCauseFingerprint: rootCauseFingerprint({
        causeFamily: candidate.causeFamily,
        causeSubjectKey: candidate.causeSubjectKey,
      }),
      category: candidate.category,
      subcategory: candidate.subcategory,
      classification,
      derivation: candidate.derivation,
      confidence: candidate.confidence,
      primarySubject: candidate.primarySubject,
      relatedSubjects: candidate.relatedSubjects,
      impacts: candidate.impacts,
      evidence: candidate.evidence,
      title: candidate.title,
      explanation: candidate.explanation,
      // Defaulted rather than left absent, so the projection always has a
      // source-free pair to serve and never falls back to the quoting one.
      plainTitle: candidate.plainTitle ?? candidate.title,
      plainExplanation: candidate.plainExplanation ?? candidate.explanation,
      technicalExplanation: candidate.technicalExplanation,
      // The counted half is added after every merge, below. Composing it here
      // meant a finding two analyzers contributed to said "reaches 1 route"
      // above a list of three — the sentence and the list disagreeing about
      // the same finding, which is the one thing a reader checks.
      impactExplanation: candidate.impactExplanation,
      limitationCodes: [...new Set([...candidate.limitationCodes, ...limitationCodes])],
      firstSeenSnapshotId: input.snapshotId,
      lastSeenSnapshotId: input.snapshotId,
      // Never decided here. Lifecycle is a statement about two snapshots, and
      // this analysis has seen one. The read path sets it after comparing.
      lifecycle: 'UNAVAILABLE_FOR_COMPARISON',
      analyzerId: GAP_ANALYZER_ID,
      analyzerVersion: GAP_ANALYZER_VERSION,
      recommendation: candidate.recommendation,
      requiredCoverage: candidate.requiredCoverage,
      reconciliationId: candidate.reconciliationId,
      duplicationId: candidate.duplicationId,
    });
  }

  // The counted sentence, now that every merge has happened. A finding two
  // analyzers contributed to has both sets of impacts by this point, so the
  // prose and the list describe the same thing.
  const counted = [...byFingerprint.values()].map((finding) => ({
    ...finding,
    impactExplanation: `${finding.impactExplanation} ${impactExplanation({
      routes: finding.impacts.filter((impact) => impact.kind === 'ROUTE').length,
      journeys: finding.impacts.filter((impact) => impact.kind === 'JOURNEY').length,
      flows: finding.impacts.filter((impact) => impact.kind === 'DATA_FLOW').length,
      elements: finding.impacts.filter((impact) => impact.kind === 'PAGE_ELEMENT').length,
    })}`,
  }));

  // Sorted by fingerprint before the cut, so the same snapshot keeps the same
  // findings twice. Sorting by impact here would look kinder and would make
  // the boundary move whenever an impact count changed.
  const ordered = counted.sort((left, right) =>
    left.fingerprint < right.fingerprint ? -1 : 1,
  );

  return {
    findings: ordered.slice(0, input.limit),
    truncated: ordered.length > input.limit,
  };
}

/**
 * The weaker classification of a merge, with what both sides rest on.
 *
 * Only ever downwards. Two analyzers reaching one conclusion may disagree
 * about how strongly it is established — one read a domain that was fully
 * covered and the other did not — and the honest answer is the more cautious
 * of the two.
 */
function weaker(
  existing: Pick<GapFindingDto, 'classification' | 'requiredCoverage'>,
  incoming: Pick<GapFindingDto, 'classification' | 'requiredCoverage'>,
): Pick<GapFindingDto, 'classification' | 'requiredCoverage'> {
  const strength: Record<GapFindingDto['classification'], number> = {
    CONFIRMED_DEFECT: 3,
    PROBABLE_CONCERN: 2,
    INFORMATIONAL: 1,
    ANALYSIS_LIMITATION: 0,
  };

  return {
    classification:
      strength[incoming.classification] < strength[existing.classification]
        ? incoming.classification
        : existing.classification,
    requiredCoverage: incoming.requiredCoverage,
  };
}

function mergeImpacts(
  left: readonly GapFindingDto['impacts'][number][],
  right: readonly GapFindingDto['impacts'][number][],
): GapFindingDto['impacts'] {
  const byId = new Map(left.map((impact) => [`${impact.kind}:${impact.id}`, impact]));
  for (const impact of right) byId.set(`${impact.kind}:${impact.id}`, impact);

  return [...byId.values()].sort((first, second) =>
    `${first.kind}:${first.id}` < `${second.kind}:${second.id}` ? -1 : 1,
  );
}
