/**
 * The canonical system model.
 *
 * One subject, many projections. A route shown on the route page, drawn as a
 * node on the architecture map and referenced by a journey step is the same
 * canonical subject in all three places — the workspace never creates a second
 * copy of a route for a second screen, because two copies drift and then
 * disagree in front of a reader.
 *
 * Every repository-derived subject carries the chain that produced it:
 * snapshot, file, content hash, source range or symbol, extractor and version,
 * derivation, confidence, limitations. A subject that cannot produce that chain
 * is not repository-derived, whatever it looks like.
 */

export type EvidenceOrigin =
  | 'REPOSITORY'
  | 'RUNTIME'
  | 'TEST'
  | 'AUDIT'
  | 'QUALITY'
  | 'DECLARATION'
  | 'REVIEW_DECISION'
  | 'EXTERNAL'
  | 'INFERENCE'
  | 'UNKNOWN';

export type Confidence = 'HIGH' | 'MEDIUM' | 'LOW' | 'UNKNOWN';

/**
 * The canonical vocabulary, imported rather than restated.
 *
 * These two lists used to be declared here as well as in `@procli/contracts`,
 * and nothing but discipline kept them equal. A drifted vocabulary fails
 * quietly — an extractor emits a family the contract cannot carry, the
 * projection has no branch for it, and a node that was genuinely found never
 * reaches the screen. There is now one declaration, and the domain re-exports
 * it so every existing importer of `@procli/domain/system-model` is unaffected.
 */
export {
  SYSTEM_RELATIONSHIP_TYPES,
  SYSTEM_SUBJECT_TYPES,
  RETIRED_RELATIONSHIP_TYPES,
  isSystemRelationshipType,
  isSystemSubjectType,
  migrateRelationshipType,
} from '@procli/contracts';
export type { SystemRelationshipType, SystemSubjectType } from '@procli/contracts';

import type { SystemRelationshipType, SystemSubjectType } from '@procli/contracts';

export type SubjectLifecycleState =
  | 'ACTIVE'
  | 'UNRESOLVED'
  | 'EXTERNAL'
  | 'DECLARED'
  | 'REMOVED'
  | 'SUPERSEDED'
  | 'STALE';

/** A pointer into the source that produced a claim. */
export interface SourceEvidenceRef {
  readonly id: string;
  readonly origin: EvidenceOrigin;
  /** What this evidence is, in words. */
  readonly label: string;
  readonly repositoryId?: string;
  readonly snapshotId?: string;
  readonly commitSha?: string;
  readonly path?: string;
  readonly contentHash?: string;
  readonly startLine?: number;
  readonly endLine?: number;
  readonly symbolName?: string;
  readonly symbolKind?: string;
  /** Redacted excerpt. A raw secret never travels in evidence. */
  readonly excerptRedacted?: string;
  readonly language?: string;
  readonly extractorId?: string;
  readonly extractorVersion?: string;
  readonly derivationVersion?: string;
  readonly confidence: Confidence;
  readonly limitationCodes: readonly string[];
  /** Runtime evidence is bound to the scenario that produced it. */
  readonly scenario?: {
    readonly environment?: string;
    readonly actor?: string;
    readonly observedAt?: string;
  };
  /** True when the evidence belongs to a snapshot other than the selected one. */
  readonly foreignSnapshot?: boolean;
  /** True when integrity could not be verified. */
  readonly invalid?: boolean;
  /**
   * True when this evidence is pinned to a place in the source, whether or not
   * that place is visible to the reader.
   *
   * A projection for a reader without source visibility removes the path,
   * range and excerpt — but the claim behind them is still source-backed, and
   * it has to keep resolving as supported. Without this flag the removal itself
   * downgrades every claim to unresolved, which would tell that reader that nothing in the
   * system is evidenced precisely because they are not allowed to see where the
   * evidence is.
   */
  readonly sourceBacked?: boolean;
}

