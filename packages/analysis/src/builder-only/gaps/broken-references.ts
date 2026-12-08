/**
 * References the source makes that the source does not honour.
 *
 * This is the only analyzer in the folder allowed to start from
 * `CONFIRMED_DEFECT`, and the reason is narrow: every case it reports is one
 * where the extractor *followed* a reference and arrived at nothing. That is
 * different in kind from a reference it could not follow, which is the much
 * larger set and which this analyzer deliberately ignores.
 *
 * The distinction is drawn upstream, in the canonical model's broken-reference
 * codes, and read here rather than re-derived. If it were re-derived, two
 * places would decide what "broken" means and the interface would eventually
 * show a reference as broken on one screen and unknown on another.
 *
 * Two cases are found here rather than upstream, because they are properties
 * of the model as a whole rather than of any one edge:
 *
 * - An edge that resolved to an id no subject carries. The extractor was sure
 *   and the thing is not there — a contradiction inside the model.
 * - Two routes claiming the same address and method. Both cannot answer it,
 *   and which one does is decided by a framework's file ordering rather than
 *   by anything a reader can see.
 */
import type { EvidenceRef, GapSubcategory, SystemRelationshipType } from '@procli/contracts';
import { toKnowledgeEvidenceRef } from '@procli/domain/application-knowledge';
import { unresolvedKey } from '@procli/domain/application-knowledge';
import type {
  CanonicalSystemRelationship,
  CanonicalSystemSubject,
} from '@procli/domain/system-model';

import {
  answersAnAddress,
  isKnownBroken,
  methodsOf,
  normalizeRoutePattern,
  routePatternOf,
  type GapGraphIndex,
} from './graph-index';
import type { GapCandidate } from './types';
import {
  brokenReferenceExplanation,
  brokenReferencePlainExplanation,
  investigationNote,
} from './wording';

/**
 * What kind of broken reference each relationship type is.
 *
 * Mapped rather than described generically, because "broken link" and "the
 * server action this form submits to does not exist" send a reader to two
 * different places, and only one of them is the reader's own page.
 */
const BY_RELATIONSHIP: Partial<Record<SystemRelationshipType, GapSubcategory>> = {
  NAVIGATES: 'LINK_TO_MISSING_ROUTE',
  REDIRECTS: 'REDIRECT_TO_MISSING_ROUTE',
  IMPORTS: 'MISSING_IMPORT_TARGET',
  EXPORTS: 'MISSING_IMPORT_TARGET',
  SUBMITS: 'FORM_ACTION_TARGET_MISSING',
  INVOKES: 'SERVER_ACTION_MISSING',
  HANDLES: 'ROUTE_HANDLER_MISSING',
  CALLS: 'INTERNAL_API_TARGET_MISSING',
};

/** What each subcategory calls the thing that is missing, in a reader's words. */
const WHAT_IT_NAMES: Partial<Record<GapSubcategory, string>> = {
  LINK_TO_MISSING_ROUTE: 'a page',
  REDIRECT_TO_MISSING_ROUTE: 'a page to send the visitor to',
  MISSING_IMPORT_TARGET: 'a module',
  FORM_ACTION_TARGET_MISSING: 'somewhere to send the form',
  SERVER_ACTION_MISSING: 'a server action',
  ROUTE_HANDLER_MISSING: 'the code that answers this address',
  INTERNAL_API_TARGET_MISSING: 'an endpoint inside this application',
  JOURNEY_TRANSITION_TARGET_MISSING: 'the next screen',
  DATA_FLOW_SUBJECT_MISSING: 'the step that handles this data',
  REMOVED_SUBJECT_STILL_REFERENCED: 'something that is no longer here',
};

function evidenceOf(relationship: CanonicalSystemRelationship): EvidenceRef[] {
  return relationship.evidence.map(toKnowledgeEvidenceRef);
}

