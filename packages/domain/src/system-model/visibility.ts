/**
 * Role projections for the system model.
 *
 * A reader without source visibility is meant to understand the system
 * without reading code. That means plain language and structure — not file
 * paths, symbol names or source excerpts. Such a reader sees every subject and
 * relationship, with its technical identity stripped: no technical name, no
 * evidence location or excerpt, and only allow-listed detail.
 */
import { isDirectRepositoryEvidence } from './claims';
import type {
  CanonicalSystemRelationship,
  CanonicalSystemSubject,
  SourceEvidenceRef,
} from './source.types';

export type RoleProjection = 'BUILDER' | 'REVIEWER' | 'OBSERVER';

const TECHNICAL_ROLES: ReadonlySet<RoleProjection> = new Set(['BUILDER', 'REVIEWER']);

export function seesSource(role: RoleProjection): boolean {
  return TECHNICAL_ROLES.has(role);
}

/** The subject as this role may see it. */
export function projectSubject(
  subject: CanonicalSystemSubject,
  role: RoleProjection,
): CanonicalSystemSubject {
  if (seesSource(role)) return subject;

  return {
    ...subject,
    technicalName: undefined,
    detail: plainDetail(subject.detail),
    evidence: subject.evidence.map((item) => projectEvidence(item, role)),
  };
}

/**
 * Detail keys a reader without source visibility may see.
 *
 * An allow-list, not a deny-list. Detail is populated by extractors, and an
 * extractor added next month will put whatever it knows in there — a file path,
 * a symbol name, an internal package. A deny-list would let each of those
 * through until someone noticed, which is the wrong direction for a field whose
 * whole risk is leaking technical identity to the wrong audience.
 */
const PLAIN_DETAIL_KEYS: ReadonlySet<string> = new Set([
  // What kind of navigation an edge is — a link, a redirect, a framework
  // binding. Any reader is entitled to know a page sends them somewhere else.
  'navigationKind',
  'routeKind',
  'method',
  'methods',
  'actor',
  'outcome',
  'stepCount',
  'completesAsynchronously',
  'asynchronous',
  'subjectType',
  'direction',
  'category',
  'integrationState',
  'configured',
  'serviceKind',
]);

function plainDetail(
  detail: CanonicalSystemSubject['detail'],
): CanonicalSystemSubject['detail'] {
  if (!detail) return undefined;

  const safe: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(detail)) {
    if (PLAIN_DETAIL_KEYS.has(key)) safe[key] = value;
  }

  return safe;
}

export function projectSubjects(
  subjects: readonly CanonicalSystemSubject[],
  role: RoleProjection,
): CanonicalSystemSubject[] {
  return subjects.map((subject) => projectSubject(subject, role));
}

/**
 * What a withheld label is replaced with.
 *
 * One sentence per origin, so a reader without source entitlement still knows
 * what kind of thing is behind a claim. Deliberately not "Evidence" alone: a
 * reference with no description reads as a claim nobody can characterise.
 */
const LABEL_WITHOUT_SOURCE: Readonly<Record<string, string>> = {
  REPOSITORY: 'Read from the analysed source',
  RUNTIME: 'Observed while the application was running',
  TEST: 'Recorded by a test',
  AUDIT: 'Recorded by an audit',
  QUALITY: 'Recorded by a quality check',
  DECLARATION: 'Stated by the builder',
  REVIEW_DECISION: 'Recorded in a review decision',
  EXTERNAL: 'Read from an external system',
  INFERENCE: 'Inferred from what was read',
  UNKNOWN: 'Recorded without a stated origin',
};

/**
 * Evidence as this role may see it.
 *
 * A reader without source visibility keeps the reference and its origin —
 * enough to know a claim is evidenced and to ask about it — without the path,
 * range or excerpt.
 *
 * The label goes with them. It reads like prose and is written by extractors,
 * and extractors write what they found into it: "Conditional branch on
 * `session.user.role === 'ADMIN'`", "`CheckoutForm` from `./forms`". Those are
 * the identifiers, flag names and permission checks `symbolName` is redacted
 * to withhold, arriving through a field nobody thought of as source. Replacing
 * it at this boundary fixes every producer at once, including the ones written
 * after this line, which auditing sixteen label strings would not.
 */
export function projectEvidence(
  evidence: SourceEvidenceRef,
  role: RoleProjection,
): SourceEvidenceRef {
  if (seesSource(role)) return evidence;

  return {
    ...evidence,
    label: LABEL_WITHOUT_SOURCE[evidence.origin] ?? LABEL_WITHOUT_SOURCE.UNKNOWN!,
    path: undefined,
    startLine: undefined,
    endLine: undefined,
    symbolName: undefined,
    excerptRedacted: undefined,
    // The location goes; the fact that there is one stays, so a claim keeps
    // resolving as source-backed for a reader who may not see where.
    sourceBacked: isDirectRepositoryEvidence(evidence),
  };
}

/** Relationships between subjects this role can see. */
export function projectRelationships(
  relationships: readonly CanonicalSystemRelationship[],
  visibleSubjectIds: ReadonlySet<string>,
  role: RoleProjection,
): CanonicalSystemRelationship[] {
  return relationships
    .filter((relationship) => {
      if (!visibleSubjectIds.has(relationship.sourceSubjectId)) return false;
      if (relationship.targetSubjectId) return visibleSubjectIds.has(relationship.targetSubjectId);
      return true;
    })
    .map((relationship) => ({
      ...relationship,
      // Detail is populated by extractors and an extractor added next month
      // will put whatever it knows in there. It goes through the same
      // allow-list a subject's does, for the same reason: a deny-list would
      // let each new key through until somebody noticed.
      detail: seesSource(role) ? relationship.detail : plainDetail(relationship.detail),
      evidence: relationship.evidence.map((item) => projectEvidence(item, role)),
    }));
}

/**
 * The label to use when a preview is source-derived.
 *
 * Exact wording, used verbatim wherever a structural preview is shown, so a
 * reader never mistakes a diagram for a screenshot of the running system.
 */
export const SOURCE_DERIVED_PREVIEW_LABEL =
  'Source-derived structural preview – not a runtime screenshot';