export interface CanonicalSystemSubject {
  readonly id: string;
  readonly subjectType: SystemSubjectType;
  /**
   * Stable identity: a framework route key, normalized path, symbol signature,
   * package export path, schema object identity, provider identity, queue key
   * or semantic fingerprint. Never the display label, which changes.
   */
  readonly canonicalKey: string;
  readonly humanName: string;
  readonly technicalName?: string;
  readonly purpose?: string;
  readonly origin: EvidenceOrigin;
  readonly confidence: Confidence;
  readonly lifecycleState: SubjectLifecycleState;
  readonly evidence: readonly SourceEvidenceRef[];
  readonly limitationCodes: readonly string[];
  readonly snapshotId?: string;
  readonly extractorId?: string;
  readonly extractorVersion?: string;
  /**
   * The framework adapter that produced this subject, where one did.
   *
   * Carried because "Procli does not support this" and "Procli supports this
   * and found nothing" are different sentences, and only the adapter knows
   * which applies. A subject found by the Next.js App Router adapter can be
   * read against that adapter's documented limits; a subject found by the
   * universal file-and-import pass cannot, and must not be presented as though
   * it could.
   */
  readonly frameworkAdapter?: string;
  /**
   * Whether a person using the application can see this, and on what basis.
   *
   * `USER_VISIBLE` is reserved for something the source shows on a screen —
   * an element, a message, a rendered component. `INTERNAL` is machinery.
   * `NOT_ESTABLISHED` is the honest default: plenty of subjects are visible
   * only under conditions static analysis cannot decide, and guessing either
   * way puts a claim on screen that nothing backs.
   */
  readonly visibility?: SubjectVisibilityClass;
  /** The application that owns this subject, where containment is evidenced. */
  readonly ownerApplicationId?: string;
  /** The package that owns this subject, where containment is evidenced. */
  readonly ownerPackageId?: string;
  /** Free-form facts for the row's detail panel. Always evidence-backed. */
  readonly detail?: Readonly<Record<string, string | number | boolean | null>>;
  readonly updatedAt?: string;
}

/**
 * How visible a subject is to somebody using the application.
 *
 * Three values rather than a boolean, because the interesting case is the
 * third one. A component rendered inside an untaken branch is not established
 * as visible and not established as hidden, and collapsing that into "hidden"
 * would let the interface tell a reader something is never shown when all that
 * is true is that the analysis could not decide.
 */
export type SubjectVisibilityClass = 'USER_VISIBLE' | 'INTERNAL' | 'NOT_ESTABLISHED';

export interface CanonicalSystemRelationship {
  readonly id: string;
  readonly sourceSubjectId: string;
  readonly targetSubjectId?: string;
  /** The literal that could not be resolved to a subject. Never guessed away. */
  readonly unresolvedTargetRef?: string;
  /** Candidates, where the extractor can support a set without choosing. */
  readonly candidateTargetIds?: readonly string[];
  readonly relationshipType: SystemRelationshipType;
  readonly origin: EvidenceOrigin;
  readonly confidence: Confidence;
  readonly evidence: readonly SourceEvidenceRef[];
  readonly direction: 'DIRECTED' | 'UNDIRECTED';
  readonly runtimeObserved: boolean;
  readonly inferred: boolean;
  readonly limitationCodes: readonly string[];
  /**
   * Facts about the relationship the type alone does not carry.
   *
   * `ROUTES_TO` covers a link, a router push, a redirect and a framework route
   * binding, and those are different things to a person using the system: one
   * is a choice they make, one happens to them. The distinction is read from
   * the source, so it is recorded here rather than folded away — but it is
   * never allowed to become a second relationship type, because everything
   * downstream still has to agree on what a relationship is.
   */
  readonly detail?: Readonly<Record<string, string | number | boolean | null>>;
}

/** A builder statement about the system. It never rewrites extraction. */
export interface BuilderDeclaration {
  readonly id: string;
  readonly subjectId?: string;
  readonly field: string;
  readonly statement: string;
  readonly declaredBy: string;
  readonly declaredAt: string;
  /** The generated statement this corrects, which is preserved. */
  readonly correctsStatementId?: string;
}