function nameOf(index: GapGraphIndex, subjectId: string): string {
  return index.subjectsById.get(subjectId)?.humanName ?? 'Something in this application';
}

/**
 * What the reference was reaching for, as a reader should see it.
 *
 * The unresolved literal when there is one; otherwise the id, which is what a
 * dangling edge carries. Never invented, and never left blank — a broken
 * reference with no target on screen is unreadable.
 */
function targetLabel(relationship: CanonicalSystemRelationship): string {
  return relationship.unresolvedTargetRef ?? relationship.targetSubjectId ?? 'an unnamed target';
}

function candidateFor(input: {
  readonly relationship: CanonicalSystemRelationship;
  readonly subcategory: GapSubcategory;
  readonly index: GapGraphIndex;
  readonly routeSubjectIdOf: (subjectId: string) => string | undefined;
  readonly routePatternFor: (routeSubjectId: string) => string | undefined;
}): GapCandidate {
  const { relationship, subcategory, index } = input;
  const fromName = nameOf(index, relationship.sourceSubjectId);
  const target = targetLabel(relationship);
  const routeSubjectId = input.routeSubjectIdOf(relationship.sourceSubjectId);

  return {
    category: 'BROKEN_REFERENCE',
    subcategory,
    proposedClassification: 'CONFIRMED_DEFECT',
    derivation: 'BROKEN',
    // One, and stated as one. The extractor established both ends of this: the
    // reference exists and the destination does not. There is nothing left for
    // a confidence below one to express.
    confidence: 1,
    primarySubject: {
      relationshipId: relationship.id,
      subjectId: relationship.sourceSubjectId,
      kind: relationship.relationshipType,
      humanName: fromName,
      unresolvedTarget: relationship.unresolvedTargetRef,
    },
    relatedSubjects: [],
    impacts: routeSubjectId
      ? [
          {
            kind: 'ROUTE',
            id: routeSubjectId,
            humanName: nameOf(index, routeSubjectId),
            routeSubjectId,
            routePattern: input.routePatternFor(routeSubjectId),
          },
        ]
      : [],
    evidence: evidenceOf(relationship),
    title: `${fromName} points at “${target}”, which is not in this commit`,
    explanation: brokenReferenceExplanation({
      fromName,
      whatItNames: WHAT_IT_NAMES[subcategory] ?? 'something',
      target,
    }),
    // The target is a literal the source wrote — a module path, an address, a
    // symbol. It is the most useful part of this finding and the part a reader
    // without source entitlement may not have, so the claim is composed a
    // second time without it rather than edited afterwards.
    plainTitle: `${fromName} points at ${WHAT_IT_NAMES[subcategory] ?? 'something'} that is not in this commit`,
    plainExplanation: brokenReferencePlainExplanation({
      fromName,
      whatItNames: WHAT_IT_NAMES[subcategory] ?? 'something',
    }),
    technicalExplanation:
      `A ${relationship.relationshipType} relationship from \`${relationship.sourceSubjectId}\` ` +
      `resolves to “${target}”, and no subject in this snapshot provides it.`,
    impactExplanation:
      'Anyone who reaches this point in the application is taken to something that is not there.',
    limitationCodes: [...relationship.limitationCodes],
    requiredCoverage: ['ROUTES'],
    causeFamily: 'MISSING_TARGET',
    causeSubjectKey: relationship.targetSubjectId ?? unresolvedKey(target),
    identityKeys: [relationship.sourceSubjectId, relationship.targetSubjectId ?? unresolvedKey(target)],
    recommendation: investigationNote(`the place that names “${target}”`),
  };
}

export interface BrokenReferenceInput {
  readonly index: GapGraphIndex;
  readonly relationships: readonly CanonicalSystemRelationship[];
  readonly subjects: readonly CanonicalSystemSubject[];
  /** The route a subject sits on, where one was established. */
  readonly routeSubjectIdOf: (subjectId: string) => string | undefined;
  readonly routePatternFor: (routeSubjectId: string) => string | undefined;
}

