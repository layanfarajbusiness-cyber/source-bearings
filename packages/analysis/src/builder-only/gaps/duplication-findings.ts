/**
 * Duplication candidates, as findings.
 *
 * Only three of the five classifications produce one. `INTENTIONAL_REUSE` is
 * shown in the duplication comparison and never filed — a shared component
 * being shared is not a problem, and putting it in somebody's queue would
 * teach them that the queue is noise. `UNAVAILABLE` produces nothing because
 * there is nothing to say.
 *
 * None of the three is a confirmed defect, including the exact one. What is
 * confirmed about an exact duplicate is the *duplication* — Procli is certain
 * these two are the same — and that certainty is carried on the duplication
 * candidate rather than promoted into a claim that something is wrong. Two
 * identical validation schemas are a fact; whether they should be one is a
 * decision only the people who wrote them can make, and filing it beside a
 * checkout journey that cannot complete would misdirect the reader told to
 * start with both.
 */
import type { DuplicationCandidateDto, GapImpactDto, GapSubcategory } from '@procli/contracts';

import type { GapCandidate } from './types';
import { investigationNote, plural } from './wording';

const SUBCATEGORY: Partial<Record<DuplicationCandidateDto['classification'], GapSubcategory>> = {
  EXACT_DUPLICATE: 'EXACT_DUPLICATE',
  STRONG_DUPLICATE_CANDIDATE: 'STRONG_DUPLICATE_CANDIDATE',
  SIMILAR_PATTERN: 'SIMILAR_PATTERN',
};

const CATEGORY_NOUN: Readonly<Record<DuplicationCandidateDto['category'], string>> = {
  ROUTE_PATTERN: 'address',
  COMPONENT: 'component',
  PAGE_STRUCTURE: 'page structure',
  VISIBLE_ELEMENT_STRUCTURE: 'group of elements',
  VALIDATION_SCHEMA: 'set of validation rules',
  HANDLER: 'handler',
  SERVICE: 'service',
  TRANSFORMATION: 'transformation',
  DATA_MAPPING: 'field mapping',
  ERROR_MESSAGE: 'error message',
  ACCESS_RULE: 'access rule',
  API_CONTRACT: 'API contract',
  BUSINESS_RULE: 'business rule',
};

export function duplicationCandidates(input: {
  readonly candidates: readonly DuplicationCandidateDto[];
  readonly routeNameOf: (routeSubjectId: string) => string;
}): GapCandidate[] {
  const findings: GapCandidate[] = [];

  for (const candidate of input.candidates) {
    const subcategory = SUBCATEGORY[candidate.classification];
    if (!subcategory) continue;

    const [left, right] = candidate.members;
    if (!left || !right) continue;

    const noun = CATEGORY_NOUN[candidate.category];
    const routeIds = [...new Set([...left.routeSubjectIds, ...right.routeSubjectIds])];

    const impacts: GapImpactDto[] = routeIds.map((routeSubjectId) => ({
      kind: 'ROUTE',
      id: routeSubjectId,
      humanName: input.routeNameOf(routeSubjectId),
      routeSubjectId,
    }));

    const exact = candidate.classification === 'EXACT_DUPLICATE';

    findings.push({
      category: 'DUPLICATION',
      subcategory,
      proposedClassification:
        candidate.classification === 'SIMILAR_PATTERN' ? 'INFORMATIONAL' : 'PROBABLE_CONCERN',
      derivation: exact ? 'PROVEN' : 'INFERRED',
      confidence: candidate.confidence,
      primarySubject: {
        subjectId: left.subjectId,
        kind: candidate.category,
        humanName: left.humanName,
      },
      relatedSubjects: [
        { subjectId: right.subjectId, kind: candidate.category, humanName: right.humanName },
      ],
      impacts,
      evidence: [...left.evidence, ...right.evidence],
      title: exact
        ? `${left.humanName} and ${right.humanName} are the same ${noun}, defined twice`
        : `${left.humanName} and ${right.humanName} are a very similar ${noun}`,
      explanation: exact
        ? `These two are defined separately and their normalized structure is identical. ` +
          `They are not two references to one definition — each is written out on its own.`
        : `These two share ${Math.round(candidate.confidence * 100).toString()} per cent of their normalized structure. ` +
          `The differences below are real, and whether they are deliberate is not something the source says.`,
      technicalExplanation: `Duplication candidate \`${candidate.id}\` in category ${candidate.category} (${candidate.classification}).`,
      impactExplanation:
        routeIds.length > 0
          ? `A change made in one of these does not reach the ${plural(routeIds.length, 'route')} the other serves.`
          : 'A change made in one of these does not reach the other.',
      limitationCodes: [...candidate.limitationCodes],
      requiredCoverage: ['DUPLICATION'],
      causeFamily: 'DUPLICATION',
      // The pair, not the fingerprint. Two things duplicated in two ways — the
      // same handler body *and* the same field mapping — are one problem with
      // two pieces of evidence, and a cause key built from the fingerprint
      // would file them as two unrelated rows about the same two files.
      causeSubjectKey: [left.subjectId ?? left.humanName, right.subjectId ?? right.humanName]
        .sort()
        .join('::'),
      // The category is part of the identity. Without it a duplicated handler
      // body and a duplicated field mapping between the same two subjects had
      // the same fingerprint, so the second was merged into the first and
      // silently disappeared — which of the two survived depended on the order
      // the comparables happened to be built in.
      identityKeys: [
        candidate.category,
        left.subjectId ?? left.humanName,
        right.subjectId ?? right.humanName,
      ],
      duplicationId: candidate.id,
      recommendation: investigationNote(`${left.humanName} and ${right.humanName} side by side`),
    });
  }

  return findings;
}