export type SystemDomain =
  | 'SNAPSHOT'
  | 'EXTRACTION'
  | 'SUBJECTS'
  | 'RELATIONSHIPS'
  | 'JOURNEYS'
  | 'ACCESS'
  | 'DEPENDENCIES'
  | 'ASYNC_WORK'
  | 'EVIDENCE'
  | 'FINDINGS';

export type DomainAvailability = 'AVAILABLE' | 'PARTIAL' | 'UNAVAILABLE';

export interface SystemDomainStatus {
  readonly availability: DomainAvailability;
  readonly limitation?: string;
}

/** Per-extractor outcome, so an unsupported area is visible rather than absent. */
export interface ExtractorRun {
  readonly extractorId: string;
  readonly extractorVersion: string;
  readonly subjectTypes: readonly SystemSubjectType[];
  readonly outcome: 'SUCCEEDED' | 'SUCCEEDED_WITH_LIMITATIONS' | 'FAILED' | 'UNSUPPORTED' | 'SKIPPED';
  readonly limitation?: string;
  /** Subjects this extractor expected to find, when it can estimate. */
  readonly expectedSubjects?: number;
  readonly extractedSubjects?: number;
}

export interface SystemSnapshotRef {
  readonly snapshotId: string;
  readonly commitSha?: string;
  readonly treeSha?: string;
  readonly branch?: string;
  readonly repository?: string;
  readonly capturedAt?: string;
}

/** Findings, owned by Audit and Quality, used only as overlay context here. */
export interface SubjectFindingRef {
  readonly subjectId: string;
  readonly kind: 'SECURITY' | 'CRITICAL_QUALITY' | 'QUALITY';
  readonly count: number;
}

/**
 * Everything the system workspace reads for one project and snapshot.
 *
 * `domains` is what lets a count say
 * "unavailable" instead of zero — and here it also lets the model say
 * "extraction did not cover this" instead of showing a system with no data
 * stores.
 */
export interface SystemModelBundle {
  readonly tenantId: string;
  readonly projectId: string;
  readonly projectName?: string;
  readonly snapshot?: SystemSnapshotRef;
  readonly latestSnapshot?: SystemSnapshotRef;
  readonly modelVersion?: string;
  readonly extractedAt?: string;
  readonly extractionInProgress?: boolean;
  readonly subjects: readonly CanonicalSystemSubject[];
  readonly relationships: readonly CanonicalSystemRelationship[];
  readonly declarations: readonly BuilderDeclaration[];
  readonly extractors: readonly ExtractorRun[];
  readonly findings: readonly SubjectFindingRef[];
  readonly domains: Readonly<Record<SystemDomain, SystemDomainStatus>>;
  readonly calculatedAt: string;
}

const DOMAIN_KEYS: SystemDomain[] = [
  'SNAPSHOT',
  'EXTRACTION',
  'SUBJECTS',
  'RELATIONSHIPS',
  'JOURNEYS',
  'ACCESS',
  'DEPENDENCIES',
  'ASYNC_WORK',
  'EVIDENCE',
  'FINDINGS',
];

/** Every domain unavailable — the honest starting point before any read. */
export function allSystemDomainsUnavailable(
  limitation: string,
): Record<SystemDomain, SystemDomainStatus> {
  return Object.fromEntries(
    DOMAIN_KEYS.map((domain) => [domain, { availability: 'UNAVAILABLE' as const, limitation }]),
  ) as Record<SystemDomain, SystemDomainStatus>;
}

export function allSystemDomainsAvailable(): Record<SystemDomain, SystemDomainStatus> {
  return Object.fromEntries(
    DOMAIN_KEYS.map((domain) => [domain, { availability: 'AVAILABLE' as const }]),
  ) as Record<SystemDomain, SystemDomainStatus>;
}