export function detectBrokenReferences(input: BrokenReferenceInput): GapCandidate[] {
  const candidates: GapCandidate[] = [];

  for (const relationship of input.relationships) {
    const dangling =
      relationship.targetSubjectId !== undefined &&
      !input.index.subjectsById.has(relationship.targetSubjectId);

    if (!isKnownBroken(relationship) && !dangling) continue;

    // A dangling edge is its own subcategory whatever its type: the point is
    // not what kind of reference it was, it is that the model contains an
    // identity nothing provides. That is a different conversation from a link
    // to a page somebody deleted.
    const subcategory = dangling
      ? 'REMOVED_SUBJECT_STILL_REFERENCED'
      : (BY_RELATIONSHIP[relationship.relationshipType] ?? 'CONTRADICTORY_RELATIONSHIP');

    candidates.push(
      candidateFor({
        relationship,
        subcategory,
        index: input.index,
        routeSubjectIdOf: input.routeSubjectIdOf,
        routePatternFor: input.routePatternFor,
      }),
    );
  }

  candidates.push(...detectDuplicateRouteOwnership(input));
  candidates.push(...detectContradictoryBindings(input));

  return candidates;
}

/**
 * Two routes claiming one address.
 *
 * Scoped to one application, because two applications in a monorepo answering
 * `/health` is normal and reporting it would bury the real case. Within one
 * application it is a genuine contradiction: both files declare the same
 * address and the same method, and which one answers is decided by the
 * framework's own ordering rather than by anything a reader can see in either
 * file.
 *
 * Dynamic segments are normalized first, so `/orders/[id]` and
 * `/orders/[orderId]` are recognised as the same address. That is the case
 * this exists to catch — two people adding the same page under different
 * parameter names is far more common than two people writing the same literal.
 */
function detectDuplicateRouteOwnership(input: BrokenReferenceInput): GapCandidate[] {
  const byAddress = new Map<string, CanonicalSystemSubject[]>();

  for (const subject of input.subjects) {
    // Layouts carry a pattern and answer nothing. Comparing them against the
    // pages inside them would report every page in the application as
    // competing with its own frame.
    if (!answersAnAddress(subject)) continue;

    const pattern = routePatternOf(subject);
    if (!pattern) continue;

    // No established owner, no comparison. Two applications in a monorepo
    // both declaring `/health` is normal, and grouping every unowned route
    // under one empty key reported exactly that as a confirmed conflict —
    // the case the comment above says must not be reported.
    const owner = input.index.ownerOf.get(subject.id);
    if (owner === undefined) continue;

    const methods = methodsOf(subject);
    // A route with no stated method is compared under one key rather than
    // against every method: claiming it collides with a POST handler would be
    // asserting a method the source never named.
    const methodKey = methods.length > 0 ? methods.join('+') : 'ANY';
    const key = `${owner}::${normalizeRoutePattern(pattern)}::${methodKey}`;

    const existing = byAddress.get(key);
    if (existing) existing.push(subject);
    else byAddress.set(key, [subject]);
  }

  const candidates: GapCandidate[] = [];

  for (const [key, subjects] of byAddress) {
    if (subjects.length < 2) continue;

    const sorted = [...subjects].sort((left, right) => (left.id < right.id ? -1 : 1));
    const primary = sorted[0] as CanonicalSystemSubject;
    const address = routePatternOf(primary) ?? key;

    candidates.push({
      category: 'BROKEN_REFERENCE',
      subcategory: 'DUPLICATE_ROUTE_OWNERSHIP',
      proposedClassification: 'CONFIRMED_DEFECT',
      derivation: 'PROVEN',
      confidence: 1,
      primarySubject: {
        subjectId: primary.id,
        kind: 'ROUTE',
        humanName: primary.humanName,
      },
      relatedSubjects: sorted.slice(1).map((subject) => ({
        subjectId: subject.id,
        kind: 'ROUTE',
        humanName: subject.humanName,
      })),
      impacts: sorted.map((subject) => ({
        kind: 'ROUTE' as const,
        id: subject.id,
        humanName: subject.humanName,
        routeSubjectId: subject.id,
        routePattern: routePatternOf(subject),
      })),
      evidence: sorted.flatMap((subject) => subject.evidence.map(toKnowledgeEvidenceRef)),
      title: `${String(sorted.length)} places in this application claim the address ${address}`,
      explanation:
        `More than one part of this application declares the address ${address}. ` +
        'Only one of them can answer a visitor, and which one does is decided by the framework rather than by anything written in either file.',
      technicalExplanation:
        `Route subjects ${sorted.map((subject) => `\`${subject.id}\``).join(', ')} normalize to the same pattern and method.`,
      impactExplanation:
        'A visitor reaching this address gets one of these and never the other, and the one they get can change when files move.',
      limitationCodes: [],
      requiredCoverage: ['ROUTES'],
      causeFamily: 'DUPLICATE_ADDRESS',
      causeSubjectKey: key,
      identityKeys: sorted.map((subject) => subject.id),
      recommendation: investigationNote(`the files declaring ${address}`),
    });
  }

  return candidates;
}

/**
 * One subject bound to two different things where only one binding can hold.
 *
 * `HANDLES` and `SUBMITS` are single-valued in every framework this supports:
 * an address has one handler, a form has one action. Two resolved edges of
 * either kind from the same subject means the model holds two answers to a
 * question with one answer, and at least one of them is wrong.
 *
 * `CALLS`, `IMPORTS` and the rest are deliberately not checked: a subject
 * calling three services is a subject calling three services.
 */
const SINGLE_VALUED: readonly SystemRelationshipType[] = ['HANDLES', 'SUBMITS'];

function detectContradictoryBindings(input: BrokenReferenceInput): GapCandidate[] {
  const candidates: GapCandidate[] = [];

  for (const [sourceId, relationships] of input.index.outgoing) {
    for (const type of SINGLE_VALUED) {
      const resolved = relationships.filter(
        (relationship) =>
          relationship.relationshipType === type && relationship.targetSubjectId !== undefined,
      );

      const targets = [...new Set(resolved.map((relationship) => relationship.targetSubjectId))];
      if (targets.length < 2) continue;

      const fromName = nameOf(input.index, sourceId);

      candidates.push({
        category: 'BROKEN_REFERENCE',
        subcategory: 'CONTRADICTORY_RELATIONSHIP',
        proposedClassification: 'CONFIRMED_DEFECT',
        derivation: 'BROKEN',
        confidence: 1,
        primarySubject: { subjectId: sourceId, kind: type, humanName: fromName },
        relatedSubjects: targets.map((targetId) => ({
          subjectId: targetId,
          kind: type,
          humanName: nameOf(input.index, targetId as string),
        })),
        impacts: [],
        evidence: resolved.flatMap(evidenceOf),
        title: `${fromName} is wired to ${String(targets.length)} different targets where only one can apply`,
        explanation:
          `The source states more than one ${type === 'HANDLES' ? 'handler for this address' : 'destination for this form'}. ` +
          'Both cannot be true at once, so at least one of them is not what actually happens.',
        technicalExplanation: `\`${sourceId}\` has ${String(targets.length)} resolved ${type} relationships.`,
        impactExplanation:
          'Which one applies is not decided by anything visible in the source, so the behaviour here cannot be read off the code.',
        limitationCodes: [],
        requiredCoverage: ['ROUTES', 'ACTIONS'],
        causeFamily: 'CONTRADICTORY_BINDING',
        causeSubjectKey: `${sourceId}::${type}`,
        identityKeys: [sourceId, type, ...targets.map((target) => target as string)],
        recommendation: investigationNote(fromName),
      });
    }
  }

  return candidates;
}
